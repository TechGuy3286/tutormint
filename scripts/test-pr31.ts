// npm run test:pr31 — PR-31 (owner, 13 Dec 2026): the Owner-only tuition
// pause setting + per-tuition Extend, one source of truth for staff status,
// Team activity grouping, and the Applications page's single-call reads.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  DEFAULT_PAUSE_AFTER_DAYS,
  EXTEND_STEP_DAYS,
  extensionDays,
  isPauseDue,
  liveDaysLabel,
  parsePauseAfterDays,
  pauseCountdownLabel,
  pauseDueAtMs,
} from '../lib/tuitionStatus'
import { previewPauseChange } from '../lib/tuitionPauseSettingCore'
import { planPauseBatch } from '../lib/tuitionPauseCore'
import { OWNER_ONLY_SCREENS, SCREEN_ACCESS, screenOpenFor, type AdminRole } from '../lib/adminAccessCore'
import { groupByStatus, holdsStaffRole, nameWithStatus, staffHistoryLine, staffStatusOf } from '../lib/staffStatusCore'
import { isActiveStaffRow, activeStaffOptions } from '../lib/activeStaffCore'
import { isActiveParticipantRow } from '../lib/staffSignupsCore'
import { totalRow, pausedRow, formerRow, type PostingRow } from '../lib/tuitionPostingCore'
import { buildDailyReport } from '../lib/dailyReportCore'
import { sourceProblems } from './check-staff-status'

const root = join(__dirname, '..')
const read = (p: string) => readFileSync(join(root, p), 'utf8')
const DAY = 86_400_000

// ------------------------------------------------------------------ Part A

test('A: the setting defaults to 20 (today’s rule) and only accepts 3–90 whole days', () => {
  assert.equal(DEFAULT_PAUSE_AFTER_DAYS, 20)
  assert.equal(parsePauseAfterDays('14'), 14)
  assert.equal(parsePauseAfterDays(3), 3)
  assert.equal(parsePauseAfterDays(90), 90)
  for (const bad of ['2', '91', '7.5', 'abc', '', null, undefined, -1]) assert.equal(parsePauseAfterDays(bad), 20, String(bad))
  assert.equal(liveDaysLabel(14), '14 days')
  assert.equal(liveDaysLabel(1), '1 day')
})

test('A: the pause date is posted/reopened + the setting; Extend adds 7 days on that clock only', () => {
  const base = '2027-02-01T10:00:00Z'
  assert.equal(pauseDueAtMs(base, 14), Date.parse(base) + 14 * DAY)
  assert.equal(pauseDueAtMs(base, 30), Date.parse(base) + 30 * DAY)
  const ext = { days: EXTEND_STEP_DAYS, base }
  assert.equal(extensionDays(base, ext), 7)
  assert.equal(pauseDueAtMs(base, 14, ext), Date.parse(base) + 21 * DAY)
  // Reopening moves the clock base: the extension no longer applies.
  const reopened = '2027-02-20T08:00:00Z'
  assert.equal(extensionDays(reopened, ext), 0)
  assert.equal(pauseDueAtMs(reopened, 14, ext), Date.parse(reopened) + 14 * DAY)
  assert.equal(isPauseDue(base, 14, Date.parse(base) + 15 * DAY), true)
  assert.equal(isPauseDue(base, 14, Date.parse(base) + 15 * DAY, ext), false, 'extended')
  assert.equal(pauseCountdownLabel(base, 14, Date.parse(base) + 4 * DAY, ext), 'pauses in 17 days')
})

test('A: the nightly batch pauses at the setting, honouring Extend', () => {
  const now = Date.parse('2027-03-09T03:00:00Z')
  const at = (d: number) => new Date(now - d * DAY).toISOString()
  const open = [
    { id: 'd10', clockBase: at(10) },
    { id: 'd15', clockBase: at(15) },
    { id: 'd15x', clockBase: at(15), ext: { days: 7, base: at(15) } },
    { id: 'd25', clockBase: at(25) },
  ]
  assert.deepEqual(planPauseBatch(open, 14, now, 150, now - 100 * DAY).regular.map((j) => j.id), ['d15', 'd25'])
  assert.deepEqual(planPauseBatch(open, 20, now, 150, now - 100 * DAY).regular.map((j) => j.id), ['d25'])
})

test('A: the preview says how many pause when lowering, and that nothing reopens when raising', () => {
  const now = Date.parse('2027-03-09T03:00:00Z')
  const open = [10, 15, 16, 19].map((d) => ({ clockBase: new Date(now - d * DAY).toISOString() }))
  const lower = previewPauseChange(20, 14, open, now)
  assert.equal(lower.direction, 'lower')
  assert.equal(lower.wouldPause, 3)
  assert.equal(lower.message, '3 open tuitions will pause on the next check.')
  assert.equal(previewPauseChange(20, 18, open, now).message, '1 open tuition will pause on the next check.')
  const raise = previewPauseChange(20, 30, open, now)
  assert.equal(raise.direction, 'raise')
  assert.match(raise.message, /^No open tuition reopens automatically/)
})

