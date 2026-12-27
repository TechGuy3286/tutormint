// scripts/test-pr35.ts — PR-35: Owner-only Tutor onboarding settings (Before /
// After fee per step), what depends on them (badge, Google, stages, Phase 2
// card), the payment disclaimer, the status image fix and the ledger
// year-average fix. Pure rules + source scans; no database, invented data only.
//
//   npx tsx --test scripts/test-pr35.ts

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import sharp from 'sharp'

import {
  DEFAULT_SPLIT,
  PR26_SPLIT,
  SETTING_ROWS,
  SWITCH_KEYS,
  parseSplit,
  previewCounts,
  previewMessage,
  requiredItemKeys,
  serialiseSplit,
  splitChanges,
  splitFromInput,
  type OnboardingSplit,
} from '../lib/onboardingSettingsCore'
import { NEW_FLOW_ORDER, firstMissingStep, missingSteps, nextMissingAfter, onboardingStepsComplete, type FlowFacts } from '../lib/tutorFlow'
import { beforeFeeStatus, phaseTwoItems, tutorCompletion } from '../lib/profileRequired'
import { tutorVerifiedBadgeOk, type DocState as BadgeDoc, type TutorDocs } from '../lib/badgeRule'
import { tutorProfileIndexable } from '../lib/seo/indexable'
import { paidNudges, pipelineStage } from '../lib/tutorPipelineCore'
import { phaseTwoHref, phaseTwoTitle, showPhaseTwo } from '../lib/onboarding/phaseTwoCore'
import { OWNER_ONLY_SCREENS, SCREEN_ACCESS, roleSatisfies, type AdminRole } from '../lib/adminAccessCore'
import { STATUS_IMAGE_FAILED, statusImageEligible, socialEligible, type SocialEligibilityFacts } from '../lib/social/eligibilityCore'
import { silhouetteDataUri } from '../lib/social/avatars'
import { renderSocialBanner, type BannerTutor } from '../app/api/admin/social/image/render'
import { planBadgeNames } from '../lib/social/statusPlanCore'
import {
  MEMBER_PAYMENTS_CLAUSE,
  MEMBER_PAYMENTS_FAQ_Q,
  PARENT_PAYMENT_NOTE,
  TUTOR_PAYMENT_NOTE,
  VERIFIED_MEANING_LINE,
} from '../lib/paymentDisclaimerCore'
import { FAQ_ITEMS } from '../lib/faqContent'
import { averageMonths } from '../lib/ledgerCore'

const src = (p: string) => readFileSync(p, 'utf8')
/** Source without comments, so a rule cannot pass on a comment. */
const code = (p: string) => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

const empty: FlowFacts = {
  fullName: 'A Tutor', gender: null, city: null, area: null, avatarUrl: null, headline: null, bio: null,
  experienceYears: null, hourlyRate: null, jobTypes: [], degreesCount: 0, degreeDocCount: 0, degrees: [],
  cnicNumber: null, cnicImagePath: null, subjectCount: 0, selfieDone: false, availabilityCount: 0,
  phoneVerified: false, whatsapp: null, feePaid: false, noDegreeYet: false, isSeed: false, isTeamAccount: false,
  isBanned: false, isSuspended: false, underReview: false, verificationStatus: null, imported: false, claimedAt: null,
}
/** Every DEFAULT Before-fee step done (locked + WhatsApp + CNIC number), nothing else. */
const beforeOnly: FlowFacts = {
  ...empty, gender: 'female', city: 'Lahore', area: 'DHA', subjectCount: 2,
  phoneVerified: true, whatsapp: '03000000000', cnicNumber: '0000000000000',
}
const noApprovals = { cnicPhotosApproved: false, photoApproved: false, selfieApproved: false, rejected: false }

// ── A: the settings ─────────────────────────────────────────────────────────

