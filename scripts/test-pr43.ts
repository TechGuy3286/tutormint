// scripts/test-pr43.ts
//
// PR-43: the daily tuition swipe deck (unpaid: verify to apply; paid: apply
// fast, then the next package), WhatsApp "same as my mobile", "Didn't get the
// code?" help + the staff "Mobile not verified" filter and template, and the
// Verified rule for earlier sign-ups. Pure rules and source scans only —
// invented data, no database.
//
//   npx tsx --test scripts/test-pr43.ts

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  DECK_APPLY,
  DECK_CNIC_BUTTON,
  DECK_CNIC_TITLE,
  DECK_FEATURED_LIMIT,
  DECK_MAX_CARDS,
  DECK_SKIP,
  applicationsPerTuitionDay,
  deckFunnel,
  deckReasons,
  deckShouldShow,
  deckTitle,
  keyAction,
  limitView,
  pickDeck,
  stripAmounts,
  swipeAction,
  type DeckCandidate,
  type DeckEventRow,
} from '../lib/tuitionDeckCore'
import {
  MOBILE_UNVERIFIED,
  MOBILE_UNVERIFIED_LABEL,
  MOBILE_VERIFY_DEFAULT,
  OTP_HELP_LABEL,
  OTP_HELP_TEXT,
  mobileTag,
  mobileVerifyMessage,
  otpHelpHref,
  whatsappSameDefault,
  whatsappToSave,
} from '../lib/mobileVerifyCore'
import { docsDue, type DocPeriod } from '../lib/docPeriodCore'
import { afterFeeReturnPath } from '../lib/returnTo'
import { intentReturnPath } from '../lib/verifyIntent'
import { peopleListQuery } from '../lib/peopleListQuery'
import { tutorVerifiedBadgeOk } from '../lib/badgeRule'
import { beforeFeeStatus } from '../lib/profileRequired'
import { DEFAULT_SPLIT, splitForTutor } from '../lib/onboardingSettingsCore'
import type { FlowFacts } from '../lib/tutorFlow'

const src = (p: string) => readFileSync(p, 'utf8')
const code = (p: string) => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

const cand = (id: string, o: Partial<DeckCandidate> = {}): DeckCandidate => ({
  id,
  rank: 1,
  subjectsInCommon: 1,
  createdAt: '2026-12-20T10:00:00.000Z',
  online: false,
  ...o,
})
const okShow = { role: 'tutor', isStaff: false, docsLocked: false, suspended: false, shownThisVisit: false, matching: 3 }

// ── When it shows ───────────────────────────────────────────────────────────
// PR-45 Part B: once per VISIT (was once a day) — test:pr45 covers the visit rule.
test('once per visit: shown this visit → no deck; a new visit → deck', () => {
  assert.equal(deckShouldShow(okShow), true)
  assert.equal(deckShouldShow({ ...okShow, shownThisVisit: true }), false)
  // The API records the showing once per tutor per visit (primary key + ignoreDuplicates).
  const lib = code('lib/tuitionDeck.ts')
  assert.match(lib, /tuition_deck_visits/)
  assert.match(lib, /onConflict: 'tutor_id,visit_started_at', ignoreDuplicates: true/)
  assert.match(src('supabase/migrations/265_pr45_deck_visits.sql'), /primary key \(tutor_id, visit_started_at\)/)
  // Closing (X, Done, Go to dashboard) records it and hides it until the next visit.
  const deck = code('components/tutor/deck/TuitionDeck.tsx')
  assert.match(deck, /action: 'closed'/)
  assert.match(deck, /aria-label="Close"/)
})

test('never for locked accounts, parents, staff, suspended — and not with 0 matches', () => {
  assert.equal(deckShouldShow({ ...okShow, docsLocked: true }), false)
  assert.equal(deckShouldShow({ ...okShow, role: 'parent' }), false)
  assert.equal(deckShouldShow({ ...okShow, isStaff: true }), false)
  assert.equal(deckShouldShow({ ...okShow, suspended: true }), false)
  assert.equal(deckShouldShow({ ...okShow, matching: 0 }), false)
  // The route refuses signed-out visitors (401), non-tutors / staff (403) and locked accounts.
  const route = code('app/api/tutor/deck/route.ts')
  assert.match(route, /status: 401/)
  assert.match(route, /p\?\.role !== 'tutor' \|\| p\?\.admin_role/)
  assert.match(route, /isDocsLocked\(user\.id\)/)
  assert.doesNotMatch(route, /export const revalidate|force-static/)
})

