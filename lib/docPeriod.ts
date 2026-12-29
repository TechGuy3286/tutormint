import 'server-only'

// lib/docPeriod.ts — PR-42 Part A (owner, 29 Dec 2026). The document period's
// I/O; the rules are lib/docPeriodCore (pure).
//
//   startDocPeriod      — when the Verification Fee is paid (lib/payments/
//                          activate): a new-group tutor gets the period with
//                          the due date STORED (paid time + the Owner's days).
//   syncDocPeriod       — after the CNIC number or a CNIC photo is saved (the
//                          member and staff upload paths): all three on file →
//                          uploaded, and a locked account unlocks AT ONCE (no
//                          staff approval; staff review afterwards).
//   runDocPeriodJob     — the 5-minute cron: missing periods (safety net),
//                          uploads not yet seen, the lock at the due date, and
//                          the reminders (days 1, 3, 7, 11 and the day before;
//                          in-app + email to a verified address; never SMS).
//
// A lock or unlock refreshes the tutor's ranking row, the stored badge flag,
// their People card, and rebuilds their profile page and the tutor listings.
// The due date is never changed — the database refuses it (migration 262).
// Ids and counts only in logs: never a number, phone, email or image.

import { createAdminClient } from '@/lib/supabase/admin'
import { memoize, invalidateMemoTag } from '@/lib/memoCache'
import { pageAll, pageAllIn } from '@/lib/pageAll'
import { isValidCnic } from '@/lib/cnic'
import { logActivity } from '@/lib/activityLog'
import { logAdminAction } from '@/lib/auditLog'
import type { AdminActor } from '@/lib/adminAuth'
import { readDocPeriods } from '@/lib/docPeriodRead'
import {
  DEFAULT_DOCS_DUE_DAYS,
  DOC_PERIOD_COHORT_START,
  DOCS_DUE_SETTING_KEY,
  DOCS_UPLOAD_HREF,
  cnicUploadsComplete,
  docsDueAt,
  isDocPeriodCohort,
  isValidDocsDueDays,
  lockDue,
  parseDocsDueDays,
  reminderDue,
  reminderText,
  type CnicUploads,
  type DocPeriod,
} from '@/lib/docPeriodCore'

type Admin = NonNullable<ReturnType<typeof createAdminClient>>
const TAG = 'docs-due-days'

// ── The Owner's setting ────────────────────────────────────────────────────

/** "Documents due within N days" (no row = 15). Memoised 60 s per server. */
export const loadDocsDueDays = memoize(
  async (): Promise<number> => {
    const admin = createAdminClient()
    if (!admin) return DEFAULT_DOCS_DUE_DAYS
    const { data, error } = await admin.from('app_settings').select('value').eq('key', DOCS_DUE_SETTING_KEY).maybeSingle()
    if (error) return DEFAULT_DOCS_DUE_DAYS
    return parseDocsDueDays((data?.value as unknown) ?? null)
  },
  ['docs-due-days'],
  { revalidate: 60, tags: [TAG] },
)

/** Owner only (the route refuses everyone else; migration 262 policies too).
 *  Applies to fees paid from now on — a stored due date never moves. */
export async function saveDocsDueDays(actor: AdminActor, days: number): Promise<{ ok: true; from: number; to: number } | { ok: false; status: number; error: string }> {
  if (actor.adminRole !== 'owner') return { ok: false, status: 403, error: 'Only the Owner can change this.' }
  if (!isValidDocsDueDays(days)) return { ok: false, status: 400, error: 'Please choose a whole number of days from 3 to 60.' }
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now.' }
  invalidateMemoTag(TAG)
  const from = await loadDocsDueDays()
  if (from === days) return { ok: true, from, to: days }
  const { error } = await admin
    .from('app_settings')
    .upsert({ key: DOCS_DUE_SETTING_KEY, value: String(days), updated_at: new Date().toISOString(), updated_by: actor.id }, { onConflict: 'key' })
  if (error) return { ok: false, status: 400, error: 'That did not save. Please try again.' }
  invalidateMemoTag(TAG)
  await logAdminAction({
    actorId: actor.id,
    actorRole: actor.adminRole,
    actorEmail: actor.email,
    action: 'settings.docs_due_days',
    targetType: 'app_setting',
    targetId: DOCS_DUE_SETTING_KEY,
    detail: { from, to: days },
  })
  return { ok: true, from, to: days }
}

