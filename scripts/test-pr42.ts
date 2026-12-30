// scripts/test-pr42.ts
//
// PR-42: pay first, CNIC within the hidden document period (sign-ups from
// 1 Jan 2027 PKT), "Verify your account to apply" sheet + return after
// payment, the easier CNIC step, "Where unpaid tutors stopped", tidy level
// names. Pure rules and source scans only — invented data, no database.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import {
  DOC_PERIOD_COHORT_START,
  isDocPeriodCohort,
  docsDueAt,
  DEFAULT_DOCS_DUE_DAYS,
  parseDocsDueDays,
  docsLocked,
  lockDue,
  periodBlocksBadge,
  periodBlocksIndex,
  periodBlocksListing,
  daysLeft,
  docsDueSoon,
  reminderSchedule,
  reminderDue,
  reminderText,
  REMINDER_TEXT,
  FINAL_REMINDER_TEXT,
  PAUSED_TEXT,
  NOT_AVAILABLE_TEXT,
  periodStaffLabel,
  periodTags,
  DOCS_DUE_TAG,
  DOCS_PAUSED_TAG,
  cnicUploadsComplete,
  TERMS_DOCUMENTS_SENTENCE,
  FU_CNIC_DUE_DEFAULT,
  type DocPeriod,
} from '../lib/docPeriodCore'
import { DEFAULT_SPLIT, splitForTutor } from '../lib/onboardingSettingsCore'
import { tutorVerifiedBadgeOk, notVerifiedReason, type TutorDocs } from '../lib/badgeRule'
import { intentReturnPath, setVerifyIntent, takeVerifyIntent, VERIFY_SHEET_TITLE, VERIFY_SHEET_TEXT, VERIFY_NOW } from '../lib/verifyIntent'
import { afterFeeReturnPath, paymentReturnTo } from '../lib/returnTo'
import { tuitionsWaitingTitle } from '../lib/tuitionsWaitingCore'
import { dropoffStep, dropoffReport, DROPOFF_STEPS } from '../lib/onboardingDropoffCore'
import { verifyFunnel } from '../lib/verifyFunnelCore'
import { cnicDigitsError, CNIC_PRIVACY_LINE } from '../lib/cnicStepCore'
import { tidyTitleSpacing } from '../lib/cleanTitle'

const DAY = 86_400_000
const read = (p: string) => readFileSync(p, 'utf8')

// Invented tutors: one before 1 Jan 2027 PKT, one after.
const OLD_SIGNUP = '2026-12-31T18:59:59.000Z' // 23:59:59 PKT on 31 Dec
const NEW_SIGNUP = '2026-12-31T19:00:00.000Z' // 00:00 PKT on 1 Jan 2027
const PAID = '2027-01-05T10:00:00.000Z'
const period = (over: Partial<DocPeriod> = {}): DocPeriod => ({
  paidAt: PAID,
  dueAt: docsDueAt(PAID, DEFAULT_DOCS_DUE_DAYS),
  uploadedAt: null,
  lockedAt: null,
  ...over,
})
const none = { present: false, rawStatus: 'none', reasonPresent: false } as const
const noDocs: TutorDocs = { cnic: { ...none }, photo: { ...none }, selfie: { ...none } }

// ── Cohorts ────────────────────────────────────────────────────────────────

test('cohort: from 1 Jan 2027 00:00 PKT only', () => {
  assert.equal(DOC_PERIOD_COHORT_START, NEW_SIGNUP)
  assert.equal(isDocPeriodCohort(OLD_SIGNUP), false)
  assert.equal(isDocPeriodCohort(NEW_SIGNUP), true)
  assert.equal(isDocPeriodCohort(null), false)
})

test('cohort: the CNIC number and photos are never asked before the fee for the new group; the old group keeps its split', () => {
  const ownerSplit = { ...DEFAULT_SPLIT, cnic_number: 'before', cnic_photos: 'before' } as typeof DEFAULT_SPLIT
  const oldT = splitForTutor(ownerSplit, OLD_SIGNUP)
  const newT = splitForTutor(ownerSplit, NEW_SIGNUP)
  assert.equal(oldT, ownerSplit)
  assert.equal(newT.cnic_number, 'after')
  assert.equal(newT.cnic_photos, 'after')
  // Everything else is the Owner's setting.
  for (const k of Object.keys(ownerSplit) as (keyof typeof ownerSplit)[])
    if (k !== 'cnic_number' && k !== 'cnic_photos') assert.equal(newT[k], ownerSplit[k])
})

