import 'server-only'

// lib/numberRemoval.ts — "This is my number — please remove it" (PR-28 Part
// E), the server half. Rules and wording: lib/numberRemovalCore.ts.
//
//   tuitionNumbers(jobId)        the tuition's own contact numbers (MSISDNs):
//                                job_contacts phone / WhatsApp / numbers in its
//                                other contact fields and in the tuition text,
//                                and — for a parent's own post — the parent
//                                account's mobile and WhatsApp.
//   requestRemovalCode(...)      checks the number against the tuition, then
//                                sends the SMS code (lib/otp 'number_removal').
//   confirmRemoval(...)          checks the code, pauses every tuition with the
//                                number (the complaint pause, kept restorable by
//                                the Owner's "Unpause all"), puts the number on
//                                Do not use, rings the Owner's bell.
//
// Service role throughout. A number is only ever written as its hash and its
// masked form; logs and audit rows never hold it.

import { createAdminClient } from '@/lib/supabase/admin'
import { normalisePkMobile } from '@/lib/phone'
import { sendOtp, verifyOtp, RESET_MESSAGES } from '@/lib/otp'
import { logAdminAction } from '@/lib/auditLog'
import { notify } from '@/lib/notifications'
import { revalidatePublicTuition } from '@/lib/publicRevalidate'
import { revalidateLanding } from '@/lib/landingRevalidate'
import { searchContact } from '@/lib/contactWithdraw'
import { holdSnapshot, maskNumber, numberHash, numbersInText, pauseUpdate } from '@/lib/contactWithdrawCore'
import {
  NUMBER_REMOVAL_REASON,
  REMOVE_BAD_NUMBER,
  REMOVE_DONE,
  REMOVE_NO_MATCH,
  REMOVE_TOO_MANY,
  REMOVE_UNAVAILABLE,
  SELF_SERVICE_NAME,
  numberMatches,
  ownerBellBody,
  tuitionsToPause,
} from '@/lib/numberRemovalCore'

type Fail = { ok: false; status: number; error: string; expired?: boolean; locked?: boolean }

/** The tuition's own contact numbers, as MSISDNs. Empty for an unknown id. */
export async function tuitionNumbers(jobId: string): Promise<string[]> {
  const admin = createAdminClient()
  if (!admin) return []
  const [{ data: job }, { data: contact }] = await Promise.all([
    admin.from('jobs').select('id, parent_id, title, description').eq('id', jobId).maybeSingle(),
    admin.from('job_contacts').select('contact_phone, contact_whatsapp, contact_social, contact_address').eq('job_id', jobId).maybeSingle(),
  ])
  if (!job) return []
  const out = new Set<string>()
  const add = (v: string | null | undefined) => {
    const m = normalisePkMobile(v ?? null)
    if (m) out.add(m)
  }
  add(contact?.contact_phone as string | null)
  add(contact?.contact_whatsapp as string | null)
  for (const t of [contact?.contact_social, contact?.contact_address, job.title, job.description]) for (const m of numbersInText(t as string | null)) out.add(m)
  if (job.parent_id) {
    const { data: p } = await admin.from('profiles').select('phone_number, whatsapp, is_team_account').eq('id', job.parent_id).maybeSingle()
    if (p && !p.is_team_account) {
      add(p.phone_number as string | null)
      add(p.whatsapp as string | null)
    }
  }
  return [...out]
}

/** Step 1: the number must be the tuition's; then one SMS code. */
export async function requestRemovalCode(jobId: string, typed: string): Promise<{ ok: true } | Fail> {
  const msisdn = normalisePkMobile(typed)
  if (!msisdn) return { ok: false, status: 400, error: REMOVE_BAD_NUMBER }
  const numbers = await tuitionNumbers(jobId)
  if (!numberMatches(msisdn, numbers)) return { ok: false, status: 400, error: REMOVE_NO_MATCH }
  const sent = await sendOtp({ phone: msisdn, purpose: 'number_removal', userId: null })
  if (!sent.ok) return sent.dailyLimit ? { ok: false, status: 429, error: REMOVE_TOO_MANY } : { ok: false, status: 502, error: 'Could not send a code right now. Please try again.' }
  return { ok: true }
}

