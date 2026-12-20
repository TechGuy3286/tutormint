import 'server-only'

// lib/myDay.ts — Admin → My day (PR-29), the I/O half. Rules: lib/myDayCore.ts.
//
// Everything here is read from what other screens already use, so the numbers
// agree everywhere:
//   • New sign-ups today   lib/counts rowsFor('tutor_signups', today) — the
//                          Overview "New tutors" rows (People rule); stage and
//                          "due now" from the stored People card.
//   • Today's paid tutors  lib/counts rowsFor('paid_fee', today) — the shared
//                          "Paid" count; welcome from the stored card (the same
//                          fact as the Overview "Paid, not welcomed" row),
//                          status image from member_follow_ups.
//   • Follow-ups due now   lib/followUpMode modeQueue — follow-up mode's own
//                          queue for the staff member whose day it is.
//   • Performance          lib/conversionCredit loadStaffPerformance — the
//                          same card Team activity draws.
// Service role. Names, cities, ids and times — never a phone, email or rupees.

import { createAdminClient } from '@/lib/supabase/admin'
import { pageAllIn, READ_CONCURRENCY } from '@/lib/pageAll'
import { formatName } from '@/lib/formatName'
import { loadActiveStaff } from '@/lib/activeStaff'
import { rowsFor } from '@/lib/counts'
import { todaySpan } from '@/lib/conversionCreditCore'
import { loadStaffPerformance, type TrackerCard } from '@/lib/conversionCredit'
import { liveOnIt } from '@/lib/memberClaims'
import { modeQueue } from '@/lib/followUpMode'
import { MODE_STAGES } from '@/lib/followUpModeCore'
import { inJoined, joinedChipSpans, joinedSpan, NO_FOLLOW_FILTER, sortByJoined, type FollowFilter } from '@/lib/joinedFilterCore'
import { followUpDue, type PipeCard } from '@/lib/tutorPipeline'
import { STAGE_LABEL, isFollowStage, type FollowStage } from '@/lib/tutorPipelineCore'
import { STATUS_FOLLOW_UP_SOURCE } from '@/lib/social/statusImageCore'
import { loadImageProfileFacts } from '@/lib/social/imageVersion'
import { imageVersionKey, STATUS_DRAW } from '@/lib/social/imageVersionCore'
import { loadAllRowsStaff } from '@/lib/staffAllRows'
import type { AdminActor } from '@/lib/adminAuth'
import type { AdminRole } from '@/lib/adminAccessCore'
import { mayPickStaff, myDayStaffId, orderPaidToday, orderSignups, type DueStage, type PaidToday, type SignupToday } from '@/lib/myDayCore'

type R = Record<string, unknown>
const LIST = 'people:tutor'
const DUE_SHOWN = 5

export type StaffOption = { id: string; name: string }

export type MyDay = {
  staff: { id: string; name: string; adminRole: AdminRole | null }
  /** The viewer may pick another staff member (Owner, 'staff.all_rows' grant). */
  mayPick: boolean
  staffOptions: StaffOption[]
  signups: SignupToday[]
  paid: PaidToday[]
  due: DueStage[]
  /** PR-30: the Joined chips' numbers over the due tutors. */
  joinedCounts: Record<string, number>
  performance: TrackerCard | null
}

/** Working staff for the picker and the id check — PR-30: the one shared list
 *  (lib/activeStaff: not former, suspended or paused; the Team page's names). */
async function loadStaffOptions(): Promise<(StaffOption & { adminRole: AdminRole })[]> {
  return (await loadActiveStaff()).map((s) => ({ id: s.id, name: s.name, adminRole: s.adminRole as AdminRole }))
}

/** The stored People cards of these tutors (admin_list_rows people:tutor). */
async function storedCards(ids: string[]): Promise<Map<string, PipeCard>> {
  const admin = createAdminClient()
  const out = new Map<string, PipeCard>()
  if (!admin || ids.length === 0) return out
  const rows = await pageAllIn<R, string>(
    ids,
    (part, f, t) => admin.from('admin_list_rows').select('member_id, row').eq('list', LIST).in('member_id', part).order('member_id').range(f, t),
    100,
    READ_CONCURRENCY,
  )
  for (const r of rows) {
    const pipe = ((r.row ?? {}) as { pipe?: PipeCard }).pipe
    if (pipe) out.set(r.member_id as string, pipe)
  }
  return out
}

async function namesAndCities(ids: string[]): Promise<Map<string, { name: string; city: string | null }>> {
  const admin = createAdminClient()
  const out = new Map<string, { name: string; city: string | null }>()
  if (!admin || ids.length === 0) return out
  const rows = await pageAllIn<R, string>(ids, (part, f, t) => admin.from('profiles').select('id, full_name, city').in('id', part).order('id').range(f, t), 100, READ_CONCURRENCY)
  for (const p of rows) out.set(p.id as string, { name: formatName((p.full_name as string | null) ?? '') || 'Tutor', city: ((p.city as string | null) ?? '').trim() || null })
  return out
}

/** New tutor sign-ups today (the shared count's rows), newest first. */
export async function loadSignupsToday(viewerId: string, nowMs = Date.now()): Promise<SignupToday[]> {
  const rows = await rowsFor('tutor_signups', todaySpan(nowMs))
  const ids = [...new Set(rows.map((r) => r.memberId).filter((x): x is string => !!x))]
  const [cards, people, onIt] = await Promise.all([storedCards(ids), namesAndCities(ids), liveOnIt(ids)])
  const at = new Map(rows.map((r) => [r.memberId as string, r.at]))
  return orderSignups(
    ids.map((id) => {
      const c = cards.get(id) ?? null
      const o = onIt.get(id)
      return {
        id,
        name: people.get(id)?.name ?? 'Tutor',
        city: people.get(id)?.city ?? null,
        signedUpAt: at.get(id) as string,
        stage: c?.stage ?? null,
        dueStage: c && isFollowStage(c.stage) && followUpDue(c) ? (c.stage as FollowStage) : null,
        onIt: o ? { staffName: o.staffName, mine: o.staffId === viewerId } : null,
      }
    }),
  )
}