// ── Badge on payment ───────────────────────────────────────────────────────

test('badge on payment: paid + Before-fee steps done = Verified with no documents', () => {
  assert.equal(tutorVerifiedBadgeOk(true, noDocs, true, period()), true)
  assert.equal(tutorVerifiedBadgeOk(false, noDocs, true, period()), false)
  // The old group without a period keeps today's rule.
  assert.equal(tutorVerifiedBadgeOk(true, noDocs, false, null), false)
})

test('the due date is stored as payment + N days (default 15)', () => {
  assert.equal(DEFAULT_DOCS_DUE_DAYS, 15)
  assert.equal(Date.parse(docsDueAt(PAID, 15)) - Date.parse(PAID), 15 * DAY)
  assert.equal(parseDocsDueDays(null), 15)
  assert.equal(parseDocsDueDays('abc'), 15)
  assert.equal(parseDocsDueDays('10'), 10)
})

// ── Reminders ──────────────────────────────────────────────────────────────

test('reminders: days 1, 3, 7, 11 then the "paused soon" one on day 14', () => {
  assert.deepEqual(reminderSchedule(15), [
    { day: 1, final: false },
    { day: 3, final: false },
    { day: 7, final: false },
    { day: 11, final: false },
    { day: 14, final: true },
  ])
  assert.equal(reminderText({ day: 1, final: false }), REMINDER_TEXT)
  assert.equal(reminderText({ day: 14, final: true }), FINAL_REMINDER_TEXT)
  assert.equal(REMINDER_TEXT, 'Upload your CNIC to keep your account active.')
  assert.equal(FINAL_REMINDER_TEXT, 'Your account will be paused soon. Upload your CNIC to keep it active.')
})

test('reminders: the latest due one only, never twice, never after upload or the due date', () => {
  const p = period()
  const at = (d: number) => Date.parse(PAID) + d * DAY + 60_000
  assert.equal(reminderDue(p, [], Date.parse(PAID) + 1000), null)
  assert.deepEqual(reminderDue(p, [], at(1)), { day: 1, final: false })
  assert.equal(reminderDue(p, [1], at(2)), null)
  assert.deepEqual(reminderDue(p, [1], at(3)), { day: 3, final: false })
  // A pause in the job: only the latest is sent, never a pile.
  assert.deepEqual(reminderDue(p, [1], at(12)), { day: 11, final: false })
  assert.deepEqual(reminderDue(p, [1, 3, 7, 11], at(14)), { day: 14, final: true })
  assert.equal(reminderDue(p, [14], at(14.5)), null)
  assert.equal(reminderDue(p, [], at(16)), null)
  assert.equal(reminderDue(period({ uploadedAt: '2027-01-06T00:00:00.000Z' }), [], at(7)), null)
})

test('the tutor never sees days, a date or an amount', () => {
  for (const s of [REMINDER_TEXT, FINAL_REMINDER_TEXT, PAUSED_TEXT, NOT_AVAILABLE_TEXT, VERIFY_SHEET_TITLE, VERIFY_SHEET_TEXT, VERIFY_NOW])
    assert.doesNotMatch(s, /\d|\bdays?\b|\bdate\b|\bRs\b|rupee/i, s)
  // The email/in-app reminder sources carry no countdown either.
  const tpl = read('lib/notify/templates.ts')
  const block = tpl.slice(tpl.indexOf('documents_due'), tpl.indexOf('documents_due') + 1500)
  assert.doesNotMatch(block, /days left|due date|\bRs\b/i)
  // No SMS for the reminders.
  assert.doesNotMatch(read('lib/docPeriod.ts'), /sendSms|smsLog/)
})

// ── Lock at the due date, instant unlock ───────────────────────────────────

test('lock at the due date', () => {
  const p = period()
  const due = Date.parse(p.dueAt)
  assert.equal(lockDue(p, due - 1), false)
  assert.equal(lockDue(p, due), true)
  assert.equal(lockDue(period({ uploadedAt: PAID }), due + DAY), false)
  assert.equal(lockDue(period({ lockedAt: p.dueAt }), due + DAY), false) // already locked
  const locked = period({ lockedAt: p.dueAt })
  assert.equal(docsLocked(locked), true)
  assert.equal(periodBlocksBadge(locked), true)
  assert.equal(periodBlocksListing(locked), true)
  assert.equal(tutorVerifiedBadgeOk(true, noDocs, true, locked), false)
  assert.equal(notVerifiedReason(true, noDocs, true, locked), 'docs_paused')
})

