// lib/followUpEmail.ts — server. PR-48 Part B: the follow-up EMAIL to a member
// (tutor or parent) who has no WhatsApp number and no verified mobile. Rules in
// lib/staffContactCore; the email goes only through lib/email/send.ts (Resend).
//
//   sendFollowUpEmail(memberId, actor)
//     refuses a member who has a number (use WhatsApp), has no usable email
//     ("No contact details"), was emailed in the last 3 days, or (a tutor) is
//     not in a followed-up stage / is Not interested; then sends "Finish your
//     TutorMint sign-up" and records it as a follow-up by the same rules as a
//     WhatsApp one (a tutor: the stage follow-up, kind 'email'; a parent: a
//     parents follow-up). At the daily email limit nothing is sent and the
//     answer is "Email limit reached for today. Try tomorrow.".
//   loadLastFollowUpEmails(ids)
//     the newest follow-up email per member (not undone) — the card's
//     "Emailed <date>".
//
// Staff never see the address; nothing here logs an address, phone or name.

import 'server-only'

import type { AdminActor } from '@/lib/adminAuth'
import { loadSupportWhatsApp } from '@/lib/applicationTemplates'
import { formatDate } from '@/lib/datetime'
import { sendOne } from '@/lib/email/send'
import { recordFollowUp } from '@/lib/followUps'
import { pageAllIn } from '@/lib/pageAll'
import { SITE_URL } from '@/lib/siteUrl'
import { firstNameOf } from '@/lib/staffOutreachCore'
import {
  EMAIL_LIMIT_LINE,
  emailFollowState,
  FOLLOW_UP_EMAIL_SUBJECT,
  FOLLOW_UP_EMAIL_TEMPLATE,
  FOLLOW_UP_EMAIL_TEMPLATE_KEY,
  followUpEmailLink,
  followUpEmailText,
  isDailyLimitFailure,
  isFollowUpEmailKey,
  NO_CONTACT_LINE,
  staffWhatsAppNumber,
  usableEmail,
} from '@/lib/staffContactCore'
import { createAdminClient } from '@/lib/supabase/admin'
import type { PipelineRowUpdate } from '@/lib/tutorPipeline'
import { currentFollowStage, recordPipelineFollowUp } from '@/lib/tutorPipelineRecord'

type Fail = { ok: false; status: number; error: string }
const BUSY = 'This is not working right now. Please try again in a few minutes.'

/** The newest follow-up email per member that was not undone. */
export async function loadLastFollowUpEmails(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const admin = createAdminClient()
  const unique = [...new Set(ids.filter(Boolean))]
  if (!admin || unique.length === 0) return out
  const rows = await pageAllIn(unique, (part, from, to) =>
    admin
      .from('member_follow_ups')
      .select('id, member_id, created_at, template_key')
      .in('member_id', part)
      .eq('channel', 'email')
      .is('undone_at', null)
      .order('id')
      .range(from, to),
  ).catch(() => [] as Record<string, unknown>[])
  for (const r of rows) {
    if (!isFollowUpEmailKey(r.template_key as string | null)) continue
    const id = r.member_id as string
    const at = r.created_at as string
    const prev = out.get(id)
    if (!prev || Date.parse(at) > Date.parse(prev)) out.set(id, at)
  }
  return out
}

/** Plain words for an email the saving rules did not send. */
function notSentError(reason: string): Fail {
  if (isDailyLimitFailure(reason)) return { ok: false, status: 429, error: EMAIL_LIMIT_LINE }
  if (/24 hours/.test(reason)) return { ok: false, status: 409, error: 'This member was already emailed in the last 24 hours.' }
  if (/switched off/.test(reason)) return { ok: false, status: 409, error: 'This email is switched off in Notification settings.' }
  if (/not confirmed/.test(reason)) return { ok: false, status: 409, error: 'This email address is not confirmed yet, so it cannot be emailed.' }
  if (/do not email|invalid address|placeholder|empty/.test(reason)) return { ok: false, status: 409, error: 'This email address cannot be used (it bounced or is not valid).' }
  if (/unopened/.test(reason)) return { ok: false, status: 409, error: 'This member has not opened our last emails, so no more are sent.' }
  return { ok: false, status: 502, error: 'The email did not send. Please try again.' }
}

