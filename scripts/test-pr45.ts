/**
 * scripts/test-pr45.ts — PR-45:
 *   A. Admin → Plans lists only paid plans (Premium, Featured, Parent Featured
 *      — paid or granted), tabs Active / Expiring in 7 days / Expired with
 *      dates and order, no rupee amount, grant + revoke still work.
 *   B. The swipe deck opens on every new visit (after sign-in or 30 quiet
 *      minutes), not again within the same visit; "closed without any swipe".
 *   C. /pay/choose: the Urdu "why verify" box removed; the CNIC number box only
 *      when missing — blocking for earlier sign-ups, optional for 2027 ones.
 *   D. The verify sheet's headline.
 *   npm run test:pr45
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import {
  daysLeftLabel,
  isPaidPlanCode,
  matchesPlanSearch,
  memberPlans,
  parsePlanTab,
  phoneSearchDigits,
  sortForTab,
  tabCounts,
  type SubRow,
} from '../lib/plansScreenCore'
import { closedWithoutSwipe, deckShouldShow, deckVisitKey, startsNewVisit, DECK_VISIT_GAP_MINUTES } from '../lib/tuitionDeckCore'
import { hasCnicNumber, payCnicBlocks, payCnicBox, PAY_CNIC_FIRST, PAY_CNIC_LATER } from '../lib/payCnicCore'
import { DEFAULT_SPLIT, splitForTutor } from '../lib/onboardingSettingsCore'
import { VERIFY_SHEET_TEXT, VERIFY_SHEET_TITLE, VERIFY_NOW } from '../lib/verifyIntent'

const read = (p: string) => readFileSync(p, 'utf8')
/** Source without comments (so a rule's explanation never satisfies a test). */
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

const NOW = Date.parse('2026-12-30T07:00:00.000Z')
const DAY = 86_400_000
const iso = (ms: number) => new Date(ms).toISOString()
let n = 0
const sub = (o: Partial<SubRow>): SubRow => ({
  id: `s${++n}`,
  userId: 'u1',
  planCode: 'premium',
  status: 'active',
  startsAt: iso(NOW - 10 * DAY),
  expiresAt: iso(NOW + 20 * DAY),
  source: 'purchase',
  createdAt: iso(NOW - 10 * DAY),
  ...o,
})
const fmt = (s: string) => s.slice(0, 10)

// ── A. Plans ────────────────────────────────────────────────────────────────

test('Plans: only paid plans — never Basic, the parent free tier or the Verification Fee', () => {
  for (const c of ['premium', 'featured', 'parent_featured']) assert.equal(isPaidPlanCode(c), true)
  for (const c of ['basic', 'verified', 'parent_verified', '', null]) assert.equal(isPaidPlanCode(c), false)
  const rows = memberPlans(
    [
      sub({ userId: 'a', planCode: 'basic' }),
      sub({ userId: 'b', planCode: 'verified' }),
      sub({ userId: 'c', planCode: 'parent_verified', source: 'admin_grant' }),
      sub({ userId: 'd', planCode: 'featured', source: 'admin_grant' }),
      sub({ userId: 'e', planCode: 'parent_featured' }),
    ],
    NOW,
  )
  assert.deepEqual(rows.map((r) => r.userId).sort(), ['d', 'e'])
  const d = rows.find((r) => r.userId === 'd')!
  assert.equal(d.source, 'Admin grant')
  assert.equal(d.who, 'Tutor')
  assert.equal(rows.find((r) => r.userId === 'e')!.who, 'Parent')
  assert.equal(rows.find((r) => r.userId === 'e')!.source, 'Paid')
})

