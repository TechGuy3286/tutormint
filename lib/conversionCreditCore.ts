// lib/conversionCreditCore.ts — PURE. Staff conversion credit and the target
// tracker (owner, 7 Dec 2026 — PR-28 Part C).
//
// OWNER DECISION: only PAID tutors (the Verification Fee approved, not
// refunded) count toward a staff target. Unpaid sign-ups never count; the ones
// that came through a staff member's link are shown for information only.
//
// THE CREDIT RULE — one staff member (or none) per paid tutor, decided when the
// fee is approved and stored on the payment (table payment_credits):
//   a. 'referral'        the tutor signed up through a staff member's link
//                        (staff_signup_credits, never a 'direct' credit) → them;
//   b. 'last_follow_up'  otherwise the staff member whose LAST REAL follow-up
//                        happened within the 14 days before the payment;
//   c. 'organic'         otherwise nobody.
// A REAL follow-up is a WhatsApp message (incl. a status image / social links
// sent on WhatsApp), a WhatsApp voice note, a call that reached the tutor, a
// staff note of a call / WhatsApp, or (PR-48) the follow-up email to a tutor
// with no number. NOT: "No answer" / "Wrong number", opening a
// profile or the number, "I'm on it" alone, an email / Team inbox message, the
// paid tutor's welcome, a parent follow-up, or anything undone / withdrawn.
// The payment moment is when the payment was made (payments.created_at); the
// count is dated by approval like every "Paid" count (lib/countsCore paid_fee).
// The Owner can reassign a credit with a reason (rule 'owner'; the automatic
// answer is kept).

import { isFollowUpEmailKey } from '@/lib/staffContactCore'

export const CREDIT_WINDOW_DAYS = 14
const DAY_MS = 86_400_000
export const CREDIT_WINDOW_MS = CREDIT_WINDOW_DAYS * DAY_MS
/** The backfill covers payments approved from 1 November 2026 (PKT). */
export const CREDIT_FROM = '2026-10-31T19:00:00.000Z'

export type CreditRule = 'referral' | 'last_follow_up' | 'organic'
export type StoredRule = CreditRule | 'owner'

export const RULE_LABEL: Record<StoredRule, string> = {
  referral: 'Referral link',
  last_follow_up: 'Last follow-up',
  organic: 'Organic',
  owner: 'Reassigned by the Owner',
}

/** One contact with a tutor, as the credit rule reads it. */
export type CreditContact = {
  staffId: string | null
  at: string
  /** whatsapp (message / status image / social links) · voice · call · note
   *  (a staff note of a call or WhatsApp) · email · claim ("I'm on it") ·
   *  welcome · parents. */
  kind: 'whatsapp' | 'voice' | 'call' | 'note' | 'email' | 'followup_email' | 'claim' | 'welcome' | 'parents'
  /** A call that did not reach them: "no_answer" / "wrong_number". */
  attempt?: string | null
  undone?: boolean
}

/** Is this contact a REAL follow-up? */
export function isRealFollowUp(c: CreditContact): boolean {
  if (!c.staffId || c.undone) return false
  if (c.attempt === 'no_answer' || c.attempt === 'wrong_number') return false
  return c.kind === 'whatsapp' || c.kind === 'voice' || c.kind === 'call' || c.kind === 'note' || c.kind === 'followup_email'
}

/** A member_follow_ups row → a contact (template keys ending _voice are voice
 *  notes; channel claim = "I'm on it"; email = Team inbox, except PR-48's
 *  follow-up email to a member with no number — a real follow-up, by the same
 *  rules as a WhatsApp one). */