// ── Which cards ─────────────────────────────────────────────────────────────
test('at most 10 cards; N is the real count of remaining matches (never inflated)', () => {
  const many = Array.from({ length: 15 }, (_, i) => cand(`j${i}`))
  const d = pickDeck(many, new Set(), new Set())
  assert.equal(DECK_MAX_CARDS, 10)
  assert.equal(d.cards.length, 10)
  assert.equal(d.total, 15)
  const few = pickDeck([cand('a'), cand('b')], new Set(), new Set())
  assert.equal(few.cards.length, 2, 'never padded to 10')
  assert.equal(few.total, 2)
  assert.equal(deckTitle(15), '15 tuitions are waiting for you')
  assert.equal(deckTitle(1), '1 tuition is waiting for you')
})

test('best matches first: own area, then city, then more subjects, then newest', () => {
  const d = pickDeck(
    [
      cand('city-old', { rank: 1, createdAt: '2026-12-01T00:00:00Z' }),
      cand('online', { rank: 2, online: true, subjectsInCommon: 3 }),
      cand('area', { rank: 0 }),
      cand('city-new', { rank: 1, createdAt: '2026-12-25T00:00:00Z' }),
      cand('city-2subj', { rank: 1, subjectsInCommon: 2, createdAt: '2026-11-01T00:00:00Z' }),
    ],
    new Set(),
    new Set(),
  )
  assert.deepEqual(
    d.cards.map((c) => c.id),
    ['area', 'city-2subj', 'city-new', 'city-old', 'online'],
  )
  assert.deepEqual(deckReasons({ rank: 0, subjectsInCommon: 1, online: false }), ['Your area', 'Your subject'])
  assert.deepEqual(deckReasons({ rank: 1, subjectsInCommon: 2, online: false }), ['Your city', 'Your subjects'])
  assert.deepEqual(deckReasons({ rank: 2, subjectsInCommon: 1, online: true }), ['Online', 'Your subject'])
})