test('A: defaults — WhatsApp and CNIC number Before fee, everything else After fee', () => {
  const before = SWITCH_KEYS.filter((k) => DEFAULT_SPLIT[k] === 'before')
  assert.deepEqual(before, ['whatsapp', 'cnic_number'])
  for (const k of ['cnic_photos', 'degree', 'jobtype', 'experience', 'fee', 'availability', 'photo', 'selfie', 'tagline'] as const) {
    assert.equal(DEFAULT_SPLIT[k], 'after', k)
  }
  // Locked rows have no switch: Gender, City + areas, Levels + subjects (Before), mobile at sign-up.
  const locked = SETTING_ROWS.filter((r) => r.kind === 'locked')
  assert.ok(locked.some((r) => /Gender/.test(r.label)) && locked.some((r) => /City/.test(r.label)) && locked.some((r) => /subjects/i.test(r.label)))
  for (const k of ['gender', 'city', 'area', 'subjects', 'mobile']) assert.ok(requiredItemKeys(DEFAULT_SPLIT).has(k), k)
})

test('A: the stored value is read safely; a bad request is refused', () => {
  assert.equal(parseSplit(null), DEFAULT_SPLIT)
  assert.equal(parseSplit('not json'), DEFAULT_SPLIT)
  const s = parseSplit(JSON.stringify({ phases: { cnic_photos: 'before', nonsense: 'before', fee: 'sideways' } }))
  assert.equal(s.cnic_photos, 'before')
  assert.equal(s.fee, DEFAULT_SPLIT.fee)
  assert.deepEqual(parseSplit(serialiseSplit(PR26_SPLIT)), PR26_SPLIT)
  assert.equal(splitFromInput({ gender: 'after' }), null, 'a locked step has no switch')
  assert.equal(splitFromInput({ fee: 'maybe' }), null)
  assert.deepEqual(splitChanges(DEFAULT_SPLIT, { ...DEFAULT_SPLIT, photo: 'before' }).map((c) => [c.key, c.from, c.to]), [['photo', 'after', 'before']])
})

test('A: the preview counts stuck tutors who reach the fee sooner / later', () => {
  const stuck = [
    { ...beforeOnly, cnicNumber: null }, // needs the CNIC number either way
    { ...beforeOnly, jobTypes: [] }, // PR-26 needed job type; the defaults do not
  ]
  const p = previewCounts(stuck, (f, split) => missingSteps(f, split, NEW_FLOW_ORDER).length, PR26_SPLIT, DEFAULT_SPLIT)
  assert.ok(p.sooner >= 1 && p.later === 0, JSON.stringify(p))
  assert.match(previewMessage(3, 0), /^3 tutors currently stuck in onboarding would reach the fee screen sooner/)
  assert.match(previewMessage(0, 1), /1 tutor currently stuck in onboarding would reach the fee screen later/)
})