export function contactFromFollowUp(r: { staff_id: string | null; created_at: string; channel: string | null; template_key: string | null; source: string | null; undone_at: string | null }): CreditContact {
  const kind: CreditContact['kind'] =
    r.source === 'parents' ? 'parents'
    : r.source === 'welcome' ? 'welcome'
    : r.channel === 'claim' ? 'claim'
    : r.channel === 'email' && isFollowUpEmailKey(r.template_key) ? 'followup_email'
    : r.channel === 'email' ? 'email'
    : r.channel === 'call' ? 'call'
    : /_voice$/.test(r.template_key ?? '') ? 'voice'
    : 'whatsapp'
  return { staffId: r.staff_id, at: r.created_at, kind, undone: !!r.undone_at }
}

/** A tutor_contact_logs row (a logged call) → a contact. */
export function contactFromCallLog(r: { staff_id: string | null; created_at: string; outcome: string | null }): CreditContact {
  return { staffId: r.staff_id, at: r.created_at, kind: 'call', attempt: r.outcome === 'no_answer' || r.outcome === 'wrong_number' ? r.outcome : null }
}

/** A member_notes row of kind call / whatsapp → a contact. */
export function contactFromNote(r: { staff_id: string | null; created_at: string; kind: string | null; withdrawn_at: string | null }): CreditContact | null {
  if (r.kind !== 'call' && r.kind !== 'whatsapp') return null
  return { staffId: r.staff_id, at: r.created_at, kind: 'note', undone: !!r.withdrawn_at }
}

export type CreditAnswer ={ staffId: string | null; rule: CreditRule; followUpAt: string | null }

/**
 * The credit for one paid tutor. `paidAt` = when the payment was made.
 * A follow-up exactly 14 days before counts; a moment earlier does not; one
 * after the payment never counts.
 */
export function pickCredit(p: { referralStaffId: string | null; contacts: readonly CreditContact[]; paidAt: string }): CreditAnswer {
  if (p.referralStaffId) return { staffId: p.referralStaffId, rule: 'referral', followUpAt: null }
  const paid = Date.parse(p.paidAt)
  if (!Number.isFinite(paid)) return { staffId: null, rule: 'organic', followUpAt: null }
  let best: CreditContact | null = null
  for (const c of p.contacts) {
    if (!isRealFollowUp(c)) continue
    const t = Date.parse(c.at)
    if (!Number.isFinite(t) || t > paid || t < paid - CREDIT_WINDOW_MS) continue
    if (!best || t > Date.parse(best.at)) best = c
  }
  return best ? { staffId: best.staffId, rule: 'last_follow_up', followUpAt: best.at } : { staffId: null, rule: 'organic', followUpAt: null }
}

/** The Owner's reassign reason: 3–600 characters of plain words. */
export function parseReassignReason(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const t = v.replace(/\s+/g, ' ').trim()
  return t.length >= 3 && t.length <= 600 ? t : null
}

// ------------------------------------------------------------- tracker ---

const PK_OFFSET_MS = 5 * 3_600_000

export type Span = { start: number; end: number }

/** Today so far (Pakistan time). */
export function todaySpan(nowMs: number): Span {
  const local = nowMs + PK_OFFSET_MS
  const start = local - (((local % DAY_MS) + DAY_MS) % DAY_MS) - PK_OFFSET_MS
  return { start, end: start + DAY_MS }
}

/** This week so far: Monday 00:00 Pakistan time to the end of today. */
export function weekSpan(nowMs: number): Span {
  const today = todaySpan(nowMs)
  const dow = new Date(today.start + PK_OFFSET_MS).getUTCDay() // 0 = Sunday
  const back = (dow + 6) % 7
  return { start: today.start - back * DAY_MS, end: today.end }
}

const inSpan = (iso: string | null | undefined, s: Span) => {
  const t = Date.parse(iso ?? '')
  return Number.isFinite(t) && t >= s.start && t < s.end
}

/** A follow-up as the tracker counts it (real ones only). */
export type TrackerFollowUp = { staffId: string; tutorId: string; at: string }

