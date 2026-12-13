// scripts/test-pr30.ts — PR-30 (owner, 8 Dec 2026). Invented data only.
//   A  Performance vs the period before: a Yesterday column; Today vs
//      yesterday, This week vs last week and This month vs last month over the
//      same days so far; differences and colours (better / worse / equal,
//      zero, no rate); conversion in percentage points; both screens share
//      the figures and check:counts compares them.
//   B  Staff pickers: working staff only (never former, suspended or paused),
//      the Team page's names from one helper; former staff's open claims are
//      released; routes refuse handing work to anyone else.
//   C  People "Joined" filter: windows (Pakistan time, the lib/counts rules),
//      Last month, Custom dates, counts, combination with stage chips and
//      search, Newest / Oldest first, kept in the address, carried by Export
//      CSV and Start follow-ups; My day offers it too.
//   D  Applications: one database call each for the board and the forward
//      inputs; one row builder for both paths; pictures with the board.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  COMPARED_PERIODS,
  PERF_PERIODS,
  PERF_PERIOD_LABEL,
  perfDelta,
  perfSpan,
  previousMonthStart,
  previousPerfSpan,
  trackerFigures,
  trackerListFor,
  trackerListParts,
  trackerWideSpan,
  TRACKER_LISTS,
  TRACKER_LIST_LABEL,
  type PeriodFigures,
} from '../lib/conversionCreditCore'
import { DELTA_CLASS, perfCellDelta } from '../lib/myDayCore'
import { activeStaffOptions, claimsToRelease, isActiveStaffRow, staffDisplayName, type StaffRow } from '../lib/activeStaffCore'
import { formatName } from '../lib/formatName'
import {
  followFilterBody,
  inJoined,
  joinedChipSpans,
  joinedLabel,
  joinedSpan,
  lastMonthSpan,
  listOrderFor,
  matchesListSearch,
  parseDay,
  parseFollowFilter,
  parseJoined,
  parseSort,
  sortByJoined,
  withJoined,
} from '../lib/joinedFilterCore'
import { countSpan } from '../lib/countsCore'
import { peopleExportHref, peopleListQuery, PEOPLE_LIST_KEYS } from '../lib/peopleListQuery'
import { consentFromRows } from '../lib/tuitionConsent'

const ROOT = join(__dirname, '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')

const H = 3_600_000
const D = 24 * H
const PK = 5 * H
// Tuesday 8 Dec 2026, 15:00 PKT (10:00 UTC).
const NOW = Date.parse('2026-12-08T10:00:00.000Z')
const pkMidnight = (day: string) => Date.parse(`${day}T00:00:00Z`) - PK
const DEC = { start: pkMidnight('2026-12-01'), end: pkMidnight('2027-01-01') }
const NOV = { start: pkMidnight('2026-11-01'), end: pkMidnight('2026-12-01') }
const iso = (ms: number) => new Date(ms).toISOString()
const fig = (followUps: number, tutorsFollowed: number, paid: number): PeriodFigures => ({
  followUps,
  tutorsFollowed,
  paid,
  conversionPct: tutorsFollowed > 0 ? Math.round((paid / tutorsFollowed) * 100) : null,
})

// ---------------------------------------------------------------- A ----

test('A: a Yesterday column sits next to Today; Today, This week and This month are compared', () => {
  assert.deepEqual([...PERF_PERIODS], ['today', 'yesterday', 'week', 'month'])
  assert.equal(PERF_PERIOD_LABEL.yesterday, 'Yesterday')
  assert.deepEqual([...COMPARED_PERIODS], ['today', 'week', 'month'])
  const y = perfSpan('yesterday', DEC, NOW)!
  assert.equal(y.start, pkMidnight('2026-12-07'))
  assert.equal(y.end, pkMidnight('2026-12-08'))
})

