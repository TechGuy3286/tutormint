/**
 * scripts/test-pr46.ts — PR-46 (Owner's rule + the upgrade offer at the limit):
 *   A. Basic's 10 applications are ONE TIME (key 'basic', never a month);
 *      Premium / Featured belong to each paid subscription period and renew
 *      only on a new paid period ('sub:<id>'); parents keep the month.
 *   B. At the limit Apply / View number stay tappable everywhere and open ONE
 *      limit sheet (Basic → Premium, Premium → Featured, Featured waits), with
 *      no amount; the tuition is remembered and the application / number
 *      continues after the upgrade; one banner replaces the per-card line; the
 *      sheet closes on a page change; no "this month" wording for Basic.
 *   npm run test:pr46
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { computeEntitlements, type EntitlementInputs } from '../lib/entitlements'
import { BASIC_POOL_KEY, isMonthKey, tutorPoolKey } from '../lib/poolKeyCore'
import { applyBlockFor } from '../lib/applyBlock'
import {
  applyLimitState,
  limitFunnel,
  limitPlansHref,
  limitSheetText,
  LIMIT_BANNER_CTA,
  LIMIT_BANNER_TEXT,
  showLimitBanner,
} from '../lib/limitSheetCore'
import { offerBenefitLines, planRows, tutorFreeRows, TUTOR_PLANS_FOOTNOTE, type PlanRow } from '../lib/planFeaturesCore'
import { tutorApplyOffer } from '../lib/upgradePath'
import { afterFeeReturnPath, paymentReturnTo } from '../lib/returnTo'
import { intentReturnPath } from '../lib/verifyIntent'
import { overlayAllowed, overlayVisible } from '../lib/overlayRouteCore'
import { quotaUsedUpLine } from '../lib/quota'
import { quotaCounter } from '../lib/tutorDashboard'
import { DECK_FEATURED_LIMIT } from '../lib/tuitionDeckCore'

const read = (p: string) => readFileSync(p, 'utf8')
/** Source without comments (so a rule's explanation never satisfies a test). */
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

// ---------------------------------------------------------------- fixtures --

const PLAN = (o: Partial<PlanRow> & { code: string; name: string }): PlanRow => ({
  price_pkr: 0,
  monthly_quota: 10,
  displayed_quota: '10',
  can_view_contact: false,
  can_whatsapp: false,
  can_initiate_message: true,
  can_hire: false,
  can_see_viewer_identity: false,
  search_rank: 1,
  badges: ['Verified'],
  tag_label: null,
  ...o,
})
const BASIC = PLAN({ code: 'basic', name: 'Basic' })
const PREMIUM = PLAN({ code: 'premium', name: 'Premium', price_pkr: 999, monthly_quota: 100, displayed_quota: '100', can_view_contact: true, can_whatsapp: true, can_see_viewer_identity: true, search_rank: 2 })
const FEATURED = PLAN({ code: 'featured', name: 'Featured', price_pkr: 1999, monthly_quota: 300, displayed_quota: 'Unlimited', can_view_contact: true, can_whatsapp: true, can_see_viewer_identity: true, search_rank: 3, tag_label: 'Featured' })
const ENT_PLANS = [BASIC, PREMIUM, FEATURED].map((p) => ({ ...p, audience: 'tutor' }))

const tutorInputs = (over: Partial<EntitlementInputs> = {}): EntitlementInputs => ({
  userId: 'u1',
  profile: {
    role: 'tutor', profile_completion: 100, cnic_verified_at: '2026-01-01', address_verified_at: null,
    phone_verified_at: '2026-01-01', is_suspended: false, is_banned: false, phone_verified_via: 'otp',
    is_seed: false, is_team_account: false, verification_state: 'approved', cnic_number: '1234512345671',
    cnic_image_path: 'x', profile_pic_status: 'approved', selfie_status: null, avatar_url: 'a',
  },
  tutorRow: { verification_status: 'verified', imported: false, claimed_at: null, under_review: false, degrees: [], verified_fee_paid_at: '2026-10-01', city: 'Lahore', area: 'DHA', gender: 'male' },
  hasSubjects: true,
  activeSubs: [],
  pausedPlanCode: null,
  plans: ENT_PLANS as never,
  counter: null,
  ...over,
})

// ------------------------------------------------------------------ Part A --