/** Step 2: the code, then the removal. */
export async function confirmRemoval(jobId: string, typed: string, code: string): Promise<{ ok: true; message: string; paused: number } | Fail> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: REMOVE_UNAVAILABLE }
  const msisdn = normalisePkMobile(typed)
  if (!msisdn) return { ok: false, status: 400, error: REMOVE_BAD_NUMBER }
  // The number must still be this tuition's (a code alone never removes a
  // number from another tuition's page).
  if (!numberMatches(msisdn, await tuitionNumbers(jobId))) return { ok: false, status: 400, error: REMOVE_NO_MATCH }
  const v = await verifyOtp({ phone: msisdn, code, purpose: 'number_removal' })
  if (!v.ok) {
    const kind = v.expired ? 'expired' : v.locked ? 'locked' : 'wrong'
    return { ok: false, status: v.status, error: RESET_MESSAGES[kind].en, expired: !!v.expired, locked: !!v.locked }
  }
  return removeNumber(msisdn)
}

/** The removal itself, once the code is checked. Idempotent: a second run
 *  pauses nothing new and adds nothing twice. */
export async function removeNumber(msisdn: string): Promise<{ ok: true; message: string; paused: number } | Fail> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: REMOVE_UNAVAILABLE }
  const hash = numberHash(msisdn)
  const masked = maskNumber(msisdn)
  const found = await searchContact(msisdn)
  const now = new Date().toISOString()

  // The audit rows name the Owner as the account of record with by:'self_service'
  // (the same convention as PR-27's system rewrite): the person is not a member.
  const { data: owner } = await admin.from('profiles').select('id').eq('role', 'admin').eq('admin_role', 'owner').limit(1).maybeSingle()
  const ownerId = (owner?.id as string | undefined) ?? null

  // A live hold for the number, so the Owner's "Unpause all" can restore the
  // tuitions exactly; a new one when there is none.
  let holdId: string | null = null
  const { data: live } = await admin.from('contact_holds').select('id').eq('number_hash', hash).is('released_at', null).maybeSingle()
  if (live) holdId = live.id as string
  else {
    const { data: hold, error } = await admin
      .from('contact_holds')
      .insert({ number_hash: hash, masked, reason: NUMBER_REMOVAL_REASON, held_by: null, held_by_name: SELF_SERVICE_NAME })
      .select('id')
      .single()
    if (error || !hold) return { ok: false, status: 500, error: REMOVE_UNAVAILABLE }
    holdId = hold.id as string
  }

  const ids = found.tuitions.map((t) => t.id)
  const jobs = ids.length
    ? ((await admin.from('jobs').select('id, ref_id, status, hidden_reason, hidden_prev_status, hidden_at, is_featured, public_slug, city').in('id', ids)).data ?? [])
    : []
  type J = { id: string; ref_id: string | null; status: string; hidden_reason: string | null; hidden_prev_status: string | null; hidden_at: string | null; is_featured: boolean | null; public_slug: string | null; city: string | null }
  let paused = 0
  for (const j of tuitionsToPause(jobs as J[])) {
    const { error: snapError } = await admin.from('contact_hold_jobs').insert({ hold_id: holdId, job_id: j.id, ...holdSnapshot(j), paused_at: now })
    if (snapError) continue
    const { error } = await admin.from('jobs').update(pauseUpdate(j, now)).eq('id', j.id)
    if (error) continue
    paused++
    revalidatePublicTuition({ public_slug: j.public_slug, city: j.city })
    if (ownerId)
      await logAdminAction({
        actorId: ownerId,
        actorRole: 'owner',
        actorEmail: 'self-service',
        action: 'job.pause_number_owner',
        targetType: 'job',
        targetId: j.id,
        detail: { by: 'self_service', previousStatus: j.status, ref: j.ref_id },
      })
  }

  // The Do not use list (one live row per number).
  const { data: listed } = await admin.from('do_not_use_numbers').select('id').eq('number_hash', hash).is('removed_at', null).maybeSingle()
  if (!listed) {
    const { error } = await admin
      .from('do_not_use_numbers')
      .insert({ number_hash: hash, masked, reason: NUMBER_REMOVAL_REASON, source: 'self_removed', added_by: null, added_by_name: SELF_SERVICE_NAME })
    if (error) return { ok: false, status: 500, error: REMOVE_UNAVAILABLE }
  }

  if (ownerId) {
    await logAdminAction({
      actorId: ownerId,
      actorRole: 'owner',
      actorEmail: 'self-service',
      action: 'contact.self_removed',
      targetType: 'contact_hold',
      targetId: holdId as string,
      detail: { by: 'self_service', masked, paused, alreadyListed: !!listed },
    })
    await notify({
      userId: ownerId,
      kind: 'owner_alert',
      title: 'A number was removed by its owner',
      body: ownerBellBody({ masked, paused, alreadyListed: !!listed }),
      href: '/admin/withdraw-contact',
    }).catch(() => undefined)
  }
  if (paused > 0) revalidateLanding({ tutors: false })
  return { ok: true, message: REMOVE_DONE, paused }
}