test('A: periods line up — yesterday, last week and last month over the same days so far', () => {
  // Today vs the whole of yesterday.
  assert.deepEqual(previousPerfSpan('today', DEC, NOW), { start: pkMidnight('2026-12-07'), end: pkMidnight('2026-12-08') })
  // Tue 8 Dec: this week = Mon 7–Tue 8; last week = Mon 30 Nov–Tue 1 Dec.
  assert.deepEqual(perfSpan('week', DEC, NOW), { start: pkMidnight('2026-12-07'), end: pkMidnight('2026-12-09') })
  assert.deepEqual(previousPerfSpan('week', DEC, NOW), { start: pkMidnight('2026-11-30'), end: pkMidnight('2026-12-02') })
  // 1–8 Dec vs 1–8 Nov.
  assert.deepEqual(previousPerfSpan('month', DEC, NOW), { start: pkMidnight('2026-11-01'), end: pkMidnight('2026-11-09') })
  // A week that began last month is counted from the 1st, and compared with the same weekdays a week earlier.
  const thu3 = Date.parse('2026-12-03T10:00:00Z') // Thu 3 Dec; the week began Mon 30 Nov
  assert.deepEqual(perfSpan('week', DEC, thu3), { start: pkMidnight('2026-12-01'), end: pkMidnight('2026-12-04') })
  assert.deepEqual(previousPerfSpan('week', DEC, thu3), { start: pkMidnight('2026-11-24'), end: pkMidnight('2026-11-27') })
  // On the 1st, Yesterday is the last day of the month before.
  const first = Date.parse('2026-12-01T05:00:00Z')
  assert.deepEqual(perfSpan('yesterday', DEC, first), { start: pkMidnight('2026-11-30'), end: pkMidnight('2026-12-01') })
  // 31 Mar vs Feb: never past February's end.
  const MAR = { start: pkMidnight('2027-03-01'), end: pkMidnight('2027-04-01') }
  assert.deepEqual(previousPerfSpan('month', MAR, Date.parse('2027-03-31T10:00:00Z')), { start: pkMidnight('2027-02-01'), end: pkMidnight('2027-03-01') })
  // A past month (Team activity → November): the whole month vs the same days of October.
  assert.deepEqual(previousPerfSpan('month', NOV, NOW), { start: pkMidnight('2026-10-01'), end: pkMidnight('2026-10-31') })
  assert.equal(previousPerfSpan('today', NOV, NOW), null, 'a past month has no Today')
  assert.equal(previousPerfSpan('week', NOV, NOW), null)
  // January's month before is last year's December.
  assert.equal(previousMonthStart(pkMidnight('2027-01-01')), pkMidnight('2026-12-01'))
  // The tracker reads from the month before through today.
  const wide = trackerWideSpan(DEC, NOW)
  assert.equal(wide.start, pkMidnight('2026-11-01'))
  assert.ok(wide.end >= DEC.end)
})

test('A: differences — better green, worse red, equal grey; zero and missing rates', () => {
  assert.deepEqual(perfDelta(12, 8, 'today'), { diff: 4, tone: 'up', text: '▲4 vs yesterday' })
  assert.deepEqual(perfDelta(3, 7, 'week'), { diff: -4, tone: 'down', text: '▼4 vs last week' })
  assert.deepEqual(perfDelta(5, 5, 'month'), { diff: 0, tone: 'same', text: 'same as last month' })
  assert.deepEqual(perfDelta(0, 0, 'today'), { diff: 0, tone: 'same', text: 'same as yesterday' }, 'zero vs zero is equal')
  assert.deepEqual(perfDelta(0, 2, 'today'), { diff: -2, tone: 'down', text: '▼2 vs yesterday' })
  assert.deepEqual(perfDelta(25, 20, 'today', true), { diff: 5, tone: 'up', text: '▲5 pts vs yesterday' }, 'conversion in percentage points')
  assert.equal(perfDelta(null, 20, 'today', true), null, 'no rate today — nothing to compare')
  assert.equal(perfDelta(30, null, 'week', true), null)
  // Cells: each row reads its own number.
  const cur = fig(12, 6, 3)
  const prev = fig(8, 6, 1)
  assert.equal(perfCellDelta(cur, prev, 'followUps', 'today')?.text, '▲4 vs yesterday')
  assert.equal(perfCellDelta(cur, prev, 'tutorsFollowed', 'today')?.tone, 'same')
  assert.equal(perfCellDelta(cur, prev, 'paid', 'today')?.text, '▲2 vs yesterday')
  assert.equal(perfCellDelta(cur, prev, 'conversion', 'today')?.text, '▲33 pts vs yesterday') // 50% vs 17%
  assert.equal(DELTA_CLASS.up, 'text-tm-green-deep')
  assert.equal(DELTA_CLASS.down, 'text-tm-red')
  assert.equal(DELTA_CLASS.same, 'text-gray-600')
  // The three colours are listed in the contrast check.
  const contrast = read('scripts/contrast-check.ts')
  for (const w of ['better than yesterday', 'worse than the period compared', 'same as the period compared']) assert.ok(contrast.includes(w))
})

