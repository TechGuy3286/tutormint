// lib/tuitionPause.ts
//
// Tuitions auto-pause N days after they were posted or last reopened — N is the
// Owner's setting (lib/tuitionPauseSetting, PR-31; 20 since 21 Oct 2026), plus
// the Owner's per-tuition Extend while that clock stands.
//
// A paused tuition has status 'paused' — auto-excluded from browse, search,
// matching, the sitemap, landing pages and Apply (all of which filter
// status='open'). The poster and admins keep the row, its public_slug, its
// applications and its threads. The clock runs from coalesce(resumed_at,
// created_at); resuming sets a fresh clock.
//
// THE BACKLOG. Open tuitions already past their days when the rule changed are
// paused 150 a night, oldest first (lib/tuitionPauseCore) — never all at once —
// with pause_source 'backlog'; a recently-due tuition is an ordinary 'auto'
// pause the same night. Indexing API notifications go through the queue, which
// never sends more than 200 a day.
//
// Closed and hired tuitions are never touched: the sweep only reads status='open'.

import { createAdminClient } from '@/lib/supabase/admin'
import { notify } from '@/lib/notifications'
import { deliverEmailBulk, type TemplateInput } from '@/lib/notify'
import { liveDaysLabel } from '@/lib/tuitionStatus'
import { loadPauseAfterDays } from '@/lib/tuitionPauseSetting'
import { enqueueIndexing, tuitionUrl } from '@/lib/googleIndexing'
import { PRIORITY_CHANGE } from '@/lib/googleIndexingCore'
import { pageAll } from '@/lib/pageAll'
import { revalidatePublicTuition } from '@/lib/publicRevalidate'
import { planPauseBatch, nextBatchAt } from '@/lib/tuitionPauseCore'
import { tidyTitle } from '@/lib/cleanTitle'

type OpenRow = { id: string; parent_id: string; title: string | null; created_at: string; resumed_at: string | null; public_slug: string | null; city: string | null; pause_extend_days: number | null; pause_extend_base: string | null }

async function openTuitions(): Promise<(OpenRow & { clockBase: string })[]> {
  const admin = createAdminClient()
  if (!admin) return []
  const rows = (await pageAll((from, to) =>
    admin.from('jobs').select('id, parent_id, title, created_at, resumed_at, public_slug, city, pause_extend_days, pause_extend_base').eq('status', 'open').order('id').range(from, to),
  )) as OpenRow[]
  return rows.map((r) => ({ ...r, clockBase: r.resumed_at ?? r.created_at, ext: { days: r.pause_extend_days, base: r.pause_extend_base } }))
}

/** "Backlog: N left · next batch <date> 03:00 UTC" — for Paused tuitions. */
export async function pauseBacklogStatus(now = new Date()): Promise<{ left: number; nextBatch: string }> {
  const [open, days] = await Promise.all([openTuitions(), loadPauseAfterDays()])
  const plan = planPauseBatch(open, days, now.getTime(), Number.MAX_SAFE_INTEGER)
  return { left: plan.backlog.length, nextBatch: nextBatchAt(now).toISOString() }
}

/**
 * The nightly sweep. Pauses every recently-due open tuition and the next 150 of
 * the backlog, notifies each poster in-app and by email, queues the Indexing API
 * notices (sent within 200 a day) and returns what it did. Idempotent: every
 * update is guarded on status='open'.
 */
export async function pauseStaleTuitions(now = new Date()): Promise<{
  paused: number
  backlogPaused: number
  backlogLeft: number
  ids: string[]
  queuedForGoogle: number
}> {
  const admin = createAdminClient()
  const empty = { paused: 0, backlogPaused: 0, backlogLeft: 0, ids: [], queuedForGoogle: 0 }
  if (!admin) return empty

  const days = await loadPauseAfterDays()
  const plan = planPauseBatch(await openTuitions(), days, now.getTime())
  const iso = now.toISOString()
  const ids: string[] = []
  const urls: string[] = []
  let backlogPaused = 0
  const emails: { to: { userId: string }; input: TemplateInput }[] = []

  const run = async (j: OpenRow, source: 'auto' | 'backlog') => {
    const { data, error } = await admin
      .from('jobs')
      .update({ status: 'paused', paused_at: iso, pause_source: source })
      .eq('id', j.id)
      .eq('status', 'open')
      .select('id')
    if (error || !data || data.length === 0) return
    ids.push(j.id)
    // PR-15: its page and hubs rebuild now (the time limit is hours).
    revalidatePublicTuition(j)
    if (source === 'backlog') backlogPaused++
    const url = tuitionUrl(j)
    if (url) urls.push(url)

    const title = tidyTitle(j.title) || 'your tuition'
    await notify({
      userId: j.parent_id,
      kind: 'tuition_paused',
      title: 'Your tuition is paused',
      body: `Paused after ${liveDaysLabel(days)} — resume to show it to tutors again.`,
      href: '/parent/dashboard/jobs',
    })
    // Email is best-effort: a paused tuition must not be reported as failed
    // because a mail send did not go out. Collected and sent as one bulk run
    // after the loop (owner, 16 Oct 2026): sent one by one, ten at a time, these
    // reached 22–28 requests a second and Resend refused the excess.
    emails.push({ to: { userId: j.parent_id }, input: { id: 'tuition_paused', title, href: url, liveDays: days } })
  }

  // Ten at a time: each pause sends a notification and an email, and 150 of
  // them one after another do not fit in a cron run.
  const work: [OpenRow, 'auto' | 'backlog'][] = [
    ...plan.regular.map((j) => [j, 'auto'] as [OpenRow, 'auto']),
    ...plan.backlog.map((j) => [j, 'backlog'] as [OpenRow, 'backlog']),
  ]
  for (let i = 0; i < work.length; i += 10) {
    await Promise.all(work.slice(i, i + 10).map(([j, src]) => run(j, src).catch(() => undefined)))
  }

  await deliverEmailBulk(emails, 'tuition_paused').catch(() => {})

  // Google is told through the queue, which the 5-minute cron drains within
  // 200 a day (lib/googleIndexing.drainIndexingQueue).
  // Paused: URL_UPDATED (owner, 16 Oct 2026) — the page still exists, shows
  // "no longer accepting applications" and stays indexable for 60 days.
  await enqueueIndexing(urls, 'URL_UPDATED', PRIORITY_CHANGE)

  return { paused: ids.length, backlogPaused, backlogLeft: plan.backlogLeft, ids, queuedForGoogle: urls.length }
}