test('A: Owner only — screen, page, route, database', () => {
  assert.ok(OWNER_ONLY_SCREENS.has('onboardingSettings'))
  assert.deepEqual(SCREEN_ACCESS.onboardingSettings, [])
  assert.match(code('app/admin/settings/tutor-onboarding/page.tsx'), /requireOwnerOnly\(/)
  const route = code('app/api/admin/settings/tutor-onboarding/route.ts')
  assert.match(route, /refuseUnlessOwner\(/)
  const save = code('lib/onboardingSettings.ts')
  assert.match(save, /'settings\.tutor_onboarding'/, 'every change is audited')
  const sql = src('supabase/migrations/258_pr35_tutor_onboarding_settings.sql')
  assert.match(sql, /as restrictive/i)
  assert.match(sql, /onboarding\.tutor_steps/)
  assert.ok(!/insert into (public\.)?app_settings/i.test(sql), 'the migration never writes a setting — the defaults stay for the Owner')
})

test('A: resume goes to the next Before-fee step, or straight to the fee screen', () => {
  assert.equal(firstMissingStep(beforeOnly, DEFAULT_SPLIT, NEW_FLOW_ORDER), 'verify', 'all Before-fee steps done → the fee')
  assert.equal(onboardingStepsComplete(beforeOnly, DEFAULT_SPLIT), true)
  assert.equal(firstMissingStep({ ...beforeOnly, cnicNumber: null }, DEFAULT_SPLIT, NEW_FLOW_ORDER), 'cnic_number')
  // A step moved to Before fee holds the tutor back again.
  const photosBefore: OnboardingSplit = { ...DEFAULT_SPLIT, cnic_photos: 'before' }
  assert.equal(firstMissingStep(beforeOnly, photosBefore, NEW_FLOW_ORDER), 'cnic_photos')
  // Walking forward never stops on an After-fee step.
  assert.equal(nextMissingAfter({ ...beforeOnly, whatsapp: null }, 'subjects', DEFAULT_SPLIT, NEW_FLOW_ORDER), 'contact')
  assert.equal(nextMissingAfter(beforeOnly, 'subjects', DEFAULT_SPLIT, NEW_FLOW_ORDER), 'verify')
})

test('A: one source decides — no hard-coded required/optional lists left', () => {
  assert.ok(!/REQUIRED_ITEM_KEYS/.test(code('lib/profileRequired.ts')))
  assert.ok(!/OPTIONAL_STEPS\s*=/.test(code('lib/tutorFlow.ts')))
  assert.ok(src('package.json').includes('"check:onboarding"'))
})

// ── B: what depends on the settings ─────────────────────────────────────────

const doc = (rawStatus: BadgeDoc['rawStatus']): BadgeDoc => ({ present: rawStatus !== 'none', rawStatus, reasonPresent: false })
const docs = (cnic: BadgeDoc, photo: BadgeDoc = doc('none')): TutorDocs => ({ cnic, photo, selfie: doc('none') })

test('B.1/B.2: badge and Google = fee paid + every Before-fee step done', () => {
  const st = beforeFeeStatus(beforeOnly, noApprovals, DEFAULT_SPLIT)
  assert.deepEqual(st, { done: true, missing: [] }, 'CNIC photos are not needed while After fee')
  assert.equal(tutorVerifiedBadgeOk(true, docs(doc('none')), st.done), true)
  assert.equal(tutorVerifiedBadgeOk(false, docs(doc('none')), true), false, 'the fee is always needed')
  assert.equal(tutorVerifiedBadgeOk(true, docs(doc('rejected')), true), false, 'a rejected document pauses the badge')
  assert.equal(tutorVerifiedBadgeOk(true, docs(doc('none'), doc('rejected')), true), false)
  assert.equal(tutorVerifiedBadgeOk(true, docs(doc('approved')), false), true, 'nobody who has the badge today loses it')
  // A document set to Before fee counts only once staff approve it.
  const photosBefore: OnboardingSplit = { ...DEFAULT_SPLIT, cnic_photos: 'before' }
  const uploaded = { ...beforeOnly, cnicImagePath: 'x' }
  assert.equal(beforeFeeStatus(uploaded, noApprovals, photosBefore).done, false)
  assert.equal(beforeFeeStatus(uploaded, { ...noApprovals, cnicPhotosApproved: true }, photosBefore).done, true)
  assert.equal(beforeFeeStatus(beforeOnly, { ...noApprovals, rejected: true }, DEFAULT_SPLIT).done, false)
  // Google follows the badge.
  assert.equal(tutorProfileIndexable({ feePaid: true, cnicApproved: false, profilePicApproved: false, beforeFeeDone: true }), true)
  assert.equal(tutorProfileIndexable({ feePaid: true, cnicApproved: false, profilePicApproved: false, beforeFeeDone: false }), false)
  assert.equal(tutorProfileIndexable({ feePaid: false, cnicApproved: true, profilePicApproved: false, beforeFeeDone: true }), false)
  // The SQL mirrors read the same stored flag.
  const sql = src('supabase/migrations/258_pr35_tutor_onboarding_settings.sql')
  assert.match(sql, /tutor_onboarding_state/)
  assert.match(sql, /before_fee_done/)
})

test('B.3: stages — a paid tutor is Paid; Waiting means documents uploaded and waiting', () => {
  const base = { cnic: 'none', photo: 'none', selfie: 'none', completion: 40, split: DEFAULT_SPLIT } as const
  assert.equal(pipelineStage({ ...base, feePaid: true, cnicNumber: false }), 'paid', 'missing only After-fee items → never Documents missing')
  assert.equal(pipelineStage({ ...base, feePaid: false, cnicNumber: false }), 'missing', 'no CNIC number (Before fee)')
  assert.equal(pipelineStage({ ...base, feePaid: false, cnicNumber: true }), 'approved', 'CNIC photos After fee → ready for the fee')
  // PR-37: an unpaid tutor's upload is reviewed after payment — the fee is next.
  assert.equal(pipelineStage({ ...base, cnic: 'waiting', feePaid: false, cnicNumber: true }), 'approved', 'uploaded, reviewed after payment')
  assert.equal(pipelineStage({ ...base, photo: 'waiting', feePaid: false, cnicNumber: true }), 'approved', 'an After-fee photo waiting is not a stage')
  assert.equal(pipelineStage({ ...base, photo: 'waiting', feePaid: false, cnicNumber: true, split: { ...DEFAULT_SPLIT, photo: 'before' } }), 'approved')
  assert.equal(pipelineStage({ ...base, cnic: 'none', feePaid: false, cnicNumber: true, split: PR26_SPLIT }), 'missing', 'CNIC photos Before fee')
})

test('B.4: paid tutors see After-fee gaps as nudges', () => {
  assert.deepEqual(paidNudges(['photo', 'degree', 'unknown']), ['No photo', 'No degree'])
  assert.deepEqual(paidNudges(null), [])
  assert.match(code('components/admin/PipelineActions.tsx'), /data-paid-nudge/)
})

test('B.5: duplicate and re-sign-up checks are unchanged', () => {
  assert.match(src('lib/peopleDirectoryCore.ts'), /cnic: 'strong', mobile: 'strong'/)
})

test('B.6/B.7: the Phase 2 card and the completion %', () => {
  const paid = { ...beforeOnly, feePaid: true }
  const items = phaseTwoItems(paid, DEFAULT_SPLIT)
  assert.ok(items.length > 0 && items.every((i) => !i.done))
  assert.ok(items.some((i) => i.key === 'photo') && items.some((i) => i.key === 'degree'))
  assert.equal(phaseTwoTitle(62), 'Complete your profile: 62%')
  assert.equal(phaseTwoHref('photo'), '/tutor/complete-profile?step=photo&only=1')
  assert.equal(showPhaseTwo(true, 100, 0), false, 'gone at 100%')
  assert.equal(showPhaseTwo(true, 80, 2), true)
  assert.equal(showPhaseTwo(false, 80, 2), false)
  // Every step on both sides counts; the intro video and email never do.
  const keys = tutorCompletion(paid).items.map((i) => i.key)
  for (const k of ['whatsapp', 'cnic_number', 'cnic_photos', 'degree', 'experience', 'fee', 'availability', 'photo', 'tagline']) assert.ok(keys.includes(k), k)
  assert.ok(!keys.includes('video') && !keys.includes('email'))
  const more = tutorCompletion({ ...paid, avatarUrl: 'x' }).percent
  assert.ok(more > tutorCompletion(paid).percent, 'finishing an item raises the %')
  assert.match(code('app/(site)/tutor/dashboard/page.tsx'), /<PhaseTwoCard/)
})

test('B.8: the Verified badge pop-up says what Verified means', () => {
  assert.equal(VERIFIED_MEANING_LINE, 'Verified means the tutor paid the Verification Fee and gave their CNIC number. It is not a guarantee of service.')
  assert.match(code('components/tutor/VerifyBenefitsDialog.tsx'), /\{VERIFIED_MEANING_LINE\}/)
  assert.match(code('components/badges/BadgeRow.tsx'), /Verified: VERIFIED_MEANING_LINE/)
})

// ── C: payment disclaimer ──────────────────────────────────────────────────

test('C: Terms clause, FAQ question (in the JSON-LD), notes on the right screens only', () => {
  assert.match(MEMBER_PAYMENTS_CLAUSE, /^TutorMint is an open platform that connects tutors and parents\./)
  assert.match(code('app/(site)/terms/page.tsx'), /\{MEMBER_PAYMENTS_CLAUSE\}/)
  assert.match(code('app/(site)/terms/page.tsx'), /\{NON_REFUNDABLE_NOTICE\}/, 'the no-refund wording stays')
  const item = FAQ_ITEMS.find((i) => i.q === MEMBER_PAYMENTS_FAQ_Q)
  assert.ok(item, 'the FAQ has the question')
  assert.ok(item!.links?.some((l) => l.href.startsWith('/terms')), 'it links to Terms')
  assert.match(code('app/(site)/faq/page.tsx'), /faqJsonLd\(FAQ_ITEMS\)/, 'the JSON-LD reads the same list')
  assert.equal(PARENT_PAYMENT_NOTE, 'Payments are made directly between you and the tutor. TutorMint does not guarantee them.')
  assert.equal(TUTOR_PAYMENT_NOTE, 'Payments are made directly between you and the parent. TutorMint does not guarantee them.')
  assert.match(code('app/(site)/tutor/[slug]/ProfileActions.tsx'), /<PaymentNote side="parent"/)
  assert.match(code('app/(site)/parent/dashboard/job/[jobId]/ApplicantList.tsx'), /<PaymentNote side="parent"/)
  assert.match(code('app/(site)/parent/dashboard/DemoInbox.tsx'), /<PaymentNote side=\{role\}/)
  assert.match(code('components/tutor/MyApplicationsSection.tsx'), /<PaymentNote side="tutor"/)
  for (const p of ['app/(site)/login', 'app/(site)/register']) {
    const files = readdirDeep(p)
    for (const f of files) assert.ok(!/PaymentNote|does not guarantee/.test(src(f)), `no disclaimer on ${f}`)
  }
})

function readdirDeep(dir: string): string[] {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require('node:fs') as typeof import('node:fs')
  const out: string[] = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = `${dir}/${e.name}`
    if (e.isDirectory()) out.push(...readdirDeep(p))
    else if (/\.tsx?$/.test(e.name)) out.push(p)
  }
  return out
}

// ── D: status image ─────────────────────────────────────────────────────────

const facts: SocialEligibilityFacts = { role: 'tutor', feePaid: true, cnicApproved: false, photoApproved: false }

test('D: a Verified tutor with no photo gets a status image (the badge rule, not the post rule)', () => {
  assert.equal(socialEligible(facts), false, 'social posts still need the approved photo')
  assert.equal(statusImageEligible(facts, true), true, 'no photo → still a status image')
  assert.equal(statusImageEligible(facts, false), false, 'no badge → no image')
  assert.equal(statusImageEligible({ ...facts, suspended: true }, true), false)
  assert.equal(statusImageEligible({ ...facts, isTest: true }, true), false)
  const lib = code('lib/social/statusImage.ts')
  assert.match(lib, /statusImageEligible\(post\.facts, badgeOk\)/)
  assert.ok(!/if \(!post\.eligible\)/.test(lib), 'the post rule no longer decides')
})

test('D: Owner, Project Manager and Backend Support download it; others 403', () => {
  const allowed: AdminRole[] = ['owner', 'partner', 'backend_support']
  const refused: AdminRole[] = ['admin', 'operations', 'tuitions_staff', 'supervisor']
  for (const r of allowed) assert.equal(roleSatisfies(r, SCREEN_ACCESS.statusImage), true, r)
  for (const r of refused) assert.equal(roleSatisfies(r, SCREEN_ACCESS.statusImage), false, r)
  const route = code('app/api/admin/social/status-image/route.tsx')
  assert.match(route, /roleSatisfies\(actor\.adminRole, SCREEN_ACCESS\.statusImage\)\) return new Response\('Not allowed\.', \{ status: 403 \}\)/)
  assert.match(route, /new Response\('Sign in\.', \{ status: 401 \}\)/)
})

