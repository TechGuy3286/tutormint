// lib/myDayCore.ts — PURE. Admin → My day (PR-29, owner 8 Dec 2026).
//
// One page per staff member: TODAY'S WORK (new tutor sign-ups today, today's
// paid tutors with "Send welcome" / "Send status image", follow-ups due now)
// and PERFORMANCE (Today / This week / This month — the PR-28 credit rules,
// lib/conversionCreditCore periodFigures; Team activity shows the same card).
// No rupees anywhere on it.
//
// WHO SEES WHOSE DAY: every staff role opens their own (SCREEN_ACCESS.myDay).
// The Owner may pick any staff member; so may accounts on the
// 'staff.all_rows' grant (Mohsin, Salman — PR-28) — "all rows as their grants
// allow". Everyone else always gets their own day, whatever the URL says. The
// Owner's private realistic target is shown to the Owner only.

import type { FollowStage, PipeStage } from '@/lib/tutorPipelineCore'
import { perfDelta, type ComparedPeriod, type DeltaTone, type PerfDelta, type PeriodFigures, type TrackerList } from '@/lib/conversionCreditCore'

export const MY_DAY_PATH = '/admin/my-day'

/** May this viewer open another staff member's My day? */
export function mayPickStaff(viewer: { id: string; adminRole: string | null | undefined }, allRowsGrant: ReadonlySet<string>): boolean {
  return viewer.adminRole === 'owner' || allRowsGrant.has(viewer.id)
}

/** Whose day is shown: the requested staff member when the viewer may pick and
 *  the id is a staff member; otherwise the viewer's own. */
export function myDayStaffId(viewer: { id: string }, requested: string | null | undefined, mayPick: boolean, staffIds: ReadonlySet<string>): string {
  if (!mayPick || !requested) return viewer.id
  return staffIds.has(requested) ? requested : viewer.id
}

export function myDayHref(staffId?: string | null): string {
  return staffId ? `${MY_DAY_PATH}?staff=${encodeURIComponent(staffId)}` : MY_DAY_PATH
}

// ------------------------------------------------------------ today's work ---

export type SignupToday = {
  id: string
  name: string
  city: string | null
  signedUpAt: string
  /** The People stage (null when the stored card is not built yet). */
  stage: PipeStage | null
  /** The follow-up stage this tutor is due in now, else null. */
  dueStage: FollowStage | null
  onIt: { staffName: string; mine: boolean } | null
}

/** Newest first; ties by name. */
export function orderSignups<T extends { signedUpAt: string; name: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => Date.parse(b.signedUpAt) - Date.parse(a.signedUpAt) || a.name.localeCompare(b.name))
}

/** "Start follow-up" opens follow-up mode on this tutor's stage with the tutor
 *  first; a tutor who is not due in a followed-up stage opens their page. */
export function startFollowUpHref(row: Pick<SignupToday, 'id' | 'dueStage'>): string {
  if (row.dueStage) return `/admin/users/follow-up-mode?stage=${row.dueStage}&first=${row.id}`
  return `/admin/users/${row.id}?from=my-day`
}

export type PaidToday = {
  id: string
  name: string
  paidAt: string
  welcome: { id: string; at: string; by: string | null } | null
  /** The newest status image follow-up that stands (not undone). */
  statusSentAt: string | null
  /** The status image's version key — only for a tutor who may get one. */
  statusImageKey: string | null
}

/** Welcome done / status image done. A welcome is what clears the Overview
 *  "Paid, not welcomed" row (lib/paidWelcomeCore welcomeDue — unchanged). */
export function paidTodayDone(r: Pick<PaidToday, 'welcome' | 'statusSentAt'>): { welcome: boolean; status: boolean } {
  return { welcome: !!r.welcome, status: !!r.statusSentAt }
}

/** Not done first (nothing sent, then one of two), then newest payment. */
export function orderPaidToday<T extends Pick<PaidToday, 'welcome' | 'statusSentAt' | 'paidAt'>>(rows: readonly T[]): T[] {
  const left = (r: T) => Number(!r.welcome) + Number(!r.statusSentAt)
  return [...rows].sort((a, b) => left(b) - left(a) || Date.parse(b.paidAt) - Date.parse(a.paidAt))
}

export type DueStage = { stage: FollowStage; label: string; count: number; first: { id: string; name: string }[] }

// ------------------------------------------------------------- performance ---

export type PerfRowKey = 'followUps' | 'tutorsFollowed' | 'paid' | 'conversion'

export const PERF_ROWS: { key: PerfRowKey; label: string; hint: string; list: 'followups' | 'followed' | 'paid' | null }[] = [
  { key: 'followUps', label: 'Follow-ups done', hint: 'Real ones only: a WhatsApp message or voice note sent, a call that reached the tutor (one per tutor per day).', list: 'followups' },
  { key: 'tutorsFollowed', label: 'Tutors followed up', hint: 'Each tutor once.', list: 'followed' },
  { key: 'paid', label: 'Converted to paid', hint: 'Paid tutors credited to you (referral link, else your last real follow-up within 14 days before the payment).', list: 'paid' },
  { key: 'conversion', label: 'Conversion rate', hint: 'Paid ÷ tutors followed up in the same period.', list: null },
]

/** The value of one cell (conversion as "N%" or "—"). */
export function perfCell(f: PeriodFigures, key: PerfRowKey): { n: number | null; text: string } {
  if (key === 'conversion') return { n: f.conversionPct, text: f.conversionPct == null ? '—' : `${f.conversionPct}%` }
  const n = key === 'followUps' ? f.followUps : key === 'tutorsFollowed' ? f.tutorsFollowed : f.paid
  return { n, text: String(n) }
}

/** PR-30: the difference under a compared cell (Today vs yesterday, This week
 *  vs last week, This month vs last month — lib/conversionCreditCore
 *  perfDelta). Conversion in percentage points; null when a rate is missing. */
export function perfCellDelta(cur: PeriodFigures, prev: PeriodFigures, key: PerfRowKey, period: ComparedPeriod): PerfDelta {
  return perfDelta(perfCell(cur, key).n, perfCell(prev, key).n, period, key === 'conversion')
}

/** Green when better, red when worse, grey when equal (all AA on white —
 *  scripts/contrast-check.ts). */
export const DELTA_CLASS: Record<DeltaTone, string> = { up: 'text-tm-green-deep', down: 'text-tm-red', same: 'text-gray-600' }

/** The page's own list link: the credits list, back to My day. */
export function perfListHref(staffId: string, list: TrackerList, month: string): string {
  const q = new URLSearchParams({ staff: staffId, list, month, from: 'my-day' })
  return `/admin/team-activity/credits?${q.toString()}`
}

/** May the viewer open the list behind a number for this staff member? Their
 *  own always; another's when they may pick (My day) or the tracker already
 *  lets them (Team activity's everyone-scope roles). */
export function mayOpenStaffList(p: { viewerId: string; staffId: string; mayPick: boolean; trackerEveryone: boolean }): boolean {
  return p.viewerId === p.staffId || p.mayPick || p.trackerEveryone
}