export async function sendFollowUpEmail(
  memberId: string,
  actor: AdminActor,
): Promise<{ ok: true; id: string; at: string; role: 'tutor' | 'parent'; moved: PipelineRowUpdate | null } | Fail> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: BUSY }
  const [{ data: p }, { data: tp }, last] = await Promise.all([
    admin
      .from('profiles')
      .select('role, full_name, email, email_pending_confirm, whatsapp, phone_number, phone_verified_at, erased_at')
      .eq('id', memberId)
      .maybeSingle(),
    admin.from('tutor_profiles').select('whatsapp_number').eq('id', memberId).maybeSingle(),
    loadLastFollowUpEmails([memberId]),
  ])
  if (!p || (p.role !== 'tutor' && p.role !== 'parent')) return { ok: false, status: 404, error: 'That member was not found.' }
  if (p.erased_at) return { ok: false, status: 409, error: 'This account was erased at the member’s request. Its page is read-only.' }
  const role = p.role as 'tutor' | 'parent'

  // A member with a WhatsApp number or verified mobile is followed up there.
  const number = staffWhatsAppNumber({
    whatsapp: (p.whatsapp as string | null) ?? null,
    whatsappNumber: (tp?.whatsapp_number as string | null) ?? null,
    mobile: (p.phone_number as string | null) ?? null,
    mobileVerified: !!p.phone_verified_at,
  })
  if (number.msisdn) return { ok: false, status: 409, error: 'This member has a WhatsApp number. Follow up on WhatsApp.' }

  const nowMs = Date.now()
  const state = emailFollowState(
    { reachable: false, hasEmail: usableEmail(p.email as string | null, !!p.email_pending_confirm), lastEmailedAt: last.get(memberId) ?? null },
    nowMs,
  )
  if (state.kind !== 'email') return { ok: false, status: 409, error: NO_CONTACT_LINE }
  if (state.nextAt) {
    return { ok: false, status: 409, error: `Emailed ${formatDate(state.emailedAt as string)}. The next email can go on ${formatDate(state.nextAt)}.` }
  }

  // A tutor is emailed only in a followed-up stage, never when Not interested.
  if (role === 'tutor') {
    const cur = await currentFollowStage(memberId)
    if (!cur.ok) return cur
  }

  const text = followUpEmailText({
    firstName: firstNameOf((p.full_name as string | null) ?? ''),
    link: followUpEmailLink(SITE_URL, role),
    supportWhatsapp: await loadSupportWhatsApp(admin),
  })
  const sent = await sendOne(
    { to: String(p.email).trim(), subject: FOLLOW_UP_EMAIL_SUBJECT, text, template: FOLLOW_UP_EMAIL_TEMPLATE },
    { job: 'staff_follow_up_email' },
  )
  if (!sent.ok) return notSentError(sent.reason)

  // Sent: recorded as a follow-up by the same rules as a WhatsApp one.
  const at = new Date().toISOString()
  if (role === 'tutor') {
    const rec = await recordPipelineFollowUp({ memberId, kind: 'email', actor, strict: false })
    if (rec.ok) return { ok: true, id: rec.id, at, role, moved: rec.moved }
  }
  const rec = await recordFollowUp({
    memberId,
    channel: 'email',
    templateKey: FOLLOW_UP_EMAIL_TEMPLATE_KEY,
    source: role === 'parent' ? 'parents' : 'unpaid',
    actor,
  })
  if (!rec.ok) return { ok: false, status: 500, error: 'The email was sent, but the follow-up did not save. Please tell the Owner.' }
  return { ok: true, id: rec.id, at, role, moved: null }
}