// ── Uploads ──────────────────────────────────────────────────────────────────

/** CNIC number + front + back on file, per tutor (active documents only). */
export async function cnicUploadsFor(admin: Admin, ids: string[]): Promise<Map<string, CnicUploads>> {
  const out = new Map<string, CnicUploads>()
  const unique = [...new Set(ids.filter(Boolean))]
  if (unique.length === 0) return out
  const [ps, docs] = await Promise.all([
    pageAllIn(unique, (part, from, to) => admin.from('profiles').select('id, cnic_number').in('id', part).order('id').range(from, to)),
    pageAllIn(unique, (part, from, to) =>
      admin.from('user_documents').select('id, user_id, label').in('user_id', part).eq('kind', 'cnic').eq('status', 'active').order('id').range(from, to),
    ),
  ])
  for (const p of ps) out.set(p.id as string, { number: isValidCnic(p.cnic_number as string | null), front: false, back: false })
  for (const d of docs) {
    const u = out.get(d.user_id as string)
    if (!u) continue
    if (d.label === 'front') u.front = true
    if (d.label === 'back') u.back = true
  }
  return out
}

// ── Side effects of a lock / unlock ─────────────────────────────────────────

async function afterChange(ids: string[], event: 'doc_period_locked' | 'doc_period_unlocked'): Promise<void> {
  if (ids.length === 0) return
  const [{ refreshRankCacheFor }, { revalidatePublicTutors, revalidateTutorProfile }, { refreshOnboardingState }, { syncPipelineRowAfterChange }] = await Promise.all([
    import('@/lib/rankCache'),
    import('@/lib/publicRevalidate'),
    import('@/lib/onboardingState'),
    import('@/lib/tutorPipeline'),
  ])
  for (const id of ids) await logActivity({ userId: id, event, targetType: 'tutor', targetId: id })
  await refreshOnboardingState(ids, undefined, { revalidate: false }).catch(() => null)
  await refreshRankCacheFor(ids).catch(() => null)
  for (const id of ids.slice(0, 200)) await revalidateTutorProfile(id).catch(() => null)
  revalidatePublicTutors()
  for (const id of ids.slice(0, 50)) await syncPipelineRowAfterChange(id).catch(() => null)
}

// ── Start (the fee is paid) ─────────────────────────────────────────────────

/**
 * The fee was paid: a tutor who signed up on or after 1 Jan 2027 gets the
 * document period, its due date stored once. Re-running changes nothing (the
 * row exists; the database refuses a new due date). Never throws.
 */
export async function startDocPeriod(tutorId: string): Promise<DocPeriod | null> {
  try {
    const admin = createAdminClient()
    if (!admin) return null
    const [{ data: p }, { data: tp }] = await Promise.all([
      admin.from('profiles').select('created_at, role').eq('id', tutorId).maybeSingle(),
      admin.from('tutor_profiles').select('verified_fee_paid_at').eq('id', tutorId).maybeSingle(),
    ])
    if (p?.role !== 'tutor' || !isDocPeriodCohort(p?.created_at as string | null)) return null
    const paidAt = (tp?.verified_fee_paid_at as string | null) ?? null
    if (!paidAt) return null
    await insertPeriods(admin, [{ id: tutorId, paidAt }])
    await syncDocPeriod(tutorId)
    return (await readDocPeriods([tutorId], admin)).get(tutorId) ?? null
  } catch (e) {
    console.error('[doc-period] start failed (caller unaffected):', e instanceof Error ? e.name : 'unknown')
    return null
  }
}