test('instant unlock on upload (number + front + back)', () => {
  assert.equal(cnicUploadsComplete({ number: true, front: true, back: false }), false)
  assert.equal(cnicUploadsComplete({ number: true, front: true, back: true }), true)
  const unlocked = period({ lockedAt: '2027-01-20T10:00:00.000Z', uploadedAt: '2027-01-22T10:00:00.000Z' })
  assert.equal(docsLocked(unlocked), false)
  assert.equal(tutorVerifiedBadgeOk(true, noDocs, true, unlocked), true)
  // The upload paths call the sync that clears the lock at once.
  for (const f of ['app/api/documents/upload/route.ts', 'app/api/identity/route.ts']) assert.match(read(f), /syncDocPeriod/, f)
  assert.match(read('lib/docPeriod.ts'), /locked_at:\s*null/)
})

test('reject flow: a rejection after upload follows the existing rule and never re-locks', () => {
  const uploaded = period({ uploadedAt: '2027-01-08T10:00:00.000Z' })
  const rejected: TutorDocs = { ...noDocs, cnic: { present: true, rawStatus: 'rejected', reasonPresent: true } }
  assert.equal(docsLocked(uploaded), false)
  assert.equal(lockDue(uploaded, Date.parse(uploaded.dueAt) + 30 * DAY), false)
  // The badge goes the old way (CNIC rejected), not the document pause.
  assert.equal(tutorVerifiedBadgeOk(true, rejected, true, uploaded), false)
  assert.equal(notVerifiedReason(true, rejected, true, uploaded), 'cnic_rejected')
})

// ── Google / sitemap / Browse ──────────────────────────────────────────────

test('noindex until all three are uploaded; hidden while locked; the old group unaffected', () => {
  assert.equal(periodBlocksIndex(null), false)
  assert.equal(periodBlocksIndex(period()), true)
  assert.equal(periodBlocksIndex(period({ uploadedAt: PAID })), false)
  assert.equal(periodBlocksListing(period()), false) // due, not locked: listed
  const sql = read('supabase/migrations/262_pr42_document_period.sql')
  for (const fn of ['listed_tutor_slugs', 'tutor_directory', 'tutor_visible_profiles']) assert.match(sql, new RegExp(fn), fn)
  assert.match(read('lib/seo/indexable.ts'), /periodBlocksIndex|docPeriod/)
  assert.match(read('lib/tutorListingStatus.ts'), /docsLocked/)
})

test('parents see "This tutor is not available right now." on a locked profile', () => {
  assert.equal(NOT_AVAILABLE_TEXT, 'This tutor is not available right now.')
  assert.match(read('app/(site)/tutor/[slug]/profile.tsx'), /NOT_AVAILABLE_TEXT/)
})

// ── No extension possible ──────────────────────────────────────────────────

test('no extension or reset: the DB refuses changes to the due date and deletes; no route writes due_at after creation', () => {
  const sql = read('supabase/migrations/262_pr42_document_period.sql')
  assert.match(sql, /guard_tutor_document_period/)
  assert.match(sql, /never deleted/)
  assert.match(sql, /can never be changed, extended or reset/)
  assert.match(sql, /due_at/)
  const lib = read('lib/docPeriod.ts')
  // due_at is written only by the insert in startDocPeriod (ignore duplicates).
  const writes = lib.match(/due_at\s*:/g) ?? []
  assert.equal(writes.length, 1, 'due_at written once (the insert)')
  assert.doesNotMatch(lib, /extend|reset/i)
  assert.equal(existsSync('app/api/admin/tutors/docs-extend'), false)
})

test('the Owner setting is Owner only and audited', () => {
  const route = read('app/api/admin/settings/docs-due/route.ts')
  assert.match(route, /refuseUnlessOwner/)
  assert.match(read('lib/docPeriod.ts'), /settings\.docs_due_days/)
})

// ── Staff ──────────────────────────────────────────────────────────────────

