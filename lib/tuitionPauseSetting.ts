import 'server-only'

// lib/tuitionPauseSetting.ts — PR-31 Part A (owner, 13 Dec 2026).
//
// THE one place the "Pause open tuitions after N days" setting is read and
// written (app_settings 'tuitions.pause_after_days', migration 254; default 20
// — today's rule). The nightly sweep, every countdown, JobPosting
// validThrough, the Overview row and every label read loadPauseAfterDays().
//
// Owner only. Only the single Owner account may open the section, preview or
// save a change, or Extend one tuition — the routes refuse everyone else with
// 403 (Project Managers included), and the database refuses a non-Owner write
// to the key (migration 254 restrictive policies). Raising the number never
// reopens a paused tuition; pausing never deletes anything. Every change and
// every Extend is in Audit (who, old → new, when / which tuition, new date).

import { createAdminClient } from '@/lib/supabase/admin'
import { memoize, invalidateMemoTag } from '@/lib/memoCache'
import { pageAll } from '@/lib/pageAll'
import { logAdminAction } from '@/lib/auditLog'
import { applyMarks } from '@/lib/publicRevalidate'
import { pauseSettingMarks, tuitionMarks } from '@/lib/publicRevalidateCore'
import type { AdminActor } from '@/lib/adminAuth'
import {
  DEFAULT_PAUSE_AFTER_DAYS,
  EXTEND_STEP_DAYS,
  PAUSE_AFTER_MAX_DAYS,
  PAUSE_AFTER_MIN_DAYS,
  parsePauseAfterDays,
  pauseDueAtMs,
} from '@/lib/tuitionStatus'
import { previewPauseChange, type PausePreview } from '@/lib/tuitionPauseSettingCore'

export const PAUSE_AFTER_KEY = 'tuitions.pause_after_days'
const TAG = 'tuition-pause-days'

/** The current setting (memoised 60 s per server; a save clears it here). */
export const loadPauseAfterDays = memoize(
  async (): Promise<number> => {
    const admin = createAdminClient()
    if (!admin) return DEFAULT_PAUSE_AFTER_DAYS
    const { data, error } = await admin.from('app_settings').select('value').eq('key', PAUSE_AFTER_KEY).maybeSingle()
    if (error) return DEFAULT_PAUSE_AFTER_DAYS
    return parsePauseAfterDays(data?.value ?? null)
  },
  ['tuition-pause-after-days'],
  { revalidate: 60, tags: [TAG] },
)

export function isOwner(actor: Pick<AdminActor, 'adminRole'> | null | undefined): boolean {
  return actor?.adminRole === 'owner'
}

type OpenClock = { id: string; created_at: string; resumed_at: string | null; pause_extend_days: number | null; pause_extend_base: string | null }

async function openClocks(): Promise<OpenClock[]> {
  const admin = createAdminClient()
  if (!admin) return []
  return (await pageAll((from, to) =>
    admin
      .from('jobs')
      .select('id, created_at, resumed_at, pause_extend_days, pause_extend_base')
      .eq('status', 'open')
      .order('id')
      .range(from, to),
  )) as OpenClock[]
}

/** The preview shown before saving: how many open tuitions the next check
 *  would pause at the new number (lowering), or that none reopens (raising). */
export async function previewPauseAfter(next: number, nowMs = Date.now()): Promise<PausePreview> {
  const [current, open] = await Promise.all([loadPauseAfterDays(), openClocks()])
  return previewPauseChange(current, next, open.map((j) => ({ clockBase: j.resumed_at ?? j.created_at, ext: { days: j.pause_extend_days, base: j.pause_extend_base } })), nowMs)
}

export type SaveResult = { ok: true; from: number; to: number; preview: PausePreview } | { ok: false; status: number; error: string }