async function insertPeriods(admin: Admin, rows: { id: string; paidAt: string }[]): Promise<number> {
  if (rows.length === 0) return 0
  const days = await loadDocsDueDays()
  const { data, error } = await admin
    .from('tutor_document_periods')
    .upsert(
      rows.map((r) => ({ tutor_id: r.id, paid_at: r.paidAt, due_at: docsDueAt(r.paidAt, days), days })),
      { onConflict: 'tutor_id', ignoreDuplicates: true },
    )
    .select('tutor_id')
  if (error) {
    console.error(`[doc-period] insert failed code=${error.code ?? '?'}`)
    return 0
  }
  return (data ?? []).length
}

// ── Sync (an upload / number save) ──────────────────────────────────────────

/**
 * After the CNIC number or a CNIC photo is saved: when all three are on file
 * the period is done and a locked account unlocks AT ONCE. Never throws, and
 * does nothing for a tutor without a period.
 */
export async function syncDocPeriod(tutorId: string): Promise<{ unlocked: boolean; uploaded: boolean }> {
  try {
    const admin = createAdminClient()
    if (!admin) return { unlocked: false, uploaded: false }
    const period = (await readDocPeriods([tutorId], admin)).get(tutorId)
    if (!period || period.uploadedAt) return { unlocked: false, uploaded: !!period?.uploadedAt }
    const uploads = (await cnicUploadsFor(admin, [tutorId])).get(tutorId)
    if (!uploads || !cnicUploadsComplete(uploads)) return { unlocked: false, uploaded: false }
    const done = await markUploaded(admin, [tutorId], new Map([[tutorId, period]]))
    return { unlocked: done.unlocked.length > 0, uploaded: true }
  } catch (e) {
    console.error('[doc-period] sync failed (caller unaffected):', e instanceof Error ? e.name : 'unknown')
    return { unlocked: false, uploaded: false }
  }
}

async function markUploaded(admin: Admin, ids: string[], periods: Map<string, DocPeriod>): Promise<{ uploaded: string[]; unlocked: string[] }> {
  const now = new Date().toISOString()
  const uploaded: string[] = []
  const unlocked: string[] = []
  for (const id of ids) {
    const was = periods.get(id)
    const { data, error } = await admin
      .from('tutor_document_periods')
      .update({ uploaded_at: now, locked_at: null, ...(was?.lockedAt ? { unlocked_at: now } : {}) })
      .eq('tutor_id', id)
      .is('uploaded_at', null)
      .select('tutor_id')
    if (error || (data ?? []).length === 0) continue
    uploaded.push(id)
    if (was?.lockedAt) unlocked.push(id)
  }
  // Every upload changes Google (indexable now) and the badge flag; an unlock
  // also brings the tutor back to Browse.
  await afterChange(uploaded, 'doc_period_unlocked')
  return { uploaded, unlocked }
}

// ── The job ──────────────────────────────────────────────────────────────────

export type DocPeriodJobResult = { started: number; uploaded: number; locked: number; reminders: number }

/** New-group tutors who paid but have no period row (safety net for any path
 *  that set the fee without going through activation). */
async function startMissing(admin: Admin): Promise<number> {
  const rows = await pageAll((from, to) =>
    admin.from('profiles').select('id').eq('role', 'tutor').gte('created_at', DOC_PERIOD_COHORT_START).order('id').range(from, to),
  )
  const ids = rows.map((r) => r.id as string)
  if (ids.length === 0) return 0
  const [tps, existing] = await Promise.all([
    pageAllIn(ids, (part, from, to) => admin.from('tutor_profiles').select('id, verified_fee_paid_at').in('id', part).not('verified_fee_paid_at', 'is', null).order('id').range(from, to)),
    readDocPeriods(ids, admin),
  ])
  const missing = tps.filter((t) => !existing.has(t.id as string)).map((t) => ({ id: t.id as string, paidAt: t.verified_fee_paid_at as string }))
  return insertPeriods(admin, missing)
}