test('staff labels and tags', () => {
  const now = Date.parse(PAID) + 12 * DAY
  assert.equal(daysLeft(period(), now), 3)
  assert.equal(periodStaffLabel(period(), now), 'Documents due (3 days left)')
  assert.equal(periodStaffLabel(period({ lockedAt: PAID }), now), 'Paused: documents missing')
  assert.equal(periodStaffLabel(period({ uploadedAt: PAID }), now), null)
  assert.deepEqual(periodTags(period()), [DOCS_DUE_TAG])
  assert.deepEqual(periodTags(period({ lockedAt: PAID })), [DOCS_PAUSED_TAG])
  assert.equal(docsDueSoon(period(), now), true)
  assert.equal(docsDueSoon(period(), Date.parse(PAID) + 5 * DAY), false)
  assert.match(FU_CNIC_DUE_DEFAULT, /^Assalam o Alaikum \{first_name\}, please upload your CNIC on TutorMint to keep your account active:/)
})

// ── Apply sheet and return after payment ───────────────────────────────────

test('apply sheet: the words, no amount, Verify now to the payment-choice page', () => {
  assert.equal(VERIFY_SHEET_TITLE, 'Sorry! Your profile is not verified yet.') // PR-45 Part D
  assert.equal(VERIFY_SHEET_TEXT, 'Verified tutors can apply to tuitions and get the green badge.')
  assert.equal(VERIFY_NOW, 'Verify now')
  const gate = read('lib/gate.ts')
  const tvStart = gate.indexOf("case 'tutor_verify':")
  const tv = gate.slice(tvStart, gate.indexOf("case 'tutor_apply_quota':", tvStart))
  assert.match(tv, /VERIFY_SHEET_TITLE/)
  assert.match(tv, /\/pay\/choose\?plan=verified/)
  assert.doesNotMatch(tv, /plan:\s|price|Rs /)
  const sheet = read('components/upgrade/VerifyAccountSheet.tsx')
  assert.doesNotMatch(sheet, /\.price|price_pkr|\bRs\.?\s?\d|\b199\b/)
  assert.match(read('components/tutor/VerifyBadgeControl.tsx'), /showGate|VerifyAccount/)
})

test('return after payment: back to the same tuition, Apply continues / the number is revealed', () => {
  const path = '/tuitions/lahore/o-level-maths-tutor-tm-12345'
  setVerifyIntent({ path, action: 'apply' })
  assert.deepEqual(takeVerifyIntent(), { path, action: 'apply' })
  assert.equal(takeVerifyIntent(), null)
  assert.equal(intentReturnPath({ path, action: 'apply' }), path)
  const rev = intentReturnPath({ path, action: 'number' })
  assert.equal(rev, `${path}?reveal=1`)
  assert.equal(paymentReturnTo('verified', rev), rev)
  const back = afterFeeReturnPath(rev, 'paid')!
  const u = new URL(back, 'https://x.test')
  assert.equal(u.pathname, path)
  assert.equal(u.searchParams.get('paid'), '1')
  assert.equal(u.searchParams.get('reveal'), '1')
  const backApply = new URL(afterFeeReturnPath(path, 'paid')!, 'https://x.test')
  assert.equal(backApply.searchParams.get('apply'), '1')
  assert.equal(backApply.searchParams.get('paid'), '1')
  assert.match(read('app/(site)/tuitions/[city]/[slug]/ApplyPanel.tsx'), /autoApply/)
  assert.match(read('components/ViewNumberLink.tsx'), /REVEAL_PARAM|reveal/)
})

test('dashboard: the green fee box is gone; "N tuitions in <City> are waiting for you"', () => {
  assert.equal(tuitionsWaitingTitle({ total: 12, city: 'Lahore', level: 2, fallback: null }), '12 tuitions in Lahore are waiting for you')
  assert.equal(tuitionsWaitingTitle({ total: 1, city: 'Lahore', level: 1, fallback: null }), '1 tuition in Lahore is waiting for you')
  assert.equal(tuitionsWaitingTitle({ total: 4, city: 'Okara', level: 3, fallback: 'No tuitions in Okara yet — 4 in nearby cities' }), 'No tuitions in Okara yet — 4 in nearby cities')
  assert.doesNotMatch(read('components/tutor/NextStepCard.tsx'), /Pay the Verification Fee/)
})