/** Follow-ups done: same tutor, same Pakistan day = one (the pipeline's rule). */
export function foldFollowUps(rows: readonly TrackerFollowUp[]): TrackerFollowUp[] {
  const seen = new Set<string>()
  const out: TrackerFollowUp[] = []
  for (const r of [...rows].sort((a, b) => a.at.localeCompare(b.at))) {
    const day = new Date(Date.parse(r.at) + PK_OFFSET_MS).toISOString().slice(0, 10)
    const k = `${r.staffId}|${r.tutorId}|${day}`
    if (seen.has(k)) continue
    seen.add(k)
    out.push(r)
  }
  return out
}

export type TrackerFigures = {
  today: number
  week: number
  month: number
  /** Paid ÷ counted days started so far (one decimal). */
  dailyAverage: number
  /** dailyAverage × the counted days of the month (rounded); a past month = its total. */
  projected: number
  followUps: number
  tutorsFollowed: number
  /** month ÷ tutorsFollowed as a whole percent; null with nobody followed up. */
  conversionPct: number | null
  /** PR-29: the same four numbers for Today / This week / This month — My day's
   *  Performance table and Team activity's tracker read THIS (one rule). */
  periods: Record<PerfPeriod, PeriodFigures>
  /** PR-30: what Today / This week / This month are compared with (yesterday,
   *  last week and last month over the same days so far — previousPerfSpan). */
  previous: Record<ComparedPeriod, PeriodFigures>
}

/** PR-29 — My day / Team activity performance periods. "This week" is Monday
 *  00:00 PKT, counted from the 1st when the week began in the last month (the
 *  tracker's own week); outside the current month Today and This week are 0.
 *  PR-30: a Yesterday column (the whole PKT day before today — on the 1st it
 *  is the last day of the month before). */
export const PERF_PERIODS = ['today', 'yesterday', 'week', 'month'] as const
export type PerfPeriod = (typeof PERF_PERIODS)[number]
export const PERF_PERIOD_LABEL: Record<PerfPeriod, string> = { today: 'Today', yesterday: 'Yesterday', week: 'This week', month: 'This month' }

/** PR-30 — the periods that show a difference, and what each is compared with:
 *    Today       vs yesterday (the whole day — the Yesterday column);
 *    This week   vs last week, the same number of days so far (this week's
 *                span moved back 7 days: Mon–Wed vs last Mon–Wed; a week that
 *                began on the 1st is compared with the same weekdays a week
 *                earlier);
 *    This month  vs last month, the same days so far (1–8 Dec vs 1–8 Nov;
 *                a past month: all its days, against the same number of days
 *                of the month before, never past that month's end — 31 Dec
 *                is compared with 1–30 Nov).
 *  Days are whole Pakistan days; today counts as a day. */
export const COMPARED_PERIODS = ['today', 'week', 'month'] as const
export type ComparedPeriod = (typeof COMPARED_PERIODS)[number]
export const COMPARE_LABEL: Record<ComparedPeriod, string> = { today: 'yesterday', week: 'last week', month: 'last month' }

export type PeriodFigures = {
  /** Real follow-ups, one per tutor per PKT day (foldFollowUps). */
  followUps: number
  /** Tutors with at least one real follow-up in the period (unique). */
  tutorsFollowed: number
  /** Paid tutors credited to the staff member (approval time in the period). */
  paid: number
  /** paid ÷ tutorsFollowed in the SAME period, whole percent; null = nobody followed up. */
  conversionPct: number | null
}

/** The span of a performance period inside `month` (null = not counted: a
 *  month that is not the current one has no Today / This week). */
export function perfSpan(period: PerfPeriod, month: Span, nowMs: number): Span | null {
  if (period === 'month') return month
  const current = nowMs >= month.start && nowMs < month.end
  if (!current) return null
  const today = todaySpan(nowMs)
  if (period === 'today') return today
  if (period === 'yesterday') return { start: today.start - DAY_MS, end: today.start }
  const wk = weekSpan(nowMs)
  return { start: Math.max(wk.start, month.start), end: wk.end }
}

