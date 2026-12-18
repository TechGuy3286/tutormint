import 'server-only'

// lib/counts.ts — the facts behind every shared admin count (PR-14). The rules
// are in lib/countsCore.ts; this file only reads. Every screen that shows one of
// these counts (Overview cards and funnels, Insights, the daily sign-up funnel,
// Paid sign-ups) reads it through here, and `npm run check:counts` compares them.
//
// Reads only, service role. Members come from the People directory (the one
// "who counts" rule); never a phone, email, CNIC or amount in what it returns —
// except revenueFor (PR-32), the Finance counted rule for Owner-only callers.

import { createAdminClient } from '@/lib/supabase/admin'
import { pageAll } from '@/lib/pageAll'
import { runMemo } from '@/lib/runMemo'
import { loadDirectory } from '@/lib/peopleDirectory'
import { memoize } from '@/lib/memoCache'
import {
  COUNT_PERIODS,
  countAll,
  countRows,
  countSpan,
  countWindows,
  type CountPeriod,
  firstFeePayments,
  type CountFacts,
  type CountKey,
  type CountRow,
  type Span,
  creditedByStaff,
  memberCounts,
  uncreditedPaid,
} from '@/lib/countsCore'
import { contactFromCallLog, contactFromFollowUp, contactFromNote, isRealFollowUp, type CreditContact, type TrackerFollowUp } from '@/lib/conversionCreditCore'

type R = Record<string, unknown>

/** The earliest instant any loaded fact needs (members and fees: all time). */
async function loadFacts(sinceMs: number): Promise<CountFacts> {
  const admin = createAdminClient()
  const empty: CountFacts = { members: [], feePaid: [], plans: [], jobs: [], applications: [], forwards: [], uploads: [], reveals: [], credits: [] }
  if (!admin) return empty
  const since = new Date(sinceMs).toISOString()
  const inWindow = (table: string, cols: string, extra?: (q: never) => never) =>
    pageAll<R>((f, t) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let q: any = admin.from(table).select(cols).gte('created_at', since)
      if (extra) q = extra(q as never)
      return q.order('created_at').order('id').range(f, t)
    })
  const [dir, fees, plans, jobs, apps, forwards, uploads, reveals, credits] = await Promise.all([
    loadDirectory(),
    pageAll<R>((f, t) =>
      admin
        .from('payments')
        .select('id, user_id, reviewed_at, updated_at, refunded_amount_pkr, refunded_at')
        .eq('plan_code', 'verified')
        .eq('status', 'approved')
        .not('user_id', 'is', null)
        .order('id')
        .range(f, t),
    ),
    pageAll<R>((f, t) =>
      admin
        .from('payments')
        .select('id, user_id, reviewed_at, updated_at, refunded_amount_pkr, refunded_at')
        .neq('plan_code', 'verified')
        .eq('status', 'approved')
        .not('user_id', 'is', null)
        .gte('updated_at', since)
        .order('id')
        .range(f, t),
    ),
    inWindow('jobs', 'id, parent_id, created_at'),
    inWindow('applications', 'id, tutor_id, created_at'),
    inWindow('application_stage_events', 'id, tutor_id, created_at', (q) => (q as unknown as { eq: (c: string, v: string) => never }).eq('to_stage', 'forwarded')),
    inWindow('user_activity_log', 'id, user_id, created_at', (q) => (q as unknown as { eq: (c: string, v: string) => never }).eq('event', 'document_uploaded')),
    pageAll<R>((f, t) => admin.from('contact_reveals').select('tutor_id, created_at').gte('created_at', since).order('created_at').order('tutor_id').range(f, t)),
    // PR-28: the conversion credit on each fee payment (service role only).
    pageAll<R>((f, t) => admin.from('payment_credits').select('payment_id, staff_id, rule').order('payment_id').range(f, t)).catch(() => [] as R[]),
  ])
  const refunded = (p: R) => (Number(p.refunded_amount_pkr) || 0) > 0 || !!p.refunded_at
  const approvedAt = (p: R) => ((p.reviewed_at as string | null) ?? (p.updated_at as string | null)) || null
  return {
    members: dir.people.map((p) => ({ id: p.id, role: p.role, createdAt: p.createdAt, phoneVerifiedAt: p.phoneVerifiedAt, onboardedAt: p.onboardedAt, excluded: p.excluded })),
    feePaid: firstFeePayments(fees.map((p) => ({ id: p.id as string, userId: p.user_id as string, approvedAt: approvedAt(p), refunded: refunded(p) }))),
    credits: credits.map((c) => ({ paymentId: c.payment_id as string, staffId: (c.staff_id as string | null) ?? null, rule: c.rule as string })),
    plans: plans
      .filter((p) => !refunded(p) && approvedAt(p))
      .map((p) => ({ id: p.id as string, memberId: p.user_id as string, at: approvedAt(p) as string })),
    jobs: jobs.map((j) => ({ id: j.id as string, posterId: (j.parent_id as string | null) ?? null, createdAt: j.created_at as string })),
    applications: apps.map((a) => ({ id: a.id as string, tutorId: a.tutor_id as string, createdAt: a.created_at as string })),
    forwards: forwards.map((a) => ({ id: a.id as string, tutorId: a.tutor_id as string, createdAt: a.created_at as string })),
    uploads: uploads.map((u) => ({ id: u.id as string, memberId: u.user_id as string, createdAt: u.created_at as string })),
    reveals: reveals.map((r) => ({ tutorId: r.tutor_id as string, createdAt: r.created_at as string })),
  }
}