test('Plans: tabs — Active, Expiring in 7 days (part of Active), Expired once per member with the latest plan', () => {
  const rows = memberPlans(
    [
      sub({ userId: 'long', expiresAt: iso(NOW + 25 * DAY) }),
      sub({ userId: 'soon', expiresAt: iso(NOW + 3 * DAY) }),
      sub({ userId: 'sooner', expiresAt: iso(NOW + 1 * DAY) }),
      sub({ userId: 'waiting', status: 'paused', expiresAt: null }),
      // Two past plans → shown once, with the latest.
      sub({ userId: 'old', status: 'expired', startsAt: iso(NOW - 90 * DAY), expiresAt: iso(NOW - 60 * DAY) }),
      sub({ userId: 'old', planCode: 'featured', status: 'expired', startsAt: iso(NOW - 40 * DAY), expiresAt: iso(NOW - 10 * DAY) }),
      sub({ userId: 'recent', status: 'expired', startsAt: iso(NOW - 32 * DAY), expiresAt: iso(NOW - 2 * DAY) }),
      // Lapsed but the sweep has not run yet → Expired, never Active.
      sub({ userId: 'lapsed', status: 'active', startsAt: iso(NOW - 31 * DAY), expiresAt: iso(NOW - 1 * DAY) }),
      // Past plan + a current one → Active only.
      sub({ userId: 'renewed', status: 'expired', startsAt: iso(NOW - 60 * DAY), expiresAt: iso(NOW - 30 * DAY) }),
      sub({ userId: 'renewed', expiresAt: iso(NOW + 15 * DAY) }),
    ],
    NOW,
  )
  assert.deepEqual(tabCounts(rows), { active: 5, expiring: 2, expired: 3 })
  assert.deepEqual(sortForTab(rows, 'active').map((r) => r.userId), ['sooner', 'soon', 'renewed', 'long', 'waiting'])
  assert.deepEqual(sortForTab(rows, 'expiring').map((r) => r.userId), ['sooner', 'soon'])
  assert.deepEqual(sortForTab(rows, 'expired').map((r) => r.userId), ['lapsed', 'recent', 'old'])
  assert.equal(sortForTab(rows, 'expired').find((r) => r.userId === 'old')!.plan, 'Featured', 'the latest plan')
  assert.equal(parsePlanTab('expired'), 'expired')
  assert.equal(parsePlanTab('nonsense'), 'active')
})

test('Plans: dates — days left, "Expired <date>", waiting, revoked', () => {
  const [r] = memberPlans([sub({ expiresAt: iso(NOW + 12 * DAY - 1000) })], NOW)
  assert.equal(daysLeftLabel(r, NOW, fmt), '12 days left')
  const [one] = memberPlans([sub({ expiresAt: iso(NOW + 5 * 3600_000) })], NOW)
  assert.equal(daysLeftLabel(one, NOW, fmt), '1 day left')
  const [gone] = memberPlans([sub({ status: 'expired', expiresAt: '2026-12-03T10:00:00.000Z' })], NOW)
  assert.equal(daysLeftLabel(gone, NOW, fmt), 'Expired 2026-12-03')
  const [wait] = memberPlans([sub({ status: 'paused', expiresAt: null })], NOW)
  assert.equal(daysLeftLabel(wait, NOW, fmt), 'Starts when they go live')
  assert.equal(wait.startsAt, null)
  const [rev] = memberPlans([sub({ status: 'cancelled', expiresAt: iso(NOW + 9 * DAY) })], NOW)
  assert.equal(daysLeftLabel(rev, NOW, fmt), 'Revoked')
})

test('Plans: search by name, email or mobile (any format) — on the server', () => {
  const m = { name: 'Ayesha Khan', email: 'ayesha@example.com', phone: '923211234567' }
  assert.equal(matchesPlanSearch(m, 'ayesha'), true)
  assert.equal(matchesPlanSearch(m, 'EXAMPLE.com'), true)
  assert.equal(matchesPlanSearch(m, '0321 1234567'), true)
  assert.equal(matchesPlanSearch(m, '+92 321-123'), true)
  assert.equal(matchesPlanSearch(m, 'bilal'), false)
  assert.equal(phoneSearchDigits('03'), null)
  // The loader masks before anything leaves the server.
  const loader = code('lib/plansScreen.ts')
  assert.match(loader, /maskPhoneDisplay/)
  assert.match(loader, /maskEmailDisplay/)
  assert.match(read('lib/plansScreen.ts'), /^import 'server-only'/)
})