/** The first instant (PKT midnight) of the month before the one starting at
 *  `monthStart` (itself a PKT midnight on the 1st). */
export function previousMonthStart(monthStart: number): number {
  const d = new Date(monthStart - DAY_MS + PK_OFFSET_MS)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - PK_OFFSET_MS
}

/** PR-30 — the span a compared period is measured against (COMPARED_PERIODS),
 *  or null when the period itself is not counted (Today / This week of a past
 *  month). Whole PKT days. */
export function previousPerfSpan(period: ComparedPeriod, month: Span, nowMs: number): Span | null {
  const cur = perfSpan(period, month, nowMs)
  if (!cur) return null
  if (period === 'today') return { start: cur.start - DAY_MS, end: cur.start }
  if (period === 'week') return { start: cur.start - 7 * DAY_MS, end: cur.end - 7 * DAY_MS }
  // month: the days counted so far (all of them for a past month).
  const end = Math.min(month.end, todaySpan(nowMs).end)
  const days = Math.max(1, Math.round((end - month.start) / DAY_MS))
  const prevStart = previousMonthStart(month.start)
  return { start: prevStart, end: Math.min(prevStart + days * DAY_MS, month.start) }
}

/** The widest span the tracker needs (the month before through today). */
export function trackerWideSpan(month: Span, nowMs: number): Span {
  const today = todaySpan(nowMs)
  return { start: Math.min(previousMonthStart(month.start), today.start - 8 * DAY_MS), end: Math.max(month.end, today.end) }
}

export type DeltaTone = 'up' | 'down' | 'same'
/** The difference shown beside a compared number: higher is better on every
 *  row. Conversion is in percentage points. null = nothing to compare (no
 *  conversion rate on one side). */
export type PerfDelta = { diff: number; tone: DeltaTone; text: string } | null

export function perfDelta(cur: number | null, prev: number | null, period: ComparedPeriod, pct = false): PerfDelta {
  if (cur == null || prev == null) return null
  const diff = cur - prev
  const vs = `vs ${COMPARE_LABEL[period]}`
  if (diff === 0) return { diff, tone: 'same', text: `same as ${COMPARE_LABEL[period]}` }
  const unit = pct ? ' pts' : ''
  return { diff, tone: diff > 0 ? 'up' : 'down', text: `${diff > 0 ? '▲' : '▼'}${Math.abs(diff)}${unit} ${vs}` }
}

/** The four performance numbers of one period. */
export function periodFigures(p: { paid: readonly { at: string }[]; followUps: readonly TrackerFollowUp[]; span: Span | null }): PeriodFigures {
  if (!p.span) return { followUps: 0, tutorsFollowed: 0, paid: 0, conversionPct: null }
  const s = p.span
  const paid = p.paid.filter((x) => inSpan(x.at, s)).length
  const folded = foldFollowUps(p.followUps.filter((f) => inSpan(f.at, s)))
  const tutorsFollowed = new Set(folded.map((f) => f.tutorId)).size
  return { followUps: folded.length, tutorsFollowed, paid, conversionPct: tutorsFollowed > 0 ? Math.round((paid / tutorsFollowed) * 100) : null }
}

/**
 * One staff member's tracker numbers. `paid` = their credited paid tutors with
 * the approval time; `followUps` = their real follow-ups (any dates).
 * `countedDays` / `countedStarted` come from lib/staffTargetsCore (the month's
 * counting start).
 */