test('Basic never resets: one lifetime key, whatever the date', () => {
  assert.equal(tutorPoolKey('basic', null), BASIC_POOL_KEY)
  assert.equal(tutorPoolKey('basic', 'sub-anything'), 'basic', 'a Basic tutor never gets a period key')
  assert.equal(isMonthKey(BASIC_POOL_KEY), false)
  const e = computeEntitlements(tutorInputs({ counter: { jobs_applied: 10, jobs_posted: 0 } }))
  assert.equal(e.plan, 'basic')
  assert.equal(e.quotaPeriod, 'basic')
  assert.equal(e.quotaLeft, 0, '10 used of the one-time 10 → nothing left, in any month')
  // getEntitlements reads the tutor's pool key, not the month, and the spend uses it.
  const ent = code('lib/entitlements.ts')
  assert.match(ent, /rpc\('tutor_pool_used', \{ p_tutor: userId, p_period: period \}\)/)
  assert.match(ent, /first\.quotaPeriod/)
  for (const f of ['lib/applications.ts', 'lib/contactReveal.ts']) assert.match(code(f), /quotaPeriod\)/, `${f} spends on the pool key`)
  assert.match(code('lib/pool.ts'), /p_period: period \|\| currentPeriod\(\)/)
  // The SQL: the basic baseline sums the old months once; the key never moves.
  const sql = read('supabase/migrations/266_pr46_one_time_basic_pool.sql')
  assert.match(sql, /if p_period = 'basic' then/)
  assert.match(sql, /values \(p_tutor, p_period, tutor_pool_baseline\(p_tutor, p_period\)\)/)
  assert.doesNotMatch(sql, /\bupdate usage_counters set jobs_applied = 0|delete from usage_counters/i, 'no stored usage is reset or deleted')
})