test('good matches only: the shared match rule, gender and subjects in the query', () => {
  const lib = code('lib/tuitionDeck.ts')
  assert.match(lib, /matchingJobs\(/, 'the shared teaser match rule')
  assert.match(lib, /feedGenderFilter\(r\.gender\)/)
  assert.match(lib, /\.in\('js_match\.master_id', r\.subjectMasterIds\)/)
  assert.match(lib, /if \(r\.subjectMasterIds\.length === 0\) return \[\]/, 'no subjects → no deck, never random tuitions')
  assert.match(lib, /viewerRank\(/, 'own area first (the Browse rank)')
})

test('skip memory: a skipped tuition never returns to the deck (Browse unchanged)', () => {
  const d = pickDeck([cand('a'), cand('b'), cand('c')], new Set(['a']), new Set(['b']))
  assert.deepEqual(d.cards.map((c) => c.id), ['c'])
  assert.equal(d.total, 1, 'applied and skipped ones are not "waiting"')
  const lib = code('lib/tuitionDeck.ts')
  assert.match(lib, /from\('tuition_deck_skips'\)\.upsert/)
  assert.match(lib, /from\('tuition_deck_skips'\)\.select\('job_id'\)/)
  // Browse never reads the skips.
  assert.doesNotMatch(code('lib/jobFeed.ts'), /tuition_deck_skips/)
})

// ── Unpaid: the verify sheet and the way back ───────────────────────────────
test('unpaid Apply → the "Verify your account to apply" sheet (no amount) → back to that tuition, application continues', () => {
  const deck = code('components/tutor/deck/TuitionDeck.tsx')
  assert.match(deck, /setVerifyIntent\(\{ path: card\.href, action: 'apply' \}\)/)
  assert.match(deck, /postGated\('\/api\/applications'/, 'the normal apply route decides')
  assert.match(deck, /upgrade\?\.showGate\(g\)/, 'the existing sheet')
  const back = afterFeeReturnPath(intentReturnPath({ path: '/tuitions/lahore/home-tutor-tm-1', action: 'apply' }), 'paid')
  assert.ok(back && back.startsWith('/tuitions/lahore/home-tutor-tm-1?'))
  assert.match(back!, /paid=1/)
  assert.match(back!, /apply=1/)
  // The gate the loader hands an unpaid tutor carries no plan and no price.
  assert.match(code('lib/gate.ts'), /case 'tutor_verify':[\s\S]*?href: '\/pay\/choose\?plan=verified'/)
  assert.doesNotMatch(deck, /Rs\s|pricePkr\.toLocale|price_pkr/)
})

// ── Paid: apply, quota, next package, Featured ──────────────────────────────
test('paid Apply goes through the normal apply flow (same rules, same quota) and shows "Applied ✓"', () => {
  const deck = code('components/tutor/deck/TuitionDeck.tsx')
  assert.match(deck, /DECK_APPLIED/)
  assert.doesNotMatch(code('app/api/tutor/deck/route.ts'), /from\('applications'\)\.insert|spendTuitionPool|consumeQuota/, 'the deck never applies by itself')
  // The route only logs "applied from the deck" when the application really exists.
  assert.match(code('app/api/tutor/deck/route.ts'), /from\('applications'\)\.select\('id'\)\.eq\('tutor_id', userId\)\.eq\('job_id', b\.jobId\)/)
})

test('application limit: the next package is named — never an amount', () => {
  const premium = limitView(
    {
      kind: 'quota',
      title: "You have used this month's applications",
      body: 'Your allowance resets at the start of next month. Premium raises it to 100 a month and adds one-tap WhatsApp to parents.',
      href: '/membership-plans?for=tutors&plan=premium',
      ctaLabel: 'See Premium',
      actionable: true,
      plan: { code: 'premium', name: 'Premium' },
    },
    false,
  )
  assert.equal(premium.kind, 'offer')
  if (premium.kind === 'offer') {
    assert.equal(premium.cta, 'See Premium')
    assert.doesNotMatch(premium.body + premium.title, /Rs|PKR/)
  }
  const featuredOffer = limitView({ kind: 'quota', title: 't', body: 'Featured makes it unlimited for Rs 2,000 / month.', href: '/membership-plans', ctaLabel: 'See Featured', actionable: true, plan: { code: 'featured', name: 'Featured' } }, false)
  assert.equal(featuredOffer.kind === 'offer' && /Rs|2,000/.test(featuredOffer.body), false, 'any amount is stripped')
  assert.equal(stripAmounts('Only Rs 1,500 / month today'), 'Only today')
  const deck = code('components/tutor/deck/TuitionDeck.tsx')
  assert.match(deck, /g\.kind === 'quota'/)
  // PR-46: the deck opens the shared limit sheet instead of its own panel.
  assert.match(deck, /upgrade\?\.showGate\(g\)/)
})

test('Featured at the limit: the plain line, no upsell', () => {
  const v = limitView({ kind: 'quota', title: "You have used this month's applications", body: 'Your allowance resets at the start of next month.', href: '/tutor/dashboard/jobs', ctaLabel: 'Close', actionable: false }, false)
  assert.deepEqual(v, { kind: 'featured', title: DECK_FEATURED_LIMIT })
  // PR-46: never "this month" — Featured's allowance renews with the plan.
  assert.equal(DECK_FEATURED_LIMIT, "You've used all your applications for this plan. They renew when your plan renews.")
})

// ── The new group's CNIC card ───────────────────────────────────────────────
test('sign-ups from 1 Jan 2027 without the CNIC uploaded: the first card asks for it (no days, no date)', () => {
  const period: DocPeriod = { paidAt: '2027-01-02T10:00:00Z', dueAt: '2027-01-17T10:00:00Z', days: 15, uploadedAt: null, lockedAt: null, unlockedAt: null, remindersSent: [] } as unknown as DocPeriod
  assert.equal(docsDue(period), true)
  assert.equal(docsDue({ ...period, uploadedAt: '2027-01-05T00:00:00Z' } as DocPeriod), false)
  assert.equal(docsDue(null), false, 'earlier sign-ups: no CNIC card')
  assert.equal(DECK_CNIC_TITLE, 'Upload your CNIC to keep your account active')
  assert.equal(DECK_CNIC_BUTTON, 'Upload now')
  assert.doesNotMatch(DECK_CNIC_TITLE, /\d|day/i)
  assert.match(code('lib/tuitionDeck.ts'), /cnicCard: docsDue\(period\) \? \{ href: DOCS_UPLOAD_HREF \} : null/)
  assert.match(code('components/tutor/deck/TuitionDeck.tsx'), /deck\.cnicCard \? \[\{ kind: 'cnic'/, 'the CNIC card comes first')
})

// ── Buttons, keys, reduced motion ───────────────────────────────────────────
test('both big buttons always on screen; swipe and arrow keys; reduced motion fades', () => {
  assert.equal(DECK_SKIP, 'Skip')
  assert.equal(DECK_APPLY, 'Apply')
  assert.equal(swipeAction(120), 'apply')
  assert.equal(swipeAction(-120), 'skip')
  assert.equal(swipeAction(30), null)
  assert.equal(keyAction('ArrowRight'), 'apply')
  assert.equal(keyAction('ArrowLeft'), 'skip')
  assert.equal(keyAction('Enter'), null)
  const deck = code('components/tutor/deck/TuitionDeck.tsx')
  assert.match(deck, /prefers-reduced-motion: reduce/)
  assert.match(deck, /opacity 150ms linear/)
  assert.match(deck, /data-deck-buttons/)
  assert.match(deck, /min-h-\[56px\]/)
  assert.match(deck, /\{DECK_SKIP\}/)
  assert.match(deck, /\{DECK_APPLY\}/)
  assert.match(deck, /keyAction\(e\.key\)/)
  assert.match(deck, /DECK_SEE_ALL/)
  assert.match(deck, /DECK_GO_DASHBOARD/)
})

test('speed: the deck code loads only on the tutor dashboard, after load, as its own chunk', () => {
  const loader = code('components/tutor/deck/TuitionDeckLoader.tsx')
  assert.match(loader, /await import\('@\/components\/tutor\/deck\/TuitionDeck'\)/)
  assert.match(loader, /requestIdleCallback/)
  assert.match(code('app/(site)/tutor/dashboard/page.tsx'), /<TuitionDeckLoader \/>/)
  // No public page or shared shell imports the deck.
  for (const p of ['components/JobCard.tsx', 'components/SiteChrome.tsx', 'app/(site)/browse/tuitions/page.tsx', 'app/(site)/page.tsx']) {
    try {
      assert.doesNotMatch(code(p), /tutor\/deck\//, p)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
  }
})

// ── Tracking ────────────────────────────────────────────────────────────────
test('Insights "Tuition deck": shown, closed, swipes, unpaid → sheet → paid in 24 h, paid applies, limit → upgrade', () => {
  const ev = (userId: string, event: DeckEventRow['event'], at: string, paid: boolean | null = null): DeckEventRow => ({ userId, event, at, paid })
  const now = Date.parse('2026-12-31T12:00:00Z')
  const rows = [
    ev('u1', 'deck_shown', '2026-12-31T08:00:00Z', false),
    ev('u1', 'deck_swipe_apply', '2026-12-31T08:01:00Z', false),
    ev('u1', 'deck_sheet', '2026-12-31T08:01:01Z', false),
    ev('u1', 'deck_swipe_skip', '2026-12-31T08:02:00Z', false),
    ev('u1', 'deck_closed', '2026-12-31T08:03:00Z', false),
    ev('u2', 'deck_shown', '2026-12-31T09:00:00Z', true),
    ev('u2', 'deck_swipe_apply', '2026-12-31T09:01:00Z', true),
    ev('u2', 'deck_applied', '2026-12-31T09:01:01Z', true),
    ev('u2', 'deck_limit', '2026-12-31T09:02:00Z', true),
    ev('u3', 'deck_sheet', '2026-12-29T09:00:00Z', false),
  ]
  const f = deckFunnel(
    rows,
    new Map([
      ['u1', '2026-12-31T10:00:00Z'],
      ['u3', '2026-12-31T11:00:00Z'],
    ]),
    new Map([['u2', ['2026-12-31T10:00:00Z']]]),
    Date.parse('2026-12-24T19:00:00Z'),
    now,
  )
  // PR-45 added "closed without any swipe" (test:pr45).
  assert.deepEqual(f, { shown: 2, closed: 1, closedNoSwipe: 0, closedNoSwipePct: 0, swipedRight: 2, swipedLeft: 1, unpaidRight: 1, unpaidSheet: 2, unpaidPaid24h: 1, paidApplies: 1, limitReached: 1, upgraded: 1 })
  const flood = applicationsPerTuitionDay([
    { jobId: 'a', day: '2026-12-30' },
    { jobId: 'a', day: '2026-12-30' },
    { jobId: 'a', day: '2026-12-31' },
    { jobId: 'b', day: '2026-12-31' },
  ])
  assert.deepEqual(flood, { tuitionDays: 3, applications: 4, average: 1.3, highest: 2 })
  assert.match(code('app/admin/insights/page.tsx'), /Tuition deck/)
  assert.match(code('app/admin/insights/page.tsx'), /Before the deck/)
})

// ── Part B: WhatsApp "same as my mobile" ────────────────────────────────────
test('WhatsApp: ticked by default with a verified mobile; ticked = one tap; unticked = the field', () => {
  const v = { phoneVerified: true, phone: '03001234567' }
  assert.equal(whatsappSameDefault({ ...v, whatsapp: null }), true)
  assert.equal(whatsappSameDefault({ ...v, whatsapp: '0300 1234567' }), true)
  assert.equal(whatsappSameDefault({ ...v, whatsapp: '03111111111' }), false, 'a different saved number is kept and shown')
  assert.equal(whatsappSameDefault({ phoneVerified: false, phone: '03001234567', whatsapp: null }), false, 'no verified mobile → no box')
  assert.ok(whatsappToSave(true, v, ''), 'ticked: the verified mobile, nothing to type')
  assert.equal(whatsappToSave(true, v, ''), whatsappToSave(false, v, '03001234567'))
  assert.equal(whatsappToSave(false, v, '123'), null, 'unticked: a valid number is needed')
  const ob = code('components/tutor/NewOnboardingFlow.tsx')
  assert.match(ob, /WHATSAPP_SAME_LABEL/)
  assert.match(ob, /type="checkbox" checked=\{waSame\}/)
  assert.match(ob, /\{!waSame && \(/)
  const ep = code('app/(site)/tutor/dashboard/settings/page.tsx')
  assert.match(ep, /WHATSAPP_SAME_LABEL/)
  assert.match(ep, /whatsappToSave\(waSame/)
  // Nothing writes WhatsApp numbers for existing tutors (no migration, no backfill).
  assert.doesNotMatch(src('supabase/migrations/264_pr43_tuition_deck.sql'), /whatsapp\s*=|update public\.profiles/i)
})

// ── Part C: "Didn't get the code?" and the staff filter / template ──────────
test('OTP help link: support on WhatsApp with the fixed line, no member data; no resend, no timer', () => {
  assert.equal(OTP_HELP_LABEL, "Didn't get the code? Message us on WhatsApp")
  assert.equal(OTP_HELP_TEXT, "Assalam o Alaikum, I didn't receive my TutorMint sign-up code.")
  const href = otpHelpHref()
  assert.ok(href.startsWith('https://api.whatsapp.com/send?phone=923215872222&text='))
  assert.equal(decodeURIComponent(href.split('text=')[1]), OTP_HELP_TEXT)
  assert.equal((decodeURIComponent(href.split('text=')[1]).match(/\d/g) ?? []).length, 0, 'no number in the text')
  const entry = code('components/auth/OtpCodeEntry.tsx')
  assert.match(entry, /\{signupHelp && <OtpHelpLink \/>\}/)
  assert.doesNotMatch(entry, /Resend|resend|setInterval|countdown/i)
  for (const p of ['app/(site)/verify-phone/VerifyPhoneForm.tsx', 'app/(site)/verify-phone/PendingVerifyForm.tsx', 'components/tutor/NewOnboardingFlow.tsx', 'app/(site)/parent/verify/page.tsx']) {
    assert.match(code(p), /<OtpCodeEntry[\s\S]{0,40}signupHelp/, p)
  }
  assert.doesNotMatch(code('app/(site)/forgot-password/ForgotPasswordForm.tsx'), /signupHelp/, 'a password reset code is not a sign-up code')
})

test('People: "Mobile not verified" (tutors and parents, newest first) and the staff template', () => {
  assert.equal(mobileTag(false), MOBILE_UNVERIFIED)
  assert.equal(mobileTag(true), 'verified')
  for (const tab of ['tutors', 'parents'] as const) {
    const q = peopleListQuery(tab, { mob: MOBILE_UNVERIFIED, stage: 'all' }, { showAll: false, showDeleted: false, nowMs: Date.parse('2026-12-30T10:00:00Z') })
    const row = q.rows.find((r) => r.param === 'mob')
    assert.ok(row, tab)
    assert.ok(row!.options.some((o) => o.key === MOBILE_UNVERIFIED && o.label === MOBILE_UNVERIFIED_LABEL))
    assert.equal(q.order, 'joined_desc', `${tab}: newest first`)
    assert.ok(q.rowQuery.some((x) => x.param === 'mob' && x.value === MOBILE_UNVERIFIED))
    const sorted = peopleListQuery(tab, { mob: MOBILE_UNVERIFIED, stage: 'all', sort: 'oldest' }, { showAll: false, showDeleted: false })
    assert.notEqual(sorted.order, 'pos')
  }
  // An address with only ?mob= lands on every stage, not the default one.
  assert.equal(peopleListQuery('tutors', { mob: MOBILE_UNVERIFIED }, { showAll: false, showDeleted: false }).stageSel, 'all')
  assert.equal(
    MOBILE_VERIFY_DEFAULT,
    'Assalam o Alaikum {first_name}, we can verify your TutorMint mobile for you. Please reply to this message to confirm this is your number.',
  )
  assert.equal(mobileVerifyMessage(null, 'Ayesha'), 'Assalam o Alaikum Ayesha, we can verify your TutorMint mobile for you. Please reply to this message to confirm this is your number.')
  assert.match(src('supabase/migrations/264_pr43_tuition_deck.sql'), /'fu_mobile_verify'[\s\S]*on conflict \(key\) do nothing/)
  assert.match(code('app/admin/users/PeopleTabs.tsx'), /mobileVerifyHref:/)
  assert.match(code('lib/adminSummary.ts'), /mob: mobileTag\(p\.mobileOk\)/)
})

// ── Part D: the Verified rule for earlier sign-ups ──────────────────────────
test('earlier sign-ups: fee + every Before-fee step (the CNIC number, no approval) = Verified at once', () => {
  const f: FlowFacts = {
    fullName: 'A Tutor', gender: 'male', city: 'Karachi', area: 'Clifton', avatarUrl: null, headline: null, bio: null,
    experienceYears: null, hourlyRate: null, jobTypes: [], degreesCount: 0, degreeDocCount: 0, degrees: [],
    cnicNumber: '0000000000000', cnicImagePath: null, subjectCount: 1, selfieDone: false, availabilityCount: 0,
    phoneVerified: true, whatsapp: '03000000000', feePaid: true, noDegreeYet: false, isSeed: false, isTeamAccount: false,
    isBanned: false, isSuspended: false, underReview: false, verificationStatus: null, imported: false, claimedAt: null,
    signedUpAt: '2026-10-01T00:00:00Z',
  }
  const none = { present: false, rawStatus: 'none' as const, reasonPresent: false }
  const st = beforeFeeStatus(f, { cnicPhotosApproved: false, photoApproved: false, selfieApproved: false, rejected: false }, splitForTutor(DEFAULT_SPLIT, f.signedUpAt))
  assert.equal(st.done, true)
  assert.equal(tutorVerifiedBadgeOk(true, { cnic: none, photo: none, selfie: none }, st.done, null), true)
  // Without the CNIC number a Before-fee step is missing → not yet.
  const noNumber = beforeFeeStatus({ ...f, cnicNumber: null }, { cnicPhotosApproved: false, photoApproved: false, selfieApproved: false, rejected: false }, DEFAULT_SPLIT)
  assert.equal(noNumber.done, false)
  assert.deepEqual(noNumber.missing, ['cnic_number'])
  // A rejected CNIC still pauses it.
  const rejected = { present: true, rawStatus: 'rejected' as const, reasonPresent: true }
  assert.equal(tutorVerifiedBadgeOk(true, { cnic: rejected, photo: none, selfie: none }, true, null), false)
  // check:onboarding guards it (rule 8).
  assert.match(src('scripts/check-onboarding.ts'), /PR43_CNIC_ONLY/)
  assert.match(src('scripts/check-onboarding.ts'), /behaviourProblems\(\)/)
})
