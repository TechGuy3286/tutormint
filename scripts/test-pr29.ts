// scripts/test-pr29.ts — PR-29 (owner, 8 Dec 2026). Invented data only.
//   A  speed fixes keep the answers: pageAllIn reads chunks 4 at a time with
//      the same rows in the same order; migration 251 is additive; the rank
//      cache safety net matches the 2-minute schedule.
//   B  My day: who may see whose day, the lists (sign-ups, paid today, due
//      now), the actions marking done, the performance numbers (real
//      follow-ups only, conversion = paid ÷ tutors followed up in the same
//      period), the shared table on Team activity, access per role, no rupees.
//   C  check:erased: a storage listing error is retried up to 3 times with
//      backoff; a real leftover still fails the check.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { pageAllIn, DEFAULT_IN_CONCURRENCY } from '../lib/pageAll'
import { withStorageRetry, STORAGE_LIST_RETRIES } from '../lib/storageRetryCore'
import { eraseLeftovers, type EraseLeftoverFacts } from '../lib/accountEraseCore'
import {
  contactFromCallLog,
  contactFromFollowUp,
  isRealFollowUp,
  PERF_PERIODS,
  perfSpan,
  periodFigures,
  todaySpan,
  trackerFigures,
  trackerListFor,
  trackerListParts,
  TRACKER_LISTS,
  TRACKER_LIST_LABEL,
  parseTrackerList,
  type TrackerFollowUp,
} from '../lib/conversionCreditCore'
import {
  mayOpenStaffList,
  mayPickStaff,
  myDayHref,
  myDayStaffId,
  orderPaidToday,
  orderSignups,
  paidTodayDone,
  perfCell,
  perfListHref,
  PERF_ROWS,
  startFollowUpHref,
} from '../lib/myDayCore'
import { firstInQueue } from '../lib/followUpModeCore'
import { welcomeDue } from '../lib/paidWelcomeCore'
import { roleSatisfies, roleMayWrite, SCREEN_ACCESS, type AdminRole } from '../lib/adminAccessCore'
import { NAV_GROUPS } from '../lib/adminNav'

const ROOT = join(__dirname, '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')

const H = 3_600_000
const D = 24 * H
// Wednesday 9 Dec 2026, 15:00 PKT (10:00 UTC).
const NOW = Date.parse('2026-12-09T10:00:00.000Z')
const MONTH = { start: Date.parse('2026-11-30T19:00:00.000Z'), end: Date.parse('2026-12-31T19:00:00.000Z') }
const iso = (ms: number) => new Date(ms).toISOString()

// ===================================================================== A ===

test('A: pageAllIn reads 4 chunks at once by default — same rows, same order', async () => {
  assert.equal(DEFAULT_IN_CONCURRENCY, 4)
  const ids = Array.from({ length: 950 }, (_, i) => `id-${i}`)
  let live = 0
  let peak = 0
  const fetchChunk = (part: string[], from: number, to: number) =>
    new Promise<{ data: { id: string }[]; error: null }>((resolve) => {
      live++
      peak = Math.max(peak, live)
      setTimeout(() => {
        live--
        resolve({ data: part.slice(from, to + 1).map((id) => ({ id })), error: null })
      }, Math.floor(Math.random() * 10))
    })
  const out = await pageAllIn(ids, fetchChunk)
  assert.deepEqual(out.map((r) => r.id), ids)
  assert.equal(peak, 4)
  const one = await pageAllIn(ids, fetchChunk, 100, 1)
  assert.deepEqual(one, out)
})

test('A: migration 251 is additive and keeps the live listing gate', () => {
  const sql = read('supabase/migrations/251_pr29_speed.sql')
  assert.ok(!/\bbegin;|\bcommit;/i.test(sql), 'no transaction statements')
  assert.ok(/create index if not exists admin_audit_log_action_actor_idx/.test(sql))
  assert.ok(/create index if not exists admin_audit_log_action_target_idx/.test(sql))
  assert.ok(sql.includes("cron.schedule('tm-rank-cache-refresh', '*/2 * * * *', 'select public.refresh_tutor_rank_cache(null)')"))
  assert.ok(!/\b(drop table|delete from|truncate)\b/i.test(sql), 'nothing removed')
  // The Vercel safety net waits longer than one 2-minute interval.
  assert.ok(read('lib/rankCache.ts').includes('refreshRankCacheIfStale(maxAgeMs = 4 * 60_000)'))
})