test('Premium and Featured renew only on a new paid period', () => {
  assert.equal(tutorPoolKey('premium', 'abc'), 'sub:abc')
  assert.equal(tutorPoolKey('featured', 'def'), 'sub:def')
  assert.equal(tutorPoolKey('premium', null), null)
  const jan = computeEntitlements(tutorInputs({ activeSubs: [{ id: 'sub1', plan_code: 'premium', expires_at: '2027-01-24' }], counter: { jobs_applied: 100, jobs_posted: 0 } }))
  assert.equal(jan.quotaPeriod, 'sub:sub1')
  assert.equal(jan.quotaLeft, 0)
  // The same subscription in another month: the same key — no monthly reset.
  const feb = computeEntitlements(tutorInputs({ activeSubs: [{ id: 'sub1', plan_code: 'premium', expires_at: '2027-02-24' }] }))
  assert.equal(feb.quotaPeriod, jan.quotaPeriod)
  // A renewal is a new paid subscription row → a new key (unused never rolls over).
  const renewed = computeEntitlements(tutorInputs({ activeSubs: [{ id: 'sub2', plan_code: 'premium', expires_at: '2027-03-24' }] }))
  assert.notEqual(renewed.quotaPeriod, jan.quotaPeriod)
  // activate.ts inserts a NEW subscription for every paid purchase (extend included).
  const act = code('lib/payments/activate.ts')
  assert.match(act, /\.from\('subscriptions'\)\s*\.insert\(/)
  // Parents keep the month.
  const parent = computeEntitlements(tutorInputs({ profile: { ...tutorInputs().profile!, role: 'parent' }, tutorRow: null, plans: [{ ...BASIC, code: 'parent_verified', audience: 'parent', name: 'Verified' }] as never }))
  assert.equal(isMonthKey(parent.quotaPeriod ?? ''), true)
})

// ------------------------------------------------------------------ Part B --

test('Apply stays tappable at the limit (the limit is never a block)', () => {
  const base = { hasPlan: true, quotaLeft: 0, quota: 10, unlimitedDisplay: false, docRejected: false, jobStatus: 'open' as string | null }
  assert.equal(applyBlockFor(base), null)
  assert.equal(applyBlockFor({ ...base, appliedAt: '2026-12-01T00:00:00Z' })?.kind, 'applied')
  assert.doesNotMatch(code('lib/applyBlock.ts'), /kind: 'quota'/)
  // The deck ✓ and View number reach the server; the quota gate opens the sheet.
  assert.match(code('components/tutor/deck/TuitionDeck.tsx'), /g\.kind === 'quota'[\s\S]{0,200}upgrade\?\.showGate\(g\)/)
  assert.doesNotMatch(code('components/tutor/deck/TuitionDeck.tsx'), /LimitPanel|data-deck-limit/, 'the deck has no panel of its own')
  assert.match(code('components/ViewNumberLink.tsx'), /json\.gate\?\.limit/)
})

test('the sheet text: Basic, Premium and Featured', () => {
  assert.deepEqual(limitSheetText('basic', 10, 'Premium'), {
    title: "You've used all your 10 applications",
    body: 'Upgrade to Premium to apply to this tuition now.',
    cta: 'See Premium',
  })
  assert.deepEqual(limitSheetText('premium', 100, 'Featured'), {
    title: "You've used all your Premium applications",
    body: 'Upgrade to Featured to apply to this tuition now.',
    cta: 'See Featured',
  })
  assert.deepEqual(limitSheetText('featured', 300, null), {
    title: "You've used all your applications for this plan.",
    body: 'They renew when your plan renews.',
    cta: null,
  })
  assert.equal(tutorApplyOffer('basic'), 'premium')
  assert.equal(tutorApplyOffer('basic', true), 'premium', 'Basic is always offered Premium')
  assert.equal(tutorApplyOffer('premium'), 'featured')
  assert.equal(tutorApplyOffer('featured'), null, 'Featured: no upgrade button')
  // 2–3 benefit lines of the next plan from the Membership Plans data.
  const prem = offerBenefitLines(PREMIUM, BASIC)
  assert.ok(prem.length >= 2 && prem.length <= 3)
  assert.deepEqual(prem, planRows(PREMIUM, 'tutor', BASIC).slice(0, 3))
  const feat = offerBenefitLines(FEATURED, BASIC)
  assert.ok(feat.length >= 2 && feat.length <= 3)
  // The headline is large and bold; Featured shows Close, not an upgrade.
  const sheet = code('components/upgrade/UpgradeSheet.tsx')
  assert.match(sheet, /const bigTitle = tutorVerify \|\| limitSheet/)
  assert.match(sheet, /bigTitle \? 'text-2xl font-black/)
  const ls = code('components/upgrade/LimitSheet.tsx')
  assert.match(ls, /limit\.offerCode \? 'Not now' : 'Close'/)
})

test('no amounts in the sheet, the banner or the gate', () => {
  for (const line of [...offerBenefitLines(PREMIUM, BASIC), ...offerBenefitLines(FEATURED, BASIC)]) assert.doesNotMatch(line, /Rs|PKR|\d{1,3},\d{3}/)
  const g = code('lib/gate.ts')
  const quotaCase = g.slice(g.indexOf("case 'tutor_apply_quota':"), g.indexOf("case 'tutor_viewer_identity':"))
  assert.doesNotMatch(quotaCase, /\bplan,|pricePkr|price_pkr/, 'the limit gate carries no plan price')
  assert.match(g, /reason !== 'tutor_apply_quota' \? await loadPlan\(required\)/)
  for (const f of ['components/upgrade/LimitSheet.tsx', 'components/browse/ApplyLimitBanner.tsx', 'lib/limitSheetCore.ts']) {
    assert.doesNotMatch(code(f), /\bRs\b|pricePkr|price_pkr|toLocaleString/, `${f}: no amount`)
  }
})

test('return-and-apply after the upgrade (the PR-42 flow, reused)', () => {
  const tuition = '/tuitions/lahore/maths-tutor-tm-123'
  const back = intentReturnPath({ path: tuition, action: 'apply' })
  const href = limitPlansHref('premium', back)
  assert.equal(href, `/membership-plans?for=tutors&plan=premium&next=${encodeURIComponent(tuition)}`)
  assert.equal(limitPlansHref('premium', '//evil.example'), '/membership-plans?for=tutors&plan=premium', 'never an off-site return')
  // The upgrade payment may remember the tuition; parents' plans may not.
  assert.equal(paymentReturnTo('premium', tuition), tuition)
  assert.equal(paymentReturnTo('featured', tuition), tuition)
  assert.equal(paymentReturnTo('parent_featured', tuition), null)
  assert.equal(paymentReturnTo('premium', '/tutor/dashboard'), null)
  // Approval sends the tutor back with Apply continuing (paid=1), or the number (reveal=1).
  const ret = afterFeeReturnPath(tuition, 'paid')!
  assert.match(ret, /paid=1/)
  assert.match(afterFeeReturnPath(intentReturnPath({ path: tuition, action: 'number' }), 'paid')!, /reveal=1/)
  // The chain: sheet → Membership Plans (?next) → Buy → /pay/choose (?next) → receipt → approval.
  assert.match(code('components/upgrade/LimitSheet.tsx'), /takeVerifyIntent\(\)/)
  assert.match(code('app/(site)/membership-plans/page.tsx'), /const returnTo = safeReturnTo\(next\)/)
  assert.match(code('components/membership-plans/BuyButton.tsx'), /payChoiceHref\(planCode, returnTo\)/)
  assert.match(code('app/(site)/pay/choose/page.tsx'), /paymentReturnTo\(plan\.code as string, returnTo\)/)
  assert.match(code('app/api/payments/receipt/route.ts'), /paymentReturnTo\(planCode, form\.get\('returnTo'\)\)/)
  assert.match(code('lib/payments/activate.ts'), /!paused \? afterFeeReturnPath\(payment\.return_to as string \| null, 'paid'\) : null/)
  // The tuition page continues by itself on ?paid=1 (ApplyPanel / ViewNumberLink).
  assert.match(code('app/(site)/tuitions/[city]/[slug]/ApplyPanel.tsx'), /const autoApply = came === 'paid'/)
})

test('one banner replaces the per-card line', () => {
  assert.doesNotMatch(code('components/ApplyReasonLine.tsx'), /case 'quota'|for this month|resets next month/)
  assert.equal(LIMIT_BANNER_TEXT, "You've used all your applications. Upgrade to keep applying.")
  assert.equal(LIMIT_BANNER_CTA, 'See plans')
  assert.match(code('app/(site)/browse/tuitions/BrowseTuitionsView.tsx'), /<ApplyLimitBanner \/>/)
  assert.match(code('components/tuitionJobs/CityJobsView.tsx'), /<ApplyLimitBanner \/>/)
  assert.equal(showLimitBanner(applyLimitState({ audience: 'tutor', plan: 'basic', quotaLeft: 0 })), true)
  assert.equal(showLimitBanner(applyLimitState({ audience: 'tutor', plan: 'premium', quotaLeft: 0 })), true)
  assert.equal(showLimitBanner(applyLimitState({ audience: 'tutor', plan: 'basic', quotaLeft: 1 })), false, 'only at the limit')
  assert.equal(showLimitBanner(applyLimitState({ audience: 'tutor', plan: 'featured', quotaLeft: 0 })), false, 'Featured has no plan to upgrade to')
  assert.equal(showLimitBanner(applyLimitState({ audience: 'parent', plan: 'parent_verified', quotaLeft: 0 })), false)
  // Cached pages stay one page: the banner asks in the browser, only when signed in.
  const banner = code('components/browse/ApplyLimitBanner.tsx')
  assert.match(banner, /hasAttribute\(AUTH_MARK_ATTR\)/)
  assert.match(code('app/api/viewer/apply-limit/route.ts'), /private, no-store/)
})

test('the sheet closes on a page change, never on /pay* or /account/documents', () => {
  assert.equal(overlayVisible('/tuitions/lahore/x', '/membership-plans'), false)
  assert.equal(overlayVisible('/browse/tuitions', '/browse/tuitions?page=2'), true)
  assert.equal(overlayAllowed('/pay/choose'), false)
  assert.equal(overlayAllowed('/account/documents'), false)
  // The limit sheet is drawn INSIDE UpgradeSheet, which the provider closes on a route change.
  assert.match(code('components/upgrade/UpgradeSheet.tsx'), /limitSheet \? \(\s*<LimitSheet gate=\{gate\} onClose=\{onClose\} \/>/)
  assert.match(code('components/upgrade/UpgradeProvider.tsx'), /overlayStillOnPage\(seenPath, pathname\)/)
  // "Opening…" never sticks: 5 s, then a plain link.
  assert.match(code('components/upgrade/LimitSheet.tsx'), /VERIFY_OPEN_TIMEOUT_MS/)
})

test('no "this month" wording for Basic applications anywhere tutors read', () => {
  assert.equal(quotaCounter({ plan: 'basic', used: 3, quota: 10 }).text, '3 of 10 used')
  assert.doesNotMatch(quotaUsedUpLine({ audience: 'tutor', plan: 'basic', quota: 10 }), /month/i)
  assert.doesNotMatch(quotaUsedUpLine({ audience: 'tutor', plan: 'premium', quota: 100 }), /month/i)
  assert.match(quotaUsedUpLine({ audience: 'parent', plan: 'parent_verified', quota: 5 }), /month/, 'parents keep the month')
  assert.doesNotMatch(DECK_FEATURED_LIMIT, /month/i)
  for (const l of tutorFreeRows(BASIC).filter((l) => /appl/i.test(l))) assert.doesNotMatch(l, /month/i, l)
  for (const l of planRows(PREMIUM, 'tutor', BASIC).filter((l) => /appl/i.test(l))) assert.doesNotMatch(l, /month/i, l)
  assert.match(TUTOR_PLANS_FOOTNOTE, /renew only when you pay for the plan again/)
  assert.match(TUTOR_PLANS_FOOTNOTE, /one time/)
  const BAD = /(this month[’']s applications|applications? (?:for|this) month|used this month(?![’']s job)|left this month|resets? (?:at the start of )?next month[^'"`\n]*appl|Apply — \$\{|10 tuitions a month|ten tuitions a month|monthly application allowance|applications a month)/i
  const files = [
    'components/ApplyReasonLine.tsx', 'components/ContactReveal.tsx', 'components/PackagesTable.tsx', 'lib/planFeaturesCore.ts',
    'components/tutor/VerifyBenefitsDialog.tsx', 'components/upgrade/UpgradeSheet.tsx', 'components/upgrade/LimitSheet.tsx',
    'lib/tutorDashboard.ts', 'lib/tuitionDeckCore.ts', 'lib/faqContent.ts', 'lib/pool.ts', 'lib/quota.ts', 'lib/gate.ts',
    'lib/conversionSweep.ts', 'app/(site)/pay/return/page.tsx', 'app/(site)/tutor/dashboard/jobs/MyApplications.tsx',
    'app/(site)/support/page.tsx', 'app/(site)/terms/page.tsx',
  ]
  for (const f of files) assert.doesNotMatch(code(f), BAD, `${f}: no monthly wording for tutor applications`)
})

test('Insights: Limit reached — sheet shown → plans opened → upgrade paid', () => {
  const T = Date.parse('2026-12-31T08:00:00Z')
  const at = (m: number) => new Date(T + m * 60_000).toISOString()
  const ev = [
    { userId: 'a', event: 'limit_sheet_shown' as const, at: at(0) },
    { userId: 'a', event: 'limit_sheet_shown' as const, at: at(5) },
    { userId: 'a', event: 'limit_sheet_see_plans' as const, at: at(6) },
    { userId: 'b', event: 'limit_sheet_shown' as const, at: at(10) },
    { userId: 'c', event: 'limit_sheet_shown' as const, at: at(-60 * 24 * 9) },
  ]
  const paid = new Map([
    ['a', [at(30)]],
    ['b', [at(-5)]], // paid BEFORE the sheet → not counted
  ])
  assert.deepEqual(limitFunnel(ev, paid, T - 3600_000, T + 3600_000), { shown: 2, plansOpened: 1, paid: 1 })
  assert.match(code('app/admin/insights/page.tsx'), /data-limit-funnel/)
  assert.match(code('app/api/track/limit-sheet/route.ts'), /'limit_sheet_shown' : 'limit_sheet_see_plans'/)
})

test('Membership Plans: Basic one time, paid plans per plan', () => {
  const basicRows = tutorFreeRows(BASIC)
  assert.ok(basicRows.includes('Apply to 10 tuitions — one time, with the Verification Fee'))
  assert.ok(planRows(PREMIUM, 'tutor', BASIC).includes('100 applications for your plan'))
  assert.ok(planRows(FEATURED, 'tutor', BASIC).includes('Unlimited applications'))
  const table = code('components/PackagesTable.tsx')
  assert.match(table, /planRows\(p, audience, free\)/)
  assert.match(table, /TUTOR_PLANS_FOOTNOTE/)
})