test('D: a failure is a plain message; the log holds the technical cause only', () => {
  assert.equal(STATUS_IMAGE_FAILED, 'The image could not be made. Please try again.')
  const route = code('app/api/admin/social/status-image/route.tsx')
  assert.match(route, /new Response\(STATUS_IMAGE_FAILED, \{ status: 500 \}\)/)
  const lib = code('lib/social/statusImage.ts')
  const log = lib.slice(lib.indexOf("console.error('[status-image]"), lib.indexOf("console.error('[status-image]") + 120)
  assert.ok(!/name|phone|full_name|slug/.test(log.replace('e.name', '')), 'no personal detail in the log line')
  assert.match(code('components/admin/SendStatusImageButton.tsx'), /STATUS_IMAGE_FAILED/)
})

const tutor: BannerTutor = {
  id: '00000000-0000-4000-8000-000000000035', slug: 'invented-tutor', full_name: 'Invented Tutor', headline: null,
  city: 'Lahore', area: null, rating_avg: 0, rating_count: 0, avatar_url: null, experience_years: 3,
  teaching_mode: 'Home Tutor', gender: 'female',
}
async function draw(avatar: string) {
  const qr = await sharp({ create: { width: 32, height: 32, channels: 3, background: { r: 0, g: 0, b: 0 } } }).png().toBuffer()
  const res = renderSocialBanner({
    tutor: { ...tutor, avatar_url: avatar },
    badges: planBadgeNames('verified'),
    subjects: ['Matric Mathematics'],
    format: 'story',
    template: 'verified',
    qrDataUri: `data:image/png;base64,${qr.toString('base64')}`,
    profileUrl: 'https://www.tutormint.org/tutor/invented-tutor',
    headline: '',
    verified: true,
    statusPlan: 'verified',
  })
  const buf = Buffer.from(await res.arrayBuffer())
  const meta = await sharp(buf).metadata()
  return { bytes: buf.length, format: meta.format, width: meta.width }
}

test('D: the image draws with a photo and without one (the default picture)', async () => {
  const photo = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 200, g: 120, b: 80 } } }).png().toBuffer()
  const withPhoto = await draw(`data:image/png;base64,${photo.toString('base64')}`)
  assert.equal(withPhoto.format, 'png')
  assert.ok(withPhoto.bytes > 1000)
  for (const g of ['female', 'male', null]) {
    const without = await draw(silhouetteDataUri(g))
    assert.equal(without.format, 'png', `no photo (${g ?? 'unknown'})`)
    assert.ok(without.bytes > 1000)
  }
})

// ── E: ledger year average ─────────────────────────────────────────────────

test('E: per-month averages count from the first month with an entry', () => {
  const e = (date: string) => ({ date, voided: false }) as never
  assert.equal(averageMonths([e('2026-08-03'), e('2026-12-01')], { from: '2026-01-01', to: '2026-12-31' } as never), 5)
  assert.equal(averageMonths([e('2026-01-05')], { from: '2026-01-01', to: '2026-12-31' } as never), 12)
  assert.equal(averageMonths([], { from: '2026-01-01', to: '2026-12-31' } as never), 12)
})