export async function runDocPeriodJob(nowMs: number = Date.now()): Promise<DocPeriodJobResult> {
  const admin = createAdminClient()
  const res: DocPeriodJobResult = { started: 0, uploaded: 0, locked: 0, reminders: 0 }
  if (!admin) return res
  res.started = await startMissing(admin)

  const open = await pageAll((from, to) =>
    admin.from('tutor_document_periods').select('tutor_id, paid_at, due_at, uploaded_at, locked_at, reminders_sent').is('uploaded_at', null).order('tutor_id').range(from, to),
  )
  if (open.length === 0) return res
  const periods = new Map<string, DocPeriod & { sent: number[] }>()
  for (const r of open) {
    periods.set(r.tutor_id as string, {
      paidAt: r.paid_at as string,
      dueAt: r.due_at as string,
      uploadedAt: null,
      lockedAt: (r.locked_at as string | null) ?? null,
      sent: ((r.reminders_sent as number[] | null) ?? []).map(Number),
    })
  }
  const ids = [...periods.keys()]

  // 1. Uploads not seen yet (any path) → done; a locked one unlocks.
  const uploads = await cnicUploadsFor(admin, ids)
  const complete = ids.filter((id) => {
    const u = uploads.get(id)
    return !!u && cnicUploadsComplete(u)
  })
  const up = await markUploaded(admin, complete, periods)
  res.uploaded = up.uploaded.length
  const doneSet = new Set(complete)

  // 2. The lock at the due date.
  const toLock = ids.filter((id) => !doneSet.has(id) && lockDue(periods.get(id), nowMs))
  const lockedNow: string[] = []
  const at = new Date(nowMs).toISOString()
  for (const id of toLock) {
    const { data, error } = await admin.from('tutor_document_periods').update({ locked_at: at }).eq('tutor_id', id).is('uploaded_at', null).is('locked_at', null).select('tutor_id')
    if (!error && (data ?? []).length > 0) lockedNow.push(id)
  }
  res.locked = lockedNow.length
  if (lockedNow.length) {
    await afterChange(lockedNow, 'doc_period_locked')
    const { notify } = await import('@/lib/notifications')
    for (const id of lockedNow) {
      await notify({ userId: id, kind: 'documents_due', title: 'Your account is paused', body: 'Upload your CNIC to unlock it.', href: DOCS_UPLOAD_HREF }).catch(() => null)
    }
  }

  // 3. Reminders (in-app + email to a verified address; never SMS).
  const lockedSet = new Set(lockedNow)
  const due: { id: string; day: number; final: boolean; sent: number[] }[] = []
  for (const id of ids) {
    if (doneSet.has(id) || lockedSet.has(id)) continue
    const p = periods.get(id)!
    const r = reminderDue(p, p.sent, nowMs)
    if (r) due.push({ id, day: r.day, final: r.final, sent: p.sent })
  }
  if (due.length) {
    const [{ notify }, { deliverEmail }] = await Promise.all([import('@/lib/notifications'), import('@/lib/notify')])
    for (const d of due) {
      // Claim the day first (the array as read), so two runs never send twice.
      const { data, error } = await admin
        .from('tutor_document_periods')
        .update({ reminders_sent: [...d.sent, d.day] })
        .eq('tutor_id', d.id)
        .eq('reminders_sent', `{${d.sent.join(',')}}`)
        .is('uploaded_at', null)
        .is('locked_at', null)
        .select('tutor_id')
      if (error || (data ?? []).length === 0) continue
      const text = reminderText({ day: d.day, final: d.final })
      await notify({ userId: d.id, kind: 'documents_due', title: text, body: null, href: DOCS_UPLOAD_HREF, meta: { day: d.day } }).catch(() => null)
      await deliverEmail({ userId: d.id }, { id: 'documents_due', final: d.final, href: DOCS_UPLOAD_HREF }).catch(() => null)
      res.reminders++
    }
  }
  return res
}