test('verify funnel: tapped → shown → Verify now → paid, each tutor once', () => {
  const since = Date.parse('2027-01-10T00:00:00.000Z')
  const now = since + DAY
  const at = (h: number) => new Date(since + h * 3_600_000).toISOString()
  const f = verifyFunnel(
    [
      { userId: 'a', event: 'verify_sheet_tap', at: at(1) },
      { userId: 'a', event: 'verify_sheet_tap', at: at(2) },
      { userId: 'a', event: 'verify_sheet_shown', at: at(1) },
      { userId: 'a', event: 'verify_sheet_verify_now', at: at(1) },
      { userId: 'b', event: 'verify_sheet_tap', at: at(3) },
      { userId: 'b', event: 'verify_sheet_shown', at: at(3) },
      { userId: 'b', event: 'verify_sheet_verify_now', at: at(3) },
      { userId: 'c', event: 'verify_sheet_tap', at: new Date(since - DAY).toISOString() },
    ],
    new Map([['a', at(5)], ['b', at(2)]]),
    since,
    now,
  )
  assert.deepEqual(f, { tapped: 2, shown: 2, verifyNow: 2, paid: 1 })
})

// ── CNIC step ──────────────────────────────────────────────────────────────

test('CNIC step: privacy line, 13 digits, Urdu digits allowed', () => {
  assert.equal(CNIC_PRIVACY_LINE, 'Your CNIC number is private. Only TutorMint staff see it, never parents. It keeps fake accounts off TutorMint.')
  assert.equal(cnicDigitsError('35202-1234567-1'), null)
  assert.equal(cnicDigitsError(''), null)
  assert.match(cnicDigitsError('35202-12345')!, /13 digits/)
  assert.equal(cnicDigitsError('۳۵۲۰۲۱۲۳۴۵۶۷۱'), null)
  const cap = read('components/identity/CnicCapture.tsx')
  assert.match(cap, /inputMode="numeric"|inputMode='numeric'|inputMode: 'numeric'/)
  assert.match(cap, /SCAN_FROM_PHOTO/)
  assert.match(cap, /PRIVACY_HREF/)
})

// ── Where unpaid tutors stopped ────────────────────────────────────────────

test('drop-off report: step order, unpaid only, counts and %', () => {
  assert.equal(dropoffStep('area'), 'city')
  assert.equal(dropoffStep('level'), 'subjects')
  assert.equal(dropoffStep(null), 'fee_screen')
  const now = Date.parse('2027-01-10T12:00:00.000Z')
  const r = dropoffReport(
    [
      { signedUpAt: '2027-01-10T08:00:00.000Z', feePaid: false, stop: 'mobile' },
      { signedUpAt: '2027-01-09T08:00:00.000Z', feePaid: false, stop: 'mobile' },
      { signedUpAt: '2027-01-08T08:00:00.000Z', feePaid: false, stop: 'fee_screen' },
      { signedUpAt: '2027-01-08T08:00:00.000Z', feePaid: true, stop: 'fee_screen' },
      { signedUpAt: '2026-12-01T08:00:00.000Z', feePaid: false, stop: 'city' },
    ],
    'last7',
    now,
  )
  assert.equal(r.total, 3)
  assert.deepEqual(r.rows.map((x) => x.key), DROPOFF_STEPS.map((s) => s.key))
  assert.equal(r.rows.find((x) => x.key === 'mobile')!.count, 2)
  assert.equal(r.rows.find((x) => x.key === 'mobile')!.pct, 67)
  assert.equal(r.rows.find((x) => x.key === 'city')!.count, 0)
  assert.equal(dropoffReport([], 'today', now).total, 0)
})

// ── Terms and tidy level names ─────────────────────────────────────────────

test('Terms sentence and FAQ agree', () => {
  assert.equal(TERMS_DOCUMENTS_SENTENCE, 'Verified tutors must submit their identity documents. Accounts without them may be paused until they are uploaded.')
  assert.match(read('app/(site)/terms/page.tsx'), /TERMS_DOCUMENTS_SENTENCE/)
  assert.match(read('lib/faqContent.ts'), /TERMS_DOCUMENTS_SENTENCE|Verified tutors must submit their identity documents/)
})

test('level names display tidy; slugs untouched', () => {
  assert.equal(tidyTitleSpacing('FA ( Part I & Part II)'), 'FA (Part I & Part II)')
  assert.match(read('lib/taxonomyBuild.ts'), /tidyTitleSpacing/)
  const sql = read('supabase/migrations/263_pr42_tidy_level_names.sql')
  assert.doesNotMatch(sql, /set\s+slug/i)
})