/** Today's paid tutors (the shared "Paid" rows): welcome and status image done or not. */
export async function loadPaidToday(nowMs = Date.now()): Promise<PaidToday[]> {
  const admin = createAdminClient()
  if (!admin) return []
  const rows = await rowsFor('paid_fee', todaySpan(nowMs))
  const ids = [...new Set(rows.map((r) => r.memberId).filter((x): x is string => !!x))]
  if (ids.length === 0) return []
  const [cards, people, status, image] = await Promise.all([
    storedCards(ids),
    namesAndCities(ids),
    pageAllIn<R, string>(
      ids,
      (part, f, t) =>
        admin.from('member_follow_ups').select('id, member_id, created_at').eq('source', STATUS_FOLLOW_UP_SOURCE).is('undone_at', null).in('member_id', part).order('id').range(f, t),
      100,
      READ_CONCURRENCY,
    ),
    loadImageProfileFacts(admin, ids),
  ])
  const sent = new Map<string, string>()
  for (const s of status) {
    const k = s.member_id as string
    const prev = sent.get(k)
    if (!prev || String(s.created_at) > prev) sent.set(k, s.created_at as string)
  }
  const at = new Map(rows.map((r) => [r.memberId as string, r.at]))
  return orderPaidToday(
    ids.map((id) => {
      const f = image.get(id)
      return {
        id,
        name: people.get(id)?.name ?? 'Tutor',
        paidAt: at.get(id) as string,
        welcome: cards.get(id)?.welcome ?? null,
        statusSentAt: sent.get(id) ?? null,
        statusImageKey: f?.statusAllowed ? imageVersionKey(f, STATUS_DRAW) : null,
      }
    }),
  )
}

/** Follow-ups due now for this staff member — follow-up mode's own queues.
 *  PR-30: narrowed by the Joined filter (and Newest / Oldest first); the
 *  Joined chips' numbers count the due tutors of every stage in each window. */
export async function loadDueNow(staff: AdminActor, filter: FollowFilter = NO_FOLLOW_FILTER, nowMs = Date.now()): Promise<{ due: DueStage[]; joinedCounts: Record<string, number> }> {
  const queues = await Promise.all(
    MODE_STAGES.map(async (stage) => ({
      stage,
      q: await modeQueue(staff, stage, nowMs).catch(() => ({ ids: [] as string[], stuck: new Set<string>(), joinedAt: new Map<string, string>() })),
    })),
  )
  const joinedCounts: Record<string, number> = {}
  for (const w of joinedChipSpans(filter.joined, nowMs)) {
    const span = { start: Date.parse(w.since), end: Date.parse(w.until) }
    joinedCounts[w.key] = queues.reduce((n, { q }) => n + q.ids.filter((id) => inJoined(q.joinedAt.get(id), span)).length, 0)
  }
  const span = filter.joined ? joinedSpan(filter.joined, nowMs) : null
  const lists = queues.map(({ stage, q }) => ({
    stage,
    ids: sortByJoined(
      q.ids.filter((id) => inJoined(q.joinedAt.get(id), span)),
      filter.sort,
      (id) => q.joinedAt.get(id),
    ),
  }))
  const firstIds = lists.flatMap((x) => x.ids.slice(0, DUE_SHOWN))
  const people = await namesAndCities(firstIds)
  const due = lists.map(({ stage, ids }) => ({
    stage,
    label: STAGE_LABEL[stage],
    count: ids.length,
    first: ids.slice(0, DUE_SHOWN).map((id) => ({ id, name: people.get(id)?.name ?? 'Tutor' })),
  }))
  return { due, joinedCounts }
}

/** The whole page for `viewer`, showing `requested`'s day when allowed. */
export async function loadMyDay(viewer: AdminActor, requested: string | null, nowMs = Date.now(), filter: FollowFilter = NO_FOLLOW_FILTER): Promise<MyDay> {
  const [options, grant] = await Promise.all([loadStaffOptions(), loadAllRowsStaff()])
  const mayPick = mayPickStaff(viewer, grant)
  const staffId = myDayStaffId(viewer, requested, mayPick, new Set(options.map((o) => o.id)))
  const me = options.find((o) => o.id === staffId)
  const staffActor: AdminActor = staffId === viewer.id ? viewer : { id: staffId, adminRole: (me?.adminRole ?? 'operations') as AdminRole, email: null }
  const [signups, paid, due, performance] = await Promise.all([
    loadSignupsToday(viewer.id, nowMs),
    loadPaidToday(nowMs),
    loadDueNow(staffActor, filter, nowMs),
    loadStaffPerformance(viewer.adminRole, staffId, nowMs),
  ])
  return {
    staff: { id: staffId, name: me?.name ?? 'You', adminRole: (me?.adminRole ?? viewer.adminRole) as AdminRole },
    mayPick,
    staffOptions: mayPick ? options.map(({ id, name }) => ({ id, name })) : [],
    signups,
    paid,
    due: due.due,
    joinedCounts: due.joinedCounts,
    performance,
  }
}