// ===================================================================== B ===

test('B: who may see whose My day — Owner and the all-rows grant pick; everyone else gets their own', () => {
  const grant = new Set(['mohsin', 'salman'])
  assert.equal(mayPickStaff({ id: 'o', adminRole: 'owner' }, grant), true)
  assert.equal(mayPickStaff({ id: 'salman', adminRole: 'backend_support' }, grant), true)
  assert.equal(mayPickStaff({ id: 'mohsin', adminRole: 'backend_support' }, grant), true)
  for (const r of ['partner', 'admin', 'operations', 'tuitions_staff', 'supervisor', 'backend_support'] as const) {
    assert.equal(mayPickStaff({ id: 'someone', adminRole: r }, grant), false, r)
  }
  const staff = new Set(['me', 'other'])
  assert.equal(myDayStaffId({ id: 'me' }, 'other', false, staff), 'me', 'no picker → own day whatever the URL says')
  assert.equal(myDayStaffId({ id: 'me' }, 'other', true, staff), 'other')
  assert.equal(myDayStaffId({ id: 'me' }, 'not-staff', true, staff), 'me', 'only staff ids')
  assert.equal(myDayStaffId({ id: 'me' }, null, true, staff), 'me')
  assert.equal(myDayHref(null), '/admin/my-day')
  assert.equal(myDayHref('abc'), '/admin/my-day?staff=abc')
})

test('B: every staff role opens My day; the nav lists it; lists behind numbers follow the same rule', () => {
  for (const r of ['partner', 'admin', 'operations', 'tuitions_staff', 'supervisor', 'backend_support', 'owner'] as AdminRole[]) {
    assert.equal(roleSatisfies(r, SCREEN_ACCESS.myDay), true, r)
  }
  assert.ok(NAV_GROUPS.some((g) => g.items.some((i) => i.href === '/admin/my-day' && i.screen === 'myDay')))
  assert.equal(mayOpenStaffList({ viewerId: 'a', staffId: 'a', mayPick: false, trackerEveryone: false }), true, 'own')
  assert.equal(mayOpenStaffList({ viewerId: 'a', staffId: 'b', mayPick: false, trackerEveryone: false }), false, "another's")
  assert.equal(mayOpenStaffList({ viewerId: 'a', staffId: 'b', mayPick: true, trackerEveryone: false }), true, 'picker')
  assert.equal(mayOpenStaffList({ viewerId: 'a', staffId: 'b', mayPick: false, trackerEveryone: true }), true, 'Team activity everyone-scope')
  const page = read('app/admin/my-day/page.tsx')
  assert.ok(page.includes('requireAdminRole(...SCREEN_ACCESS.myDay)'))
  const credits = read('app/admin/team-activity/credits/page.tsx')
  assert.ok(credits.includes('mayOpenStaffList(') && credits.includes('SCREEN_ACCESS.myDay'))
  // The picker and the staff id are decided on the server.
  assert.ok(read('lib/myDay.ts').includes('myDayStaffId(viewer, requested, mayPick'))
})