export function trackerFigures(p: {
  paid: readonly { at: string }[]
  followUps: readonly TrackerFollowUp[]
  month: Span
  nowMs: number
  countedDays: number
  /** Counted days that have started (today included); 0 before the start. */
  countedStarted: number
}): TrackerFigures {
  const month = p.paid.filter((x) => inSpan(x.at, p.month)).length
  const current = p.nowMs >= p.month.start && p.nowMs < p.month.end
  const today = current ? p.paid.filter((x) => inSpan(x.at, todaySpan(p.nowMs))).length : 0
  const wk = weekSpan(p.nowMs)
  const week = current ? p.paid.filter((x) => inSpan(x.at, { start: Math.max(wk.start, p.month.start), end: wk.end })).length : 0
  const days = Math.max(0, Math.min(p.countedDays, p.countedStarted))
  const dailyAverage = days > 0 ? Math.round((month / days) * 10) / 10 : 0
  const projected = p.nowMs >= p.month.end ? month : days > 0 ? Math.round((month / days) * p.countedDays) : 0
  const inMonth = foldFollowUps(p.followUps.filter((f) => inSpan(f.at, p.month)))
  const tutorsFollowed = new Set(inMonth.map((f) => f.tutorId)).size
  const periods = Object.fromEntries(
    PERF_PERIODS.map((k) => [k, periodFigures({ paid: p.paid, followUps: p.followUps, span: perfSpan(k, p.month, p.nowMs) })]),
  ) as Record<PerfPeriod, PeriodFigures>
  const previous = Object.fromEntries(
    COMPARED_PERIODS.map((k) => [k, periodFigures({ paid: p.paid, followUps: p.followUps, span: previousPerfSpan(k, p.month, p.nowMs) })]),
  ) as Record<ComparedPeriod, PeriodFigures>
  return {
    periods,
    previous,
    today,
    week,
    month,
    dailyAverage,
    projected,
    followUps: inMonth.length,
    tutorsFollowed,
    conversionPct: tutorsFollowed > 0 ? Math.round((month / tutorsFollowed) * 100) : null,
  }
}

/** The drill-down lists behind the tracker numbers. */
export const TRACKER_LISTS = [
  'today',
  'yesterday',
  'week',
  'month',
  'followups',
  'followed',
  'followups_today',
  'followups_yesterday',
  'followups_week',
  'followed_today',
  'followed_yesterday',
  'followed_week',
] as const
export type TrackerList = (typeof TRACKER_LISTS)[number]
export function parseTrackerList(v: string | null | undefined): TrackerList {
  return (TRACKER_LISTS as readonly string[]).includes(v ?? '') ? (v as TrackerList) : 'month'
}
export const TRACKER_LIST_LABEL: Record<TrackerList, string> = {
  today: 'Paid tutors credited today',
  yesterday: 'Paid tutors credited yesterday',
  week: 'Paid tutors credited this week',
  month: 'Paid tutors credited this month',
  followups: 'Follow-ups done this month',
  followed: 'Tutors followed up this month',
  followups_today: 'Follow-ups done today',
  followups_yesterday: 'Follow-ups done yesterday',
  followups_week: 'Follow-ups done this week',
  followed_today: 'Tutors followed up today',
  followed_yesterday: 'Tutors followed up yesterday',
  followed_week: 'Tutors followed up this week',
}

/** PR-29: what a tracker list holds — paid tutors or follow-ups / tutors
 *  followed up — and over which period. */
export function trackerListParts(l: TrackerList): { what: 'paid' | 'followups' | 'followed'; period: PerfPeriod } {
  if (l === 'today' || l === 'yesterday' || l === 'week' || l === 'month') return { what: 'paid', period: l }
  const [what, period] = l.split('_') as ['followups' | 'followed', PerfPeriod | undefined]
  return { what, period: period ?? 'month' }
}

/** The list behind one cell of the performance table. */
export function trackerListFor(what: 'paid' | 'followups' | 'followed', period: PerfPeriod): TrackerList {
  if (what === 'paid') return period
  return period === 'month' ? what : (`${what}_${period}` as TrackerList)
}

/** Who may see the realistic target: the Owner only. */
export function seesRealisticTarget(adminRole: string | null | undefined): boolean {
  return adminRole === 'owner'
}