export async function savePauseAfterDays(actor: AdminActor, raw: unknown): Promise<SaveResult> {
  if (!isOwner(actor)) return { ok: false, status: 403, error: 'Only the Owner can change this.' }
  const n = typeof raw === 'number' ? raw : Number.NaN
  if (!Number.isInteger(n) || n < PAUSE_AFTER_MIN_DAYS || n > PAUSE_AFTER_MAX_DAYS) {
    return { ok: false, status: 400, error: `Enter a whole number from ${PAUSE_AFTER_MIN_DAYS} to ${PAUSE_AFTER_MAX_DAYS}.` }
  }
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now.' }
  invalidateMemoTag(TAG)
  const from = await loadPauseAfterDays()
  const preview = await previewPauseAfter(n)
  if (from === n) return { ok: true, from, to: n, preview }
  const { error } = await admin
    .from('app_settings')
    .upsert({ key: PAUSE_AFTER_KEY, value: String(n), updated_at: new Date().toISOString(), updated_by: actor.id }, { onConflict: 'key' })
  if (error) return { ok: false, status: 400, error: 'That did not save. Please try again.' }
  invalidateMemoTag(TAG)
  await logAdminAction({
    actorId: actor.id,
    actorRole: actor.adminRole,
    actorEmail: actor.email,
    action: 'settings.tuition_pause_days',
    targetType: 'app_setting',
    targetId: PAUSE_AFTER_KEY,
    detail: { from, to: n, wouldPause: preview.wouldPause },
  })
  // Countdowns, JobPosting validThrough and the hub FAQ name the number: their
  // cached pages rebuild on their next visit. Nothing is paused or reopened
  // here — the nightly check does the pausing.
  applyMarks(pauseSettingMarks())
  return { ok: true, from, to: n, preview }
}

export type ExtendResult = { ok: true; pauseAt: string; extendDays: number } | { ok: false; status: number; error: string }

/** Owner only: push ONE open tuition's pause date by EXTEND_STEP_DAYS. */
export async function extendTuitionPause(actor: AdminActor, jobId: string): Promise<ExtendResult> {
  if (!isOwner(actor)) return { ok: false, status: 403, error: 'Only the Owner can extend a tuition.' }
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now.' }
  const { data: j } = await admin
    .from('jobs')
    .select('id, status, created_at, resumed_at, pause_extend_days, pause_extend_base, public_slug, city, ref_id')
    .eq('id', jobId)
    .maybeSingle()
  if (!j) return { ok: false, status: 404, error: 'That tuition was not found.' }
  if (j.status !== 'open') return { ok: false, status: 400, error: 'Only an open tuition can be extended.' }
  const base = (j.resumed_at as string | null) ?? (j.created_at as string)
  const days = await loadPauseAfterDays()
  const ext = { days: j.pause_extend_days as number | null, base: j.pause_extend_base as string | null }
  const before = pauseDueAtMs(base, days, ext)
  const current = before === pauseDueAtMs(base, days) ? 0 : (j.pause_extend_days as number)
  const extendDays = current + EXTEND_STEP_DAYS
  if (extendDays > 365) return { ok: false, status: 400, error: 'This tuition has already been extended as far as it can go.' }
  const { data: saved, error } = await admin
    .from('jobs')
    .update({ pause_extend_days: extendDays, pause_extend_base: base })
    .eq('id', jobId)
    .eq('status', 'open')
    .select('id')
  if (error || !saved?.length) return { ok: false, status: 400, error: 'That did not save. Please try again.' }
  const pauseAt = new Date(pauseDueAtMs(base, days, { days: extendDays, base })).toISOString()
  await logAdminAction({
    actorId: actor.id,
    actorRole: actor.adminRole,
    actorEmail: actor.email,
    action: 'job.pause_extend',
    targetType: 'job',
    targetId: jobId,
    detail: { ref: (j.ref_id as string | null) ?? null, addedDays: EXTEND_STEP_DAYS, extendDays, from: new Date(before).toISOString(), pauseAt },
  })
  // Its own page only (validThrough, the poster's countdown).
  applyMarks(tuitionMarks({ public_slug: j.public_slug as string | null, city: j.city as string | null }).filter((m) => m.path.startsWith('/tuitions/')))
  return { ok: true, pauseAt, extendDays }
}