test('Plans: no rupee amount anywhere on the screen', () => {
  for (const f of ['app/admin/plans/page.tsx', 'app/admin/plans/PlanGrantClient.tsx', 'lib/plansScreen.ts', 'lib/plansScreenCore.ts']) {
    const src = code(f)
    assert.doesNotMatch(src, /price_pkr|priceLine|rupees\(|amount_pkr|PKR|Rs\.? ?\d|\bRs\b/, f)
  }
})

test('Plans: Grant a plan (search over all members → the grant form) and Revoke still work; access unchanged', () => {
  const client = code('app/admin/plans/PlanGrantClient.tsx')
  assert.match(client, /Grant a plan/)
  assert.match(client, /\/api\/admin\/plans\?search=/)
  assert.match(client, /action: 'grant', planCode, days: Number\(days\), note/)
  assert.match(client, /action: 'revoke'/)
  const route = code('app/api/admin/plans/route.ts')
  assert.match(route, /export async function GET[\s\S]*?checkAdminRole\(\.\.\.SCREEN_ACCESS\.plans\)/)
  assert.match(route, /export async function POST[\s\S]*?checkAdminRole\(\.\.\.SCREEN_ACCESS\.plansMutate\)/)
  assert.match(route, /source: 'admin_grant'/, 'grants stay admin_grant (out of revenue)')
  assert.match(code('app/admin/plans/page.tsx'), /requireAdminRole\(\.\.\.SCREEN_ACCESS\.plans\)/)
  const access = read('lib/adminAccessCore.ts')
  assert.match(access, /plans: \[\] as AdminRole\[\],/)
  assert.match(access, /plansMutate: \[\] as AdminRole\[\],/)
})

// ── B. Deck on every new visit ──────────────────────────────────────────────

test('deck: a new visit after sign-in or 30 quiet minutes; never again within the visit', () => {
  assert.equal(DECK_VISIT_GAP_MINUTES, 30)
  assert.equal(startsNewVisit(null, NOW), true, 'first ever')
  assert.equal(startsNewVisit(NOW - 30 * 60_000, NOW), true, '30 minutes quiet → new visit')
  assert.equal(startsNewVisit(NOW - 29 * 60_000, NOW), false, 'page clicks inside the visit → same visit')
  // The key: the later of the visit start and the last sign-in.
  const visit = '2026-12-30T05:00:00.000Z'
  assert.equal(deckVisitKey(visit, '2026-12-30T04:00:00.000Z'), visit)
  assert.equal(deckVisitKey(visit, '2026-12-30T06:10:00.000Z'), '2026-12-30T06:10:00.000Z', 'signing in starts a visit')
  assert.equal(deckVisitKey(null, null), null)
  const ok = { role: 'tutor', isStaff: false, docsLocked: false, suspended: false, shownThisVisit: false, matching: 2 }
  assert.equal(deckShouldShow(ok), true, 'new visit → deck')
  assert.equal(deckShouldShow({ ...ok, shownThisVisit: true }), false, 'same visit → no deck')
  assert.equal(deckShouldShow({ ...ok, matching: 0 }), false, 'nothing unseen left → no deck')
  assert.equal(deckShouldShow({ ...ok, docsLocked: true }), false)
  assert.equal(deckShouldShow({ ...ok, suspended: true }), false)
  assert.equal(deckShouldShow({ ...ok, role: 'parent' }), false)
  assert.equal(deckShouldShow({ ...ok, isStaff: true }), false)
})

test('deck: the server keys each showing by visit; the tracker notes a new visit', () => {
  const sql = read('supabase/migrations/265_pr45_deck_visits.sql')
  assert.match(sql, /primary key \(tutor_id, visit_started_at\)/)
  assert.match(sql, /create or replace function public\.note_member_visit/)
  assert.match(sql, /v_seen <= now\(\) - interval '30 minutes'[\s\S]*?perform public\.note_member_visit/)
  assert.match(sql, /grant execute on function public\.note_member_visit\(uuid, int\) to service_role/)
  assert.doesNotMatch(sql, /grant [^;]*note_member_visit[^;]*to (anon|authenticated)/)
  const lib = code('lib/tuitionDeck.ts')
  assert.match(lib, /rpc\('note_member_visit'/)
  assert.match(lib, /from\('tuition_deck_visits'\)[\s\S]*?eq\('visit_started_at', visitKey\)/)
  assert.doesNotMatch(lib, /tuition_deck_days|pkDayKey/, 'no longer once a day')
  const route = code('app/api/tutor/deck/route.ts')
  assert.match(route, /currentVisitKey\(g\.user\.id, g\.user\.last_sign_in_at\)/)
  assert.match(route, /isDocsLocked/, 'never for a locked account')
  const ingest = code('app/api/activity/route.ts')
  assert.ok(ingest.indexOf("rpc('note_member_visit'") > 0 && ingest.indexOf("rpc('note_member_visit'") < ingest.indexOf(".from('activity_sessions')\n      .insert"), 'a new tab notes the visit before its session counts')
})

test('deck: every PR-43/44 safeguard is kept', () => {
  const deck = code('components/tutor/deck/TuitionDeck.tsx')
  assert.match(deck, /action: 'skip'/)
  assert.match(deck, /postGated\('\/api\/applications'/)
  // PR-46: at the limit the deck opens the shared limit sheet.
  assert.match(deck, /g\.kind === 'quota'[\s\S]{0,300}showGate\(g\)/)
  assert.doesNotMatch(read('components/tutor/deck/TuitionDeck.tsx'), /all for today/)
  const loader = code('components/tutor/deck/TuitionDeckLoader.tsx')
  assert.match(loader, /overlayAllowed\(pathname\)/, 'never on /pay*, /paypro*, /account/documents')
  const core = code('lib/tuitionDeckCore.ts')
  assert.match(core, /export const DECK_MAX_CARDS = 10/)
})

test('Insights: "closed without any swipe" (count and %) and applications per tuition per day', () => {
  const ev = (userId: string, event: string, min: number) => ({ userId, event: event as 'deck_shown', at: iso(NOW + min * 60_000) })
  const events = [
    ev('a', 'deck_shown', 0), ev('a', 'deck_closed', 1), // closed, no swipe
    ev('a', 'deck_shown', 60), ev('a', 'deck_swipe_skip', 61), ev('a', 'deck_closed', 62), // swiped
    ev('b', 'deck_shown', 5), ev('b', 'deck_swipe_apply', 6), // not closed
    ev('c', 'deck_shown', 7), ev('c', 'deck_closed', 9), // closed, no swipe
  ]
  assert.equal(closedWithoutSwipe(events), 2)
  const page = read('app/admin/insights/page.tsx')
  assert.match(page, /Closed without any swipe/)
  assert.match(page, /closedNoSwipePct/)
  assert.match(page, /Before the deck/, 'applications per tuition per day kept')
})

// ── C. Payment page ─────────────────────────────────────────────────────────

test('payment page: the "why verify" box is removed completely; other Urdu unchanged', () => {
  const page = read('app/(site)/pay/choose/page.tsx')
  const choice = read('app/(site)/pay/choose/PayChoice.tsx')
  for (const s of ['تصدیق کروانا کیوں ضروری ہے؟', 'تصدیق کے بعد آپ ٹیوشنز اور جابز', 'After verification, you can apply to tuitions and jobs and contact parents and employers directly.']) {
    assert.ok(!page.includes(s) && !choice.includes(s), s)
  }
  assert.ok(choice.includes('کسی بھی بینک ایپ، جاز کیش یا ایزی پیسہ سے اس اکاؤنٹ میں رقم بھیجیں'))
  assert.ok(page.includes('اپنی ادائیگی مکمل کریں'))
})

test('payment page: CNIC box only when missing — required before 2027, optional from 2027', () => {
  const early = splitForTutor(DEFAULT_SPLIT, '2026-10-01T10:00:00.000Z')
  const late = splitForTutor(DEFAULT_SPLIT, '2027-01-02T10:00:00.000Z')
  assert.equal(early.cnic_number, 'before')
  assert.equal(late.cnic_number, 'after')
  const box = (cnic: string | null, split: typeof early, isFee = true, role = 'tutor') =>
    payCnicBox({ isFee, role, cnicNumber: cnic, cnicNumberBeforeFee: split.cnic_number === 'before' })
  assert.equal(box(null, early), 'required')
  assert.equal(box('  ', early), 'required')
  assert.equal(box(null, late), 'optional')
  assert.equal(box('35202-1234567-1', early), 'none', 'number given → no box')
  assert.equal(box(null, early, false), 'none', 'a plan payment has no box')
  assert.equal(box(null, early, true, 'parent'), 'none')
  assert.equal(payCnicBlocks('required', false), true)
  assert.equal(payCnicBlocks('required', true), false, 'saved here → Submit is free')
  assert.equal(payCnicBlocks('optional', false), false, 'never blocks a 2027 sign-up')
  assert.equal(hasCnicNumber('35202-1234567-1'), true)
  assert.equal(PAY_CNIC_FIRST, 'Add your CNIC number first.')
  assert.equal(PAY_CNIC_LATER, 'You can also add it later.')

  const page = code('app/(site)/pay/choose/page.tsx')
  assert.match(page, /loadTutorSplit\(userId\)/)
  assert.match(page, /cnicNumberBeforeFee: tutorSplit\?\.cnic_number === 'before'/)
  const choice = code('app/(site)/pay/choose/PayChoice.tsx')
  assert.match(choice, /import\('@\/components\/identity\/CnicCapture'\)/, 'the PR-42 field (keypad, dashes, 13 digits, Scan from photo)')
  assert.match(choice, /show="number"/)
  assert.match(choice, /action: 'save-number'/, 'saved like Edit Profile')
  assert.match(choice, /disabled=\{sending \|\| !file \|\| cnicBlocked\}/) // PR-47: no non-refundable tick any more
  assert.match(choice, /\{PAY_CNIC_FIRST\}/)
  // With no box the bank panel is the first thing in PayChoice.
  assert.ok(choice.indexOf("cnicBox !== 'none'") < choice.indexOf('data-bank-panel'))
  // The server refuses the receipt too.
  const route = code('app/api/payments/receipt/route.ts')
  assert.match(route, /loadTutorSplit\(user\.id\)/)
  assert.match(route, /code: 'cnic_first'/)
  // The save path keeps the shared rules (completion → the Before-fee flag; the document period).
  const identity = code('app/api/identity/route.ts')
  assert.match(identity, /recomputeCompletion\(user\.id\)/)
  assert.match(identity, /syncDocPeriod\(user\.id\)/)
  assert.match(code('lib/completion.ts'), /refreshOnboardingStateSoon\(userId\)/)
})

// ── D. The sheet ────────────────────────────────────────────────────────────

test('sheet: the bold headline, the green line and the two buttons; no amount', () => {
  assert.equal(VERIFY_SHEET_TITLE, 'Sorry! Your profile is not verified yet.')
  assert.equal(VERIFY_SHEET_TEXT, 'Verified tutors can apply to tuitions and get the green badge.')
  assert.equal(VERIFY_NOW, 'Verify now')
  const sheet = code('components/upgrade/UpgradeSheet.tsx')
  // PR-46: the limit sheet shares the large headline (bigTitle = tutorVerify || limitSheet).
  assert.match(sheet, /const bigTitle = tutorVerify \|\| limitSheet/)
  assert.match(sheet, /bigTitle \? 'text-2xl font-black/)
  const body = code('components/upgrade/VerifyAccountSheet.tsx')
  assert.match(body, /bg-tm-tint-green[\s\S]*?\{VERIFY_SHEET_TEXT\}/)
  assert.match(body, /Not now/)
  assert.match(body, /VERIFY_OPEN_TIMEOUT_MS/, 'the 5-second "Opening…" fallback stays')
  assert.doesNotMatch(body, /Rs\.? ?\d|PKR/)
})