/** The facts for windows starting at or after `sinceMs`. Shared inside one run
 *  (lib/runMemo) — the summary job and Insights load them once. */
export function loadCountFacts(sinceMs: number): Promise<CountFacts> {
  // Rounded to the Pakistan day so every caller in a run shares one load.
  const day = Math.floor((sinceMs + 5 * 3600_000) / 86_400_000) * 86_400_000 - 5 * 3600_000
  return runMemo(`count-facts:${day}`, () => loadFacts(day))
}

/** Every shared count for one window. */
export async function countsFor(span: Span): Promise<Record<CountKey, number>> {
  return countAll(await loadCountFacts(span.start), span)
}

/** The rows behind one count (Overview card trends, Insights drill-down). */
export async function rowsFor(key: CountKey, span: Span): Promise<CountRow[]> {
  return countRows(key, await loadCountFacts(span.start), span)
}

/** The Applications page date chips (PR-19): the shared "Applications" count
 *  for Today, Yesterday, Last 7 days and This month — the same rule and windows
 *  as the Overview and Insights (lib/countsCore countRows 'applications'). */
export async function applicationDateCountsFresh(nowMs: number): Promise<Record<CountPeriod, number>> {
  const w = countWindows(nowMs)
  const facts = await loadCountFacts(Math.min(w.last7.start, w.month.start))
  return Object.fromEntries(COUNT_PERIODS.map((p) => [p.key, countRows('applications', facts, countSpan(p.key, nowMs)).length])) as Record<CountPeriod, number>
}

/** The same, held in memory for a minute (the page is opened often; the facts
 *  load reads the whole People directory). A new Pakistan day is a new key. */
const applicationDateCountsMemo = memoize(
  (_pkDay: string) => applicationDateCountsFresh(Date.now()),
  ['application-date-counts-v1'],
  { revalidate: 60 },
)

export function applicationDateCounts(nowMs = Date.now()): Promise<Record<CountPeriod, number>> {
  return applicationDateCountsMemo(new Date(nowMs + 5 * 3600_000).toISOString().slice(0, 10))
}

/** PR-31 Part D: the same counts, stored by the 1-minute admin cron in
 *  admin_summary 'application-date-counts' — the facts load is ~36 requests,
 *  the page's slowest read when a server had no copy in memory. */
export const APPLICATION_DATE_COUNTS_KEY = 'application-date-counts'
/** A stored copy older than this is not used. */
export const APPLICATION_DATE_COUNTS_MAX_AGE_MS = 3 * 60_000
type StoredDateCounts = { day: string; at: string; counts: Record<CountPeriod, number> }
const pkDayOf = (ms: number) => new Date(ms + 5 * 3600_000).toISOString().slice(0, 10)

export async function storeApplicationDateCounts(nowMs = Date.now()): Promise<void> {
  const admin = createAdminClient()
  if (!admin) return
  const counts = await applicationDateCountsFresh(nowMs)
  const payload: StoredDateCounts = { day: pkDayOf(nowMs), at: new Date(nowMs).toISOString(), counts }
  await admin.from('admin_summary').upsert({ key: APPLICATION_DATE_COUNTS_KEY, payload, computed_at: payload.at })
}