test('A: trackerFigures carries Yesterday and the comparison figures from one rule', () => {
  const paid = [
    { at: iso(pkMidnight('2026-12-08') + 2 * H) }, // today
    { at: iso(pkMidnight('2026-12-07') + 3 * H) }, // yesterday
    { at: iso(pkMidnight('2026-11-03') + H) }, // 3 Nov — inside 1–8 Nov
    { at: iso(pkMidnight('2026-11-20') + H) }, // 20 Nov — outside the comparison
  ]
  const f = (tutorId: string, day: string, h = 1) => ({ staffId: 's1', tutorId, at: iso(pkMidnight(day) + h * H) })
  const followUps = [f('t1', '2026-12-08'), f('t2', '2026-12-08'), f('t1', '2026-12-07'), f('t3', '2026-11-30'), f('t4', '2026-11-05'), f('t5', '2026-11-05', 2)]
  const t = trackerFigures({ paid, followUps, month: DEC, nowMs: NOW, countedDays: 31, countedStarted: 8 })
  assert.deepEqual(t.periods.today, { followUps: 2, tutorsFollowed: 2, paid: 1, conversionPct: 50 })
  assert.deepEqual(t.periods.yesterday, { followUps: 1, tutorsFollowed: 1, paid: 1, conversionPct: 100 })
  assert.deepEqual(t.previous.today, t.periods.yesterday, 'Today is compared with the Yesterday column')
  // Last week = Mon 30 Nov – Tue 1 Dec: one follow-up (t3), nobody paid.
  assert.deepEqual(t.previous.week, { followUps: 1, tutorsFollowed: 1, paid: 0, conversionPct: 0 })
  // Last month, same days (1–8 Nov): t4 and t5 on 5 Nov, the 3 Nov payment.
  assert.deepEqual(t.previous.month, { followUps: 2, tutorsFollowed: 2, paid: 1, conversionPct: 50 })
  // Past month view: no Today / Yesterday / week, the month still compared.
  const past = trackerFigures({ paid, followUps, month: NOV, nowMs: NOW, countedDays: 30, countedStarted: 30 })
  assert.deepEqual(past.periods.yesterday, { followUps: 0, tutorsFollowed: 0, paid: 0, conversionPct: null })
  assert.equal(past.previous.today.conversionPct, null)
})

test('A: Yesterday cells open their lists; both screens draw the same figures; check:counts compares them', () => {
  for (const l of ['yesterday', 'followups_yesterday', 'followed_yesterday'] as const) {
    assert.ok((TRACKER_LISTS as readonly string[]).includes(l))
    assert.ok(TRACKER_LIST_LABEL[l].includes('yesterday'))
  }
  assert.equal(trackerListFor('paid', 'yesterday'), 'yesterday')
  assert.equal(trackerListFor('followups', 'yesterday'), 'followups_yesterday')
  assert.deepEqual(trackerListParts('followed_yesterday'), { what: 'followed', period: 'yesterday' })
  assert.deepEqual(trackerListParts('yesterday'), { what: 'paid', period: 'yesterday' })
  assert.ok(read('app/admin/my-day/page.tsx').includes('previous={perf.figures.previous}'))
  assert.ok(read('app/admin/team-activity/TrackerBlock.tsx').includes('previous={f.previous}'))
  const table = read('components/admin/PerformanceTable.tsx')
  assert.ok(table.includes('DELTA_CLASS[d.tone]') && table.includes('perfCellDelta'))
  const cc = read('scripts/check-counts.ts')
  assert.ok(cc.includes('c: card.figures.previous') && cc.includes('c: mine?.figures.previous'))
})