test('B: no rupees, phones or emails on My day', () => {
  for (const f of ['app/admin/my-day/page.tsx', 'lib/myDay.ts', 'lib/myDayCore.ts', 'components/admin/PerformanceTable.tsx']) {
    const s = read(f)
      .split('\n')
      .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
      .join('\n')
    assert.ok(!/\bpkr\(|Rs\s?\d|rupee|amount_pkr|phone_number|\bemail\b.*select/i.test(s), f)
  }
})

test('B: new sign-ups today — newest first; "Start follow-up" opens follow-up mode on that tutor when due', () => {
  const rows = orderSignups([
    { id: 'a', name: 'Zara', signedUpAt: iso(NOW - 3 * H) },
    { id: 'b', name: 'Ali', signedUpAt: iso(NOW - 1 * H) },
    { id: 'c', name: 'Bilal', signedUpAt: iso(NOW - 1 * H) },
  ])
  assert.deepEqual(rows.map((r) => r.id), ['b', 'c', 'a'])
  assert.equal(startFollowUpHref({ id: 'x', dueStage: 'missing' }), '/admin/users/follow-up-mode?stage=missing&first=x')
  assert.equal(startFollowUpHref({ id: 'x', dueStage: null }), '/admin/users/x?from=my-day')
  // Follow-up mode puts that tutor first only when they are in the queue.
  assert.deepEqual(firstInQueue(['p', 'q', 'x'], 'x'), ['x', 'p', 'q'])
  assert.deepEqual(firstInQueue(['p', 'q'], 'x'), ['p', 'q'], 'never adds a tutor who is not due')
  assert.deepEqual(firstInQueue(['p', 'q'], null), ['p', 'q'])
})

test("B: today's paid tutors — Send welcome / Send status image mark done; the welcome clears 'Paid, not welcomed'", () => {
  const paidAt = iso(NOW - 2 * H)
  const none = { welcome: null, statusSentAt: null, paidAt }
  const welcomed = { welcome: { id: 'w', at: iso(NOW - H), by: 'Aqsa' }, statusSentAt: null, paidAt }
  const both = { welcome: { id: 'w', at: iso(NOW - H), by: 'Aqsa' }, statusSentAt: iso(NOW - H), paidAt }
  assert.deepEqual(paidTodayDone(none), { welcome: false, status: false })
  assert.deepEqual(paidTodayDone(welcomed), { welcome: true, status: false })
  assert.deepEqual(paidTodayDone(both), { welcome: true, status: true })
  // Not done first.
  assert.deepEqual(orderPaidToday([both, welcomed, none]).map((r) => paidTodayDone(r)), [
    { welcome: false, status: false },
    { welcome: true, status: false },
    { welcome: true, status: true },
  ])
  // The same welcome fact clears the Overview row (lib/paidWelcomeCore, unchanged).
  assert.equal(welcomeDue(paidAt, null, NOW), true)
  assert.equal(welcomeDue(paidAt, welcomed.welcome, NOW), false)
  // The page uses the existing flows (record + Undo) — no new send path.
  const page = read('app/admin/my-day/page.tsx')
  assert.ok(page.includes('<PaidWelcomeActions') && page.includes('<SendStatusImageButton'))
  assert.ok(read('lib/myDay.ts').includes(".eq('source', STATUS_FOLLOW_UP_SOURCE).is('undone_at', null)"), 'an undone status image is not done')
})

test('B: follow-ups due now come from follow-up mode itself', () => {
  const s = read('lib/myDay.ts')
  assert.ok(s.includes('modeQueue(staff, stage, nowMs)')) // PR-30: + nowMs (the Joined filter is applied after)
  assert.ok(s.includes("rowsFor('tutor_signups', todaySpan(nowMs))"), 'sign-ups = the shared New tutors count')
  assert.ok(s.includes("rowsFor('paid_fee', todaySpan(nowMs))"), 'paid = the shared Paid count')
})

// Invented follow-ups of one staff member.
const fu = (tutorId: string, at: number): TrackerFollowUp => ({ staffId: 's1', tutorId, at: iso(at) })

test('B: the real-follow-up rule is the credit rule', () => {
  const base = { staff_id: 's1', created_at: iso(NOW), template_key: null, source: null, undone_at: null }
  assert.equal(isRealFollowUp(contactFromFollowUp({ ...base, channel: 'whatsapp' })), true, 'message sent')
  assert.equal(isRealFollowUp(contactFromFollowUp({ ...base, channel: 'whatsapp', template_key: 'fu_missing_voice' })), true, 'voice note')
  assert.equal(isRealFollowUp(contactFromCallLog({ staff_id: 's1', created_at: iso(NOW), outcome: 'reached' })), true, 'call reached')
  assert.equal(isRealFollowUp(contactFromCallLog({ staff_id: 's1', created_at: iso(NOW), outcome: 'no_answer' })), false, 'no answer')
  assert.equal(isRealFollowUp(contactFromCallLog({ staff_id: 's1', created_at: iso(NOW), outcome: 'wrong_number' })), false, 'wrong number')
  assert.equal(isRealFollowUp(contactFromFollowUp({ ...base, channel: 'claim' })), false, "I'm on it alone")
  assert.equal(isRealFollowUp(contactFromFollowUp({ ...base, channel: 'whatsapp', source: 'welcome' })), false, 'welcome')
  assert.equal(isRealFollowUp(contactFromFollowUp({ ...base, channel: 'whatsapp', undone_at: iso(NOW) })), false, 'undone')
})

test('B: performance — Today / This week / This month, unique tutors, conversion in the same period', () => {
  const today = todaySpan(NOW).start
  const follows = [
    fu('t1', today + H), // today
    fu('t1', today + 2 * H), // same tutor, same day → one follow-up
    fu('t2', today + 3 * H), // today
    fu('t3', today - D), // Tuesday (this week)
    fu('t4', today - 9 * D), // Monday 30 Nov — in last month's part of the week… and not this month
    fu('t5', today - 7 * D), // 2 Dec — this month, last week
  ]
  const paid = [{ at: iso(today + 4 * H) }, { at: iso(today - D) }, { at: iso(today - 5 * D) }]
  const spanToday = perfSpan('today', MONTH, NOW)!
  const spanWeek = perfSpan('week', MONTH, NOW)!
  assert.equal(spanWeek.start, Date.parse('2026-12-06T19:00:00.000Z'), 'week starts Monday 00:00 PKT')
  const t = periodFigures({ paid, followUps: follows, span: spanToday })
  assert.deepEqual(t, { followUps: 2, tutorsFollowed: 2, paid: 1, conversionPct: 50 })
  const w = periodFigures({ paid, followUps: follows, span: spanWeek })
  assert.deepEqual(w, { followUps: 3, tutorsFollowed: 3, paid: 2, conversionPct: 67 })
  const m = periodFigures({ paid, followUps: follows, span: MONTH })
  assert.deepEqual(m, { followUps: 4, tutorsFollowed: 4, paid: 3, conversionPct: 75 })
  assert.deepEqual(periodFigures({ paid, followUps: [], span: MONTH }).conversionPct, null, 'nobody followed up → —')
  // Another month: no Today / This week.
  assert.equal(perfSpan('today', { start: MONTH.start - 31 * D, end: MONTH.start }, NOW), null)
  // trackerFigures carries the same periods; the month column equals its own month figures.
  const fig = trackerFigures({ paid, followUps: follows, month: MONTH, nowMs: NOW, countedDays: 27, countedStarted: 8 })
  assert.deepEqual(fig.periods.today, t)
  assert.deepEqual(fig.periods.week, w)
  assert.equal(fig.periods.month.followUps, fig.followUps)
  assert.equal(fig.periods.month.tutorsFollowed, fig.tutorsFollowed)
  assert.equal(fig.periods.month.paid, fig.month)
  assert.equal(fig.periods.month.conversionPct, fig.conversionPct)
  assert.equal(fig.periods.today.paid, fig.today)
  assert.equal(fig.periods.week.paid, fig.week)
})

test('B: the table cells and the lists behind every number', () => {
  const f = { followUps: 4, tutorsFollowed: 4, paid: 3, conversionPct: 75 }
  assert.deepEqual(perfCell(f, 'conversion'), { n: 75, text: '75%' })
  assert.deepEqual(perfCell({ ...f, conversionPct: null }, 'conversion'), { n: null, text: '—' })
  assert.deepEqual(perfCell(f, 'paid'), { n: 3, text: '3' })
  for (const row of PERF_ROWS) {
    if (!row.list) continue
    for (const p of PERF_PERIODS) {
      const l = trackerListFor(row.list, p)
      assert.ok((TRACKER_LISTS as readonly string[]).includes(l), l)
      assert.equal(parseTrackerList(l), l)
      assert.deepEqual(trackerListParts(l), { what: row.list, period: p })
      assert.ok(TRACKER_LIST_LABEL[l])
    }
  }
  assert.equal(perfListHref('s1', 'followups_today', '2026-12'), '/admin/team-activity/credits?staff=s1&list=followups_today&month=2026-12&from=my-day')
})

test('B: My day and Team activity draw the SAME table from the same figures (check:counts compares them)', () => {
  assert.ok(read('app/admin/my-day/page.tsx').includes('<PerformanceTable periods={perf.figures.periods}'))
  assert.ok(read('app/admin/team-activity/TrackerBlock.tsx').includes('<PerformanceTable periods={f.periods}'))
  const credit = read('lib/conversionCredit.ts')
  assert.ok(credit.includes('trackerCardFor(ctx, id, names.get(id) as string)'), 'Team activity cards')
  assert.ok(credit.includes('trackerCardFor(ctx, staffId, name)'), 'My day card')
  const check = read('scripts/check-counts.ts')
  assert.ok(check.includes('loadStaffPerformance(') && check.includes('My day vs Team activity'))
  // The realistic target stays the Owner's.
  assert.ok(read('app/admin/my-day/page.tsx').includes('isOwner && perf.realistic != null'))
})

test('B: actions on My day keep their own access lists', () => {
  // Tuitions staff may open My day and use welcome / status image / follow-ups;
  // the Partner may write on those lists (they name the Partner).
  for (const key of ['paidWelcome', 'unpaidSignups'] as const) {
    assert.equal(roleSatisfies('tuitions_staff', SCREEN_ACCESS[key]), true, key)
    assert.equal(roleMayWrite('partner', SCREEN_ACCESS[key]), true, key)
  }
  // PR-35: the status image — Owner, Project Manager and Backend Support only.
  assert.equal(roleSatisfies('tuitions_staff', SCREEN_ACCESS.statusImage), false)
  assert.equal(roleMayWrite('partner', SCREEN_ACCESS.statusImage), true)
  const page = read('app/admin/my-day/page.tsx')
  assert.ok(page.includes('roleMayWrite(role, SCREEN_ACCESS.unpaidSignups)'))
  assert.ok(page.includes('roleSatisfies(role, SCREEN_ACCESS.paidWelcome)'))
  assert.ok(page.includes('roleSatisfies(role, SCREEN_ACCESS.statusImage)'))
})

// ===================================================================== C ===

type Res = { data: string[] | null; error: { message: string } | null }

test('C: a storage listing error is retried (backoff 0.5 s, 1 s, 2 s) and then succeeds', async () => {
  const waits: number[] = []
  let calls = 0
  const res = await withStorageRetry<string[]>(
    () => {
      calls++
      return Promise.resolve<Res>(calls < 3 ? { data: null, error: { message: 'upstream 503' } } : { data: [], error: null })
    },
    { sleep: async (ms) => void waits.push(ms) },
  )
  assert.equal(calls, 3)
  assert.deepEqual(waits, [500, 1000])
  assert.equal(res.error, null)
})

test('C: a thrown network error is retried too', async () => {
  let calls = 0
  const res = await withStorageRetry<string[]>(
    () => {
      calls++
      if (calls === 1) return Promise.reject(new Error('fetch failed'))
      return Promise.resolve<Res>({ data: ['a'], error: null })
    },
    { sleep: async () => {} },
  )
  assert.equal(calls, 2)
  assert.deepEqual(res.data, ['a'])
})

test('C: an error that lasts is passed on after 3 retries (the check still fails)', async () => {
  assert.equal(STORAGE_LIST_RETRIES, 3)
  let calls = 0
  const waits: number[] = []
  const res = await withStorageRetry<string[]>(
    () => {
      calls++
      return Promise.resolve<Res>({ data: null, error: { message: 'down' } })
    },
    { sleep: async (ms) => void waits.push(ms) },
  )
  assert.equal(calls, 4, 'first try + 3 retries')
  assert.deepEqual(waits, [500, 1000, 2000])
  assert.ok(res.error)
  let thrownCalls = 0
  await assert.rejects(
    withStorageRetry<string[]>(
      () => {
        thrownCalls++
        return Promise.reject(new Error('fetch failed'))
      },
      { sleep: async () => {} },
    ),
    /fetch failed/,
  )
  assert.equal(thrownCalls, 4)
})

test('C: a real leftover is never retried away — a found file still fails the check', async () => {
  let calls = 0
  const res = await withStorageRetry<string[]>(() => {
    calls++
    return Promise.resolve<Res>({ data: ['member/cnic-front.jpg'], error: null })
  })
  assert.equal(calls, 1, 'a successful list is returned at once')
  assert.equal(res.data?.length, 1)
  const facts = {
    profile: null,
    tutor: null,
    documents: 0,
    addressSuggestions: 0,
    areas: 0,
    photoRotations: 0,
    otps: 0,
    messagesNotDeleted: 0,
    receiptPaths: 0,
    jobContacts: 0,
    storageFiles: res.data?.length ?? 0,
    authEmailLeft: false,
    authPhoneLeft: false,
  } as EraseLeftoverFacts
  assert.ok(eraseLeftovers(facts).length > 0, 'stored files are a leftover')
  assert.deepEqual(eraseLeftovers({ ...facts, storageFiles: 0 }), [])
  // Every storage list in the erase check goes through the retry.
  const s = read('lib/eraseCheck.ts')
  assert.equal((s.match(/withStorageRetry\(\(\) => admin\.storage/g) ?? []).length, 3)
})