/** The page's read: the stored copy when it is from today (Pakistan) and
 *  under 3 minutes old, else the counts themselves (held a minute). */
export async function applicationDateCountsStored(nowMs = Date.now()): Promise<Record<CountPeriod, number>> {
  const admin = createAdminClient()
  if (admin) {
    const { data } = await admin.from('admin_summary').select('payload').eq('key', APPLICATION_DATE_COUNTS_KEY).maybeSingle()
    const p = (data?.payload ?? null) as StoredDateCounts | null
    if (p && p.day === pkDayOf(nowMs) && nowMs - Date.parse(p.at) < APPLICATION_DATE_COUNTS_MAX_AGE_MS) return p.counts
  }
  return applicationDateCounts(nowMs)
}

// ------------------------------------------------ PR-28 Part C: the tracker ---

/** Paid tutors credited to each staff member in a span — the shared "Paid"
 *  rows split by their payment's conversion credit (lib/countsCore). */
export async function creditedPaidByStaff(span: Span): Promise<Map<string, CountRow[]>> {
  return creditedByStaff(await loadCountFacts(span.start), span)
}

/** Paid tutors in a span whose fee payment has no credit yet (check:counts). */
export async function uncreditedPaidRows(span: Span): Promise<CountRow[]> {
  return uncreditedPaid(await loadCountFacts(span.start), span)
}

/** Every REAL follow-up of a tutor by a staff member in a span (lib/
 *  conversionCreditCore isRealFollowUp) — WhatsApp messages and voice notes,
 *  calls that reached them, staff notes of a call / WhatsApp. Counted tutors
 *  only (the People rule). Ids and times only. */
export async function staffFollowUpRows(span: Span): Promise<TrackerFollowUp[]> {
  const admin = createAdminClient()
  if (!admin) return []
  const from = new Date(span.start).toISOString()
  const to = new Date(span.end).toISOString()
  const [facts, fus, calls, notes] = await Promise.all([
    loadCountFacts(span.start),
    pageAll<R>((f, t) =>
      admin.from('member_follow_ups').select('id, member_id, staff_id, created_at, channel, template_key, source, undone_at').gte('created_at', from).lt('created_at', to).order('created_at').order('id').range(f, t),
    ),
    pageAll<R>((f, t) => admin.from('tutor_contact_logs').select('id, tutor_id, staff_id, created_at, outcome').gte('created_at', from).lt('created_at', to).order('created_at').order('id').range(f, t)),
    pageAll<R>((f, t) =>
      admin.from('member_notes').select('id, member_id, staff_id, created_at, kind, withdrawn_at').in('kind', ['call', 'whatsapp']).gte('created_at', from).lt('created_at', to).order('created_at').order('id').range(f, t),
    ),
  ])
  const tutors = new Set(facts.members.filter((m) => m.role === 'tutor' && memberCounts(m.excluded)).map((m) => m.id))
  const out: TrackerFollowUp[] = []
  const keep = (tutorId: string, c: CreditContact | null) => {
    if (c && tutors.has(tutorId) && isRealFollowUp(c)) out.push({ staffId: c.staffId as string, tutorId, at: c.at })
  }
  for (const r of fus) keep(r.member_id as string, contactFromFollowUp(r as Parameters<typeof contactFromFollowUp>[0]))
  for (const r of calls) keep(r.tutor_id as string, contactFromCallLog(r as Parameters<typeof contactFromCallLog>[0]))
  for (const r of notes) keep(r.member_id as string, contactFromNote(r as Parameters<typeof contactFromNote>[0]))
  return out
}

/** MONEY EARNED between two Pakistan-time days (inclusive), in rupees — the
 *  Partners' ledger profit split (PR-32). Not a new revenue count: it is the
 *  Finance "counted" rule (lib/financeCore countedRevenueBetween over
 *  lib/finance loadFinancePayments — approved, never refunded, by approval
 *  day), and `npm run check:counts` compares it with the Finance totals. The
 *  one amount this file returns; callers are Owner-only. */
export async function revenueFor(fromDay: string, toDay: string): Promise<number> {
  const [{ loadFinancePayments }, { countedRevenueBetween }] = await Promise.all([import('@/lib/finance'), import('@/lib/financeCore')])
  return countedRevenueBetween(await loadFinancePayments(), fromDay, toDay)
}