// ---------------------------------------------------------------- B ----

const staffRow = (id: string, full: string, extra: Partial<StaffRow> = {}): StaffRow => ({ id, full_name: full, role: 'admin', admin_role: 'backend_support', ...extra })

test('B: pickers list working staff only, with the Team page names', () => {
  const rows: StaffRow[] = [
    staffRow('a', 'Salman Haider'),
    staffRow('b', 'Zara Example', { admin_role: 'tuitions_staff' }),
    // Former staff: removed from the team (role back to parent, stamped).
    { id: 'c', full_name: 'Mahnoor Example', role: 'parent', admin_role: null, former_staff_at: '2026-11-16T03:11:14Z' },
    staffRow('d', 'Paused Example', { staff_paused_at: '2026-12-01T00:00:00Z' }),
    staffRow('e', 'Suspended Example', { is_suspended: true }),
    // PR-31: a stamped former account that holds a role again rejoined — the
    // latest role event wins (lib/staffStatusCore), so it is picked.
    staffRow('f', 'Rejoined Example', { former_staff_at: '2026-10-01T00:00:00Z' }),
  ]
  const picks = activeStaffOptions(rows)
  assert.deepEqual(
    picks.map((p) => p.name),
    ['Rejoined Example', 'Salman Haider', 'Zara Example'],
  )
  assert.equal(picks[1].name, staffDisplayName('Salman Haider'))
  assert.equal(staffDisplayName('  salman   haider '), formatName('  salman   haider '), 'one name rule — the Team page’s')
  for (const r of rows) assert.equal(isActiveStaffRow(r), r.id === 'a' || r.id === 'b' || r.id === 'f')
  assert.equal(isActiveStaffRow(null), false)
})