test('A: Owner only — nav, page, route and database', () => {
  assert.ok(OWNER_ONLY_SCREENS.has('tuitionSettings'))
  const roles: AdminRole[] = ['partner', 'admin', 'supervisor', 'operations', 'tuitions_staff', 'backend_support']
  assert.equal(screenOpenFor('owner', 'tuitionSettings', SCREEN_ACCESS.tuitionSettings), true)
  for (const r of roles) assert.equal(screenOpenFor(r, 'tuitionSettings', SCREEN_ACCESS.tuitionSettings), false, r)
  // The Partner still opens the screens they always could.
  assert.equal(screenOpenFor('partner', 'notificationSettings', SCREEN_ACCESS.notificationSettings), true)
  assert.match(read('lib/adminNav.ts'), /href: '\/admin\/settings\/tuitions'.*screen: 'tuitionSettings'/)
  assert.match(read('app/admin/layout.tsx'), /screenOpenFor\(actor\.adminRole, i\.screen/)
  assert.match(read('app/admin/settings/tuitions/page.tsx'), /await requireOwnerOnly\(\)/)
  for (const r of ['app/api/admin/settings/tuition-pause/route.ts', 'app/api/admin/jobs/extend-pause/route.ts']) {
    assert.match(read(r), /refuseUnlessOwner\(/, r)
  }
  assert.match(read('lib/ownerGuard.ts'), /if \(actor\.adminRole === 'owner'\) return null[\s\S]*status: 403/)
  const sql = read('supabase/migrations/254_pr31_tuition_pause_setting.sql')
  assert.match(sql, /values \('tuitions\.pause_after_days', '20'\)/)
  for (const op of ['insert', 'update', 'delete']) assert.match(sql, new RegExp(`as restrictive for ${op} to authenticated, anon`), op)
  assert.match(sql, /is_admin_with\(array\['owner'\]\)/)
  assert.doesNotMatch(sql, /^\s*(begin|commit);/im)
})

test('A: every change and every Extend is audited; nothing reads its own copy of the number', () => {
  const lib = read('lib/tuitionPauseSetting.ts')
  assert.match(lib, /action: 'settings\.tuition_pause_days'[\s\S]*detail: \{ from, to: n/)
  assert.match(lib, /action: 'job\.pause_extend'[\s\S]*pauseAt/)
  assert.match(read('lib/tuitionPause.ts'), /loadPauseAfterDays\(\)/)
  for (const f of ['app/(site)/tuitions/[city]/[slug]/page.tsx', 'app/api/viewer/tuition/route.ts', 'lib/overviewItems.ts', 'lib/googleIndexing.ts', 'app/(site)/parent/dashboard/jobs/page.tsx']) {
    assert.match(read(f), /loadPauseAfterDays\(\)/, f)
  }
  for (const f of ['lib/hubCopy.ts', 'lib/notify/templates.ts', 'lib/pausedTuitions.ts', 'lib/tuitionPause.ts', 'lib/tuitionStatus.ts']) {
    assert.doesNotMatch(read(f), /TUITION_LIVE_(DAYS|LABEL)/, f)
  }
})

// ------------------------------------------------------------------ Part B

const mahnoor = { id: 'm', full_name: 'Mahnoor Amin', role: 'admin', admin_role: 'tuitions_staff', former_staff_at: '2026-11-16T03:11:14Z', staff_paused_at: null, is_suspended: false }
const zubia = { id: 'z', full_name: 'Zubia Bashir', role: 'admin', admin_role: 'tuitions_staff', former_staff_at: null, staff_paused_at: '2026-12-09T09:40:39Z', is_suspended: false }
const javeria = { id: 'j', full_name: 'Javeria Fiaz', role: 'parent', admin_role: null, former_staff_at: '2026-11-15T08:37:05Z', staff_paused_at: null, is_suspended: false }
const member = { id: 'p', full_name: 'A Parent', role: 'parent', admin_role: null, former_staff_at: null }

test('B: the latest role event wins — a role granted after a leave is Active', () => {
  assert.equal(staffStatusOf(mahnoor), 'active')
  assert.equal(staffStatusOf(zubia), 'paused')
  assert.equal(staffStatusOf(javeria), 'former')
  assert.equal(staffStatusOf(member), null)
  assert.equal(staffStatusOf({ ...mahnoor, is_suspended: true }), 'paused', 'suspended staff hold no access')
  assert.equal(holdsStaffRole(zubia), true)
  const g = groupByStatus([mahnoor, zubia, javeria, member])
  assert.deepEqual([g.active.map((r) => r.id), g.paused.map((r) => r.id), g.former.map((r) => r.id)], [['m'], ['z'], ['j']])
})

test('B: one history line — "Left … · Rejoined …"; nothing is deleted', () => {
  assert.equal(staffHistoryLine(mahnoor, ['2026-10-15T08:41:23Z', '2026-12-09T09:44:40Z']), 'Left 16 Nov 2026 · Rejoined 9 Dec 2026')
  assert.equal(staffHistoryLine(javeria), 'Left 15 Nov 2026')
  assert.equal(staffHistoryLine(zubia), null)
  assert.equal(nameWithStatus('Mahnoor Amin', mahnoor), 'Mahnoor Amin')
  assert.equal(nameWithStatus('Javeria Fiaz', javeria), 'Javeria Fiaz (former staff)')
})

test('B: pickers, join-link credit and the admin gate read the shared rule', () => {
  assert.equal(isActiveStaffRow(mahnoor), true, 'Mahnoor is pickable again')
  assert.equal(isActiveStaffRow(zubia), false, 'paused: not pickable')
  assert.deepEqual(activeStaffOptions([mahnoor, zubia, javeria] as never).map((p) => p.id), ['m'])
  assert.equal(isActiveParticipantRow(mahnoor), true)
  assert.equal(isActiveParticipantRow(zubia), false)
  assert.match(read('lib/adminAuth.ts'), /isActiveStatus\(profile as StaffStatusRow\)/)
  // Restore keeps the leave date (the history line); a second leave gets a new date.
  const fs = read('lib/formerStaff.ts')
  assert.match(fs, /\.update\(\{ role: 'admin', admin_role: role \}\)/)
  assert.match(fs, /former_staff_at: isFormerStatus\(p as StaffStatusRow\) \?/)
})

test('B: check:staffstatus — no file reads staff status outside the helper', () => {
  assert.deepEqual(sourceProblems(root), [])
  assert.match(read('package.json'), /"check:staffstatus": "tsx --conditions=react-server --env-file=\.env\.local scripts\/check-staff-status\.ts"/)
})

// ------------------------------------------------------------------ Part C

const row = (id: string, today: number, all: number): PostingRow =>
  ({ id, name: id, counts: { today, yesterday: 0, last7: today, allTime: all }, repeats: 0, consent: null }) as unknown as PostingRow

test('C: Tuitions posted — Active rows, then Paused, then Former; the Team total counts everyone', () => {
  const active = [row('a', 26, 40)]
  const paused = [row('z', 1, 10)]
  const former = [row('f', 0, 30)]
  const t = totalRow(active, former, paused)
  assert.equal(t.counts.today, 27)
  assert.equal(t.counts.allTime, 80)
  assert.equal(pausedRow(paused).name, 'Paused')
  assert.equal(formerRow(former).name, 'Former staff')
  const page = read('app/admin/team-activity/page.tsx')
  assert.ok(page.indexOf('label="Paused"') < page.indexOf('label="Former staff"'), 'Paused before Former')
  assert.match(read('lib/tuitionPosting.ts'), /loadStaffPeople\(admin\)/)
})

test('C: Paid sign-ups — cards for Active staff only; team paid = everyone credited this month', () => {
  const src = read('lib/staffTargets.ts')
  assert.match(src, /const allCards = sortCards\(activeListIds\.map\(cardFor\)\)/)
  assert.match(src, /const teamPaid = paidInMonth\(teamAccounts, month\)\.length/)
  assert.match(read('scripts/check-counts.ts'), /Team activity team total \(PR-31\)/)
  const tab = read('app/admin/team-activity/PaidTab.tsx')
  assert.ok(tab.indexOf('title="Paused"') > 0 && tab.indexOf('title="Former staff"') > tab.indexOf('title="Paused"'))
})

test('C: the WhatsApp report — per-person lines for Active staff, a team line for everyone', () => {
  const text = buildDailyReport('13 Dec 2026', [], [], [{ name: 'Mahnoor Amin', posted: 26, paid: 0 }], { posted: 27, paid: 2 })
  assert.match(text, /By staff today\nMahnoor Amin: 26 posted · 0 paid\nTeam: 27 posted · 2 paid/)
  assert.doesNotMatch(text, /former staff/)
  assert.equal(buildDailyReport('13 Dec 2026', [], []).includes('By staff today'), false, 'unchanged without staff lines')
  assert.match(read('lib/dailyReport.ts'), /if \(p\.status !== 'active'/)
})

// ------------------------------------------------------------------ Part D

test('D: Forward to parents reads its details in one call; the date chips are stored', () => {
  const fwd = read('lib/applicantForwards.ts')
  assert.match(fwd, /admin\.rpc\('admin_forward_details'/)
  assert.match(fwd, /return readDetailsStepwise\(admin, jobIds, tutorIds\)/, 'falls back step by step')
  assert.match(read('supabase/migrations/254_pr31_tuition_pause_setting.sql'), /revoke all on function public\.admin_forward_details\(uuid\[\], uuid\[\]\) from public, anon, authenticated/)
  assert.match(read('lib/applicationsPage.ts'), /applicationDateCountsStored\(nowMs\)/)
  assert.match(read('app/api/cron/admin-summary/route.ts'), /storeApplicationDateCounts\(\)/)
})