test('B: every staff picker reads the one working-staff list; the Team page the same name helper', () => {
  assert.ok(read('lib/myDay.ts').includes('loadActiveStaff()'), 'My day picker + Hand to…')
  assert.ok(read('lib/applicationTracking.ts').includes('loadActiveStaff(admin)'), 'Applications owners, member page Hand to…, City owners')
  assert.ok(read('app/admin/settings/city-owners/page.tsx').includes('loadStaffOptions'))
  assert.ok(read('app/admin/users/[id]/page.tsx').includes('loadStaffOptions(admin)'))
  assert.ok(read('app/admin/team-activity/credits/page.tsx').includes('loadActiveStaff(admin)'), 'credit Reassign')
  assert.ok(read('app/admin/team/page.tsx').includes('staffDisplayName('))
  // A former owner is shown as the current value only, never choosable.
  assert.match(read('app/admin/applications/ApplicationsClient.tsx'), /<option value=\{r\.ownerId\} disabled>/)
  assert.match(read('app/admin/settings/city-owners/CityOwnersClient.tsx'), /<option value=\{r\.staffId\} disabled>/)
  // Routes that hand or assign work refuse anyone but working staff.
  assert.ok(read('lib/memberClaims.ts').includes('isActiveStaff(staffId, admin)'), 'Hand to…')
  assert.ok(read('lib/cityOwners.ts').includes('isActiveStaff(args.staffId, admin)'), 'City owners')
  assert.ok(read('lib/conversionCredit.ts').includes('isActiveStaff(staffId, admin)'), 'credit Reassign')
  assert.ok(/if \(args\.staffId\) \{\n\s+const staff = await loadStaffOptions\(admin\)/.test(read('lib/applicationTracking.ts')), 'tuition owner')
})

test('B: former staff lose their open claims (released back to unassigned)', () => {
  const holders: StaffRow[] = [
    staffRow('working', 'Working Example'),
    { id: 'gone', full_name: 'Gone Example', role: 'parent', admin_role: null, former_staff_at: '2026-11-16T00:00:00Z' },
  ]
  const open = [
    { id: '1', staff_id: 'working', kind: 'on_it' },
    { id: '2', staff_id: 'gone', kind: 'on_it' },
    { id: '3', staff_id: 'gone', kind: 'session' },
    { id: '4', staff_id: 'unknown', kind: 'on_it' },
  ]
  assert.deepEqual(
    claimsToRelease(open, holders).map((c) => c.id),
    ['2', '3'],
  )
  const fs = read('lib/formerStaff.ts')
  assert.ok(fs.includes('releaseFormerStaffClaims(actor, userId)'), 'Remove from team releases the claims')
  assert.ok(read('lib/activeStaff.ts').includes("release_reason: 'former_staff'"))
  assert.ok(read('supabase/migrations/252_pr30_staff_claims_applications_rpc.sql').includes("'former_staff'"))
})

// ---------------------------------------------------------------- C ----

test('C: Joined windows are the lib/counts windows (Pakistan time); Last month and Custom', () => {
  for (const k of ['today', 'yesterday', 'last7', 'month'] as const) assert.deepEqual(joinedSpan({ key: k }, NOW), countSpan(k, NOW))
  assert.deepEqual(lastMonthSpan(NOW), NOV)
  assert.deepEqual(joinedSpan({ key: 'lastmonth' }, NOW), NOV)
  assert.deepEqual(lastMonthSpan(Date.parse('2027-01-15T10:00:00Z')), { start: pkMidnight('2026-12-01'), end: pkMidnight('2027-01-01') }, 'January → December')
  // 00:30 on 1 Dec PKT is still 30 Nov in UTC: it is already December here.
  assert.deepEqual(lastMonthSpan(pkMidnight('2026-12-01') + 30 * 60_000), NOV)
  // Custom: From–To inclusive, whole Pakistan days; given backwards they are swapped.
  assert.deepEqual(parseJoined({ joined: 'custom', jfrom: '2026-11-01', jto: '2026-11-08' }), { key: 'custom', from: '2026-11-01', to: '2026-11-08' })
  assert.deepEqual(parseJoined({ joined: 'custom', jfrom: '2026-11-08', jto: '2026-11-01' }), { key: 'custom', from: '2026-11-01', to: '2026-11-08' })
  assert.deepEqual(joinedSpan({ key: 'custom', from: '2026-11-01', to: '2026-11-08' }, NOW), { start: pkMidnight('2026-11-01'), end: pkMidnight('2026-11-09') })
  assert.equal(parseJoined({ joined: 'custom', jfrom: '2026-02-30', jto: '2026-03-01' }), null, 'not a real date')
  assert.equal(parseJoined({ joined: 'custom', jfrom: '2026-11-01' }), null, 'needs both dates')
  assert.equal(parseJoined({ joined: 'nonsense' }), null)
  assert.equal(parseDay('2026-12-08'), '2026-12-08')
  assert.equal(joinedLabel({ key: 'lastmonth' }), 'Last month')
  assert.equal(joinedLabel({ key: 'custom', from: '2026-11-01', to: '2026-11-08' }), '1 Nov – 8 Nov')
  // A sign-up at 23:30 PKT on 7 Dec is Yesterday, not Today.
  const late = iso(pkMidnight('2026-12-07') + 23.5 * H)
  assert.equal(inJoined(late, joinedSpan({ key: 'yesterday' }, NOW)), true)
  assert.equal(inJoined(late, joinedSpan({ key: 'today' }, NOW)), false)
  assert.equal(inJoined(null, joinedSpan({ key: 'today' }, NOW)), false)
  assert.equal(inJoined(null, null), true, 'no filter keeps everyone')
  // Chip counts: the five fixed windows, plus Custom only when chosen.
  assert.deepEqual(joinedChipSpans(null, NOW).map((w) => w.key), ['today', 'yesterday', 'last7', 'month', 'lastmonth'])
  assert.deepEqual(joinedChipSpans({ key: 'custom', from: '2026-11-01', to: '2026-11-02' }, NOW).map((w) => w.key).at(-1), 'custom')
})

test('C: Joined combines with the stage chips and the search; the sort; the address keeps it', () => {
  const lq = peopleListQuery('tutors', { joined: 'lastmonth', stage: 'missing', q: 'ali', sort: 'newest' }, { showAll: false, showDeleted: false, nowMs: NOW })
  assert.equal(lq.since, iso(NOV.start))
  assert.equal(lq.until, iso(NOV.end))
  assert.equal(lq.sel.stage, 'missing', 'Last month + Documents missing')
  assert.deepEqual(lq.rowQuery[0], { param: 'stages', value: 'missing' })
  assert.equal(lq.q, 'ali')
  assert.equal(lq.order, 'joined_desc')
  assert.deepEqual(lq.joined, { key: 'lastmonth' })
  assert.equal(peopleListQuery('tutors', { sort: 'oldest', stage: 'waiting' }, { showAll: false, showDeleted: false, nowMs: NOW }).order, 'joined_asc')
  assert.equal(peopleListQuery('tutors', { stage: 'waiting' }, { showAll: false, showDeleted: false, nowMs: NOW }).order, 'sort_asc', 'no sort: the stage keeps its order')
  assert.equal(listOrderFor(null), null)
  // The Overview's ?signed day wins over Joined.
  const s = peopleListQuery('tutors', { signed: 'today', joined: 'lastmonth' }, { showAll: false, showDeleted: false, nowMs: NOW })
  assert.equal(s.joined, null)
  assert.notEqual(s.since, iso(NOV.start))
  // Parents too.
  const p = peopleListQuery('parents', { joined: 'today' }, { showAll: false, showDeleted: false, nowMs: NOW })
  assert.equal(p.since, iso(countSpan('today', NOW).start))
  // Export CSV carries every filter on screen.
  for (const k of ['joined', 'jfrom', 'jto', 'sort'] as const) assert.ok((PEOPLE_LIST_KEYS as readonly string[]).includes(k))
  const href = peopleExportHref('tutors', { joined: 'custom', jfrom: '2026-11-01', jto: '2026-11-08', sort: 'oldest', stage: 'missing' })
  for (const part of ['joined=custom', 'jfrom=2026-11-01', 'jto=2026-11-08', 'sort=oldest', 'stage=missing']) assert.ok(href.includes(part), part)
  // Chips and the search keep the filter (the grid's keep), and the Joined chips keep the stage.
  const tabs = read('app/admin/users/PeopleTabs.tsx')
  assert.ok(tabs.includes('...joinedParams(lq.joined, lq.sort)'))
  assert.ok(tabs.includes('stage: String(sel.stage ?? stageSel)'))
  assert.ok(tabs.includes('listWindowCounts(lq.list, { fixed: lq.fixed, q, rows: lq.rowQuery }'), 'counts over the same scope, search and chips')
})

test('C: Newest / Oldest first by sign-up; ties keep order; unknown dates last', () => {
  const rows = [
    { id: 'a', at: '2026-12-01T00:00:00Z' },
    { id: 'b', at: '2026-12-05T00:00:00Z' },
    { id: 'c', at: null },
    { id: 'd', at: '2026-12-05T00:00:00Z' },
    { id: 'e', at: '2026-11-20T00:00:00Z' },
  ]
  assert.deepEqual(sortByJoined(rows, 'newest', (r) => r.at).map((r) => r.id), ['b', 'd', 'a', 'e', 'c'])
  assert.deepEqual(sortByJoined(rows, 'oldest', (r) => r.at).map((r) => r.id), ['e', 'a', 'b', 'd', 'c'])
  assert.deepEqual(sortByJoined(rows, null, (r) => r.at).map((r) => r.id), ['a', 'b', 'c', 'd', 'e'])
  assert.equal(parseSort({ sort: 'newest' }), 'newest')
  assert.equal(parseSort({ sort: 'sideways' }), null)
})

test('C: Start follow-ups follows the filters on screen (People and My day)', () => {
  const f = parseFollowFilter({ joined: 'custom', jfrom: '2026-11-01', jto: '2026-11-08', sort: 'oldest', q: 'ali' })
  assert.deepEqual(followFilterBody(f), { joined: 'custom', jfrom: '2026-11-01', jto: '2026-11-08', sort: 'oldest', q: 'ali' })
  assert.deepEqual(parseFollowFilter(followFilterBody(f)), f, 'round trip through the API')
  assert.equal(withJoined('/admin/users/follow-up-mode?stage=missing', { key: 'lastmonth' }, 'newest'), '/admin/users/follow-up-mode?stage=missing&joined=lastmonth&sort=newest')
  assert.equal(withJoined('/admin/my-day', null, null), '/admin/my-day')
  // The People search rule (words in the stored text, 4+ digits in the stored digits).
  assert.equal(matchesListSearch('ali', { search: 'ali raza lahore', digits: '' }), true)
  assert.equal(matchesListSearch('5872', { search: 'someone', digits: '03215872222' }), true)
  assert.equal(matchesListSearch('58', { search: 'someone', digits: '03215872222' }), false)
  assert.equal(matchesListSearch('', { search: null }), true)
  const tabs = read('app/admin/users/PeopleTabs.tsx')
  assert.ok(tabs.includes('href={startHref}') && tabs.includes('const startHref = withJoined('))
  const mode = read('lib/followUpMode.ts')
  assert.ok(mode.includes('inJoined(f.createdAt, span)') && mode.includes('matchesListSearch(filter.q') && mode.includes('sortByJoined(modeOrder('))
  assert.ok(read('app/api/admin/people/follow-up-mode/route.ts').includes('nextCard(gate.actor, b.stage, b.skip, b.first ?? null, filter)'))
  assert.ok(read('app/admin/users/follow-up-mode/page.tsx').includes('filter={followFilterBody(filter)}'))
  const myDay = read('app/admin/my-day/page.tsx')
  assert.ok(myDay.includes('<JoinedFilter') && myDay.includes('withJoined(`/admin/users/follow-up-mode?stage=${d.stage}`, filter.joined, filter.sort)'))
  assert.ok(read('lib/myDay.ts').includes('loadDueNow(staffActor, filter, nowMs)'))
  // The list function's new orders and the window counts (migration 253), service role only.
  const m = read('supabase/migrations/253_pr30_people_joined.sql')
  assert.ok(m.includes("'joined_desc'") && m.includes("'joined_asc'") && m.includes('admin_list_window_counts'))
  assert.ok(m.includes('from public, anon, authenticated') && !/\bbegin;|\bcommit;/i.test(m))
})

// ---------------------------------------------------------------- D ----

test('D: Applications reads the board and the forward inputs in one call each, the rest beside them', () => {
  const page = read('app/admin/applications/page.tsx')
  assert.ok(page.includes('loadApplicationsPage(now)'))
  assert.ok(!page.includes('loadAvatarFacts('), 'pictures come with the board')
  const lib = read('lib/applicationsPage.ts')
  assert.ok(/Promise\.all\(\[\s*loadApplicationBoard\(\),\s*loadForwardBoard\(\),/.test(lib))
  const t = read('lib/applicationTracking.ts')
  assert.ok(t.includes("admin.rpc('admin_applications_board')"))
  // One row builder for both paths, and the fallback reads step by step.
  assert.equal((t.match(/buildBoardRows\(\{/g) ?? []).length, 2)
  assert.ok(t.includes('return loadApplicationBoardSteps('))
  assert.ok(t.includes('loadSocialEligibleAmong(admin'), 'the verified mark for the board’s own tutors only')
  const f = read('lib/applicantForwards.ts')
  assert.ok(f.includes("admin.rpc('admin_forward_inputs')"))
  const m = read('supabase/migrations/252_pr30_staff_claims_applications_rpc.sql')
  for (const fn of ['admin_applications_board()', 'admin_forward_inputs()']) {
    assert.ok(m.includes(`revoke all on function public.${fn} from public, anon, authenticated;`))
    assert.ok(m.includes(`grant execute on function public.${fn} to service_role;`))
  }
  assert.ok(!/\bbegin;|\bcommit;/i.test(m))
  // The output comparison against production lives in scripts/time-applications.ts.
  assert.ok(read('scripts/time-applications.ts').includes("assert.deepEqual(b.board.rows, a.board.rows, 'board rows (same rows, same order)')"))
})

test('D: rows already read give the same consent answer (missing = Not recorded)', () => {
  const m = consentFromRows(['j1', 'j2'], [{ job_id: 'j1', status: 'given', method: 'call', recorded_by_name: 'X', recorded_at: '2026-12-01T00:00:00Z', note: null }, { job_id: 'other', status: 'given' }])
  assert.equal(m.size, 2)
  assert.equal(m.get('j2')?.status, 'not_recorded')
  assert.equal(m.has('other'), false)
})
