// scripts/test-pr36.ts — npm run test:pr36
//
// PR-36: admin status labels follow the Tutor onboarding settings — the same
// rules as the public Verified badge — and the Roman-Urdu FAQ badge answer.
// Pure logic + source scans; nothing touches a database.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

import { DEFAULT_SPLIT, type OnboardingSplit } from '../lib/onboardingSettingsCore'
import type { CardDocState, CardStatuses } from '../lib/tutorDocQueueCore'
import {
  adminNotVerifiedReason,
  adminTutorVerified,
  docFilterCounts,
  DOC_FILTERS,
  docSummary,
  tutorDocKind,
} from '../lib/tutorDocSummaryCore'
import { documentsFact, tutorStatusFact } from '../lib/memberPageCore'
import { tutorVerifiedBadgeOk, type TutorDocs } from '../lib/badgeRule'
import { docsReadyForReview, missingDocs, pipelineStage, type DocState } from '../lib/tutorPipelineCore'
import { pipeCardFrom, pipeDocsOf, readyForReviewFrom } from '../lib/tutorPipelineCardCore'
import { cardReadyForReview } from '../lib/pipelineRowUpdateCore'
import { docFactsFrom } from '../lib/tutorFollowUpCore'
import { closestMissing, closestStage } from '../lib/closestToPayCore'
import { docOverall } from '../lib/feePayersCore'
import { FAQ_GROUPS } from '../lib/faqContent'
import { faqJsonLd } from '../lib/seo'

const src = (p: string) => readFileSync(p, 'utf8')

const A: CardDocState = { status: 'approved', reason: null, hasUpload: true }
const W: CardDocState = { status: 'pending', reason: null, hasUpload: true }
const R: CardDocState = { status: 'rejected', reason: 'Blurry', hasUpload: true }
const N: CardDocState = { status: 'none', reason: null, hasUpload: false }
const S = (cnic: CardDocState, profilePic: CardDocState, selfie: CardDocState): CardStatuses => ({ cnic, profilePic, selfie })
const AFTER: OnboardingSplit = DEFAULT_SPLIT // CNIC photos After fee (the shipped default)
const BEFORE: OnboardingSplit = { ...DEFAULT_SPLIT, cnic_photos: 'before' }
const card = (s: CardStatuses) => ({ statuses: s, oldestUploadAt: null })

/** The Multan case: paid, CNIC number given, no CNIC photos, CNIC photos After fee. */
const multan = { statuses: S(N, N, N), feePaid: true, beforeFeeDone: true, cnicNumber: true }

test('the reported bug: a paid tutor with every Before-fee step done reads Verified / Not needed', () => {
  assert.equal(AFTER.cnic_photos, 'after', 'the shipped default')
  const verified = adminTutorVerified(multan.feePaid, multan.statuses, multan.beforeFeeDone)
  assert.equal(verified, true)
  const kind = docSummary(multan.statuses, null, AFTER).kind
  assert.equal(kind, 'not_needed')
  assert.equal(documentsFact(kind).text, 'Not needed')
  assert.notEqual(documentsFact(kind).text, 'Missing')
  const pd = pipeDocsOf(card(multan.statuses))
  const line = tutorStatusFact('pending', {
    feePaid: true,
    verified,
    notVerified: adminNotVerifiedReason(true, multan.statuses, true),
    stage: pipelineStage({ ...pd, feePaid: true, completion: 70, split: AFTER, cnicNumber: true }),
    missing: missingDocs({ ...pd, split: AFTER, cnicNumber: true }),
  })
  assert.equal(line, 'Verified')
  assert.doesNotMatch(line, /CNIC/i)
  // The People card's badge says the same.
  const c = pipeCardFrom({ name: 'X', feePaid: true, completion: 70, docs: card(multan.statuses), contacts: [], notInterested: false, paused: false, lastActiveAt: null, support: null, nowMs: Date.now(), split: AFTER, cnicNumber: true, beforeFeeDone: true })
  assert.equal(c.badge, true)
  assert.equal(c.stage, 'paid')
})

test('Documents: Not needed / Waiting / Approved / Rejected for After-fee documents', () => {
  assert.equal(tutorDocKind(S(N, N, N), AFTER), 'not_needed')
  assert.equal(tutorDocKind(S(N, W, N), AFTER), 'waiting', 'an uploaded photo waiting')
  assert.equal(tutorDocKind(S(N, N, W), AFTER), 'waiting', 'an uploaded selfie waiting')
  assert.equal(tutorDocKind(S(W, N, N), AFTER), 'waiting', 'CNIC photos uploaded later, waiting')
  assert.equal(tutorDocKind(S(A, N, N), AFTER), 'approved')
  assert.equal(tutorDocKind(S(N, A, N), AFTER), 'approved')
  assert.equal(tutorDocKind(S(R, N, N), AFTER), 'rejected')
  assert.equal(tutorDocKind(S(N, R, N), AFTER), 'rejected', 'a rejected photo still reads Rejected')
  assert.equal(docSummary(S(N, N, N), null, AFTER).label, '✓ Not needed')
  assert.equal(docSummary(S(N, N, N), null, AFTER).breakdown, 'CNIC not needed · Photo not needed · Selfie not needed · Video —')
  // CNIC photos Before fee: the PR-25 rule, unchanged.
  assert.equal(tutorDocKind(S(N, N, N), BEFORE), 'none')
  assert.equal(documentsFact(tutorDocKind(S(N, N, N), BEFORE)).text, 'Missing')
  // A photo set to Before fee and missing → Missing, even with CNIC photos After fee.
  assert.equal(tutorDocKind(S(N, N, N), { ...AFTER, photo: 'before' }), 'none')
  // Filter chips still add up to All.
  const items = [S(N, N, N), S(A, N, N), S(W, N, N), S(R, N, N), S(N, W, N)].map((s) => ({ docs: { kind: docSummary(s, null, AFTER).kind, oldestUploadAt: null } }))
  const counts = docFilterCounts(items)
  assert.ok(DOC_FILTERS.includes('not_needed'))
  assert.equal(DOC_FILTERS.filter((f) => f !== 'all').reduce((n, f) => n + counts[f], 0), counts.all)
})

test('a rejected document still pauses the badge and reads Rejected', () => {
  for (const st of [S(R, N, N), S(N, R, N)]) {
    assert.equal(adminTutorVerified(true, st, true), false)
    assert.equal(docSummary(st, null, AFTER).kind, 'rejected')
  }
  // A re-upload after a rejection (reason still on file) waits for staff before the badge returns.
  const reup: CardDocState = { status: 'pending', reason: 'Blurry', hasUpload: true }
  assert.equal(adminTutorVerified(true, S(reup, N, N), true), false)
})

test('a CNIC approved under the old rule keeps Verified (stored flag or not)', () => {
  assert.equal(adminTutorVerified(true, S(A, N, N), false), true)
  assert.equal(adminTutorVerified(true, S(A, N, N), true), true)
  assert.equal(docSummary(S(A, N, N), null, AFTER).kind, 'approved')
  assert.equal(tutorStatusFact('pending', { feePaid: true, verified: true, notVerified: null, stage: 'paid', missing: [] }), 'Verified')
})

test('adminTutorVerified IS the public badge rule for every combination', () => {
  const states: CardDocState[] = [A, W, R, N, { status: 'pending', reason: 'Old', hasUpload: true }, { status: 'pending', reason: null, hasUpload: true, rereview: true }]
  const toBadge = (d: CardDocState) =>
    d.status === 'approved' || (d.status === 'pending' && d.rereview)
      ? { present: true, rawStatus: 'approved' as const, reasonPresent: false }
      : d.status === 'rejected'
        ? { present: true, rawStatus: 'rejected' as const, reasonPresent: true }
        : d.status === 'pending' && d.hasUpload
          ? { present: true, rawStatus: 'pending' as const, reasonPresent: !!d.reason }
          : { present: false, rawStatus: 'none' as const, reasonPresent: false }
  for (const c of states) for (const p of states) for (const s of states) for (const fee of [true, false]) for (const done of [true, false]) {
    const docs: TutorDocs = { cnic: toBadge(c), photo: toBadge(p), selfie: toBadge(s) }
    assert.equal(adminTutorVerified(fee, S(c, p, s), done), tutorVerifiedBadgeOk(fee, docs, done))
  }
})

test('paid, not verified: the real reason from lib/badgeRule — never "CNIC missing"', () => {
  assert.equal(tutorStatusFact('pending', { feePaid: true, verified: false, notVerified: adminNotVerifiedReason(true, S(W, N, N), false), stage: 'paid', missing: [] }), 'Pending: CNIC waiting')
  assert.equal(tutorStatusFact('pending', { feePaid: true, verified: false, notVerified: adminNotVerifiedReason(true, S(N, N, N), false), stage: 'paid', missing: [] }), 'Pending: Before-fee steps missing')
})

test('unpaid tutors: stages follow the Before-fee steps they still need', () => {
  const pd = (s: CardStatuses) => pipeDocsOf(card(s))
  const status = (s: CardStatuses, split: OnboardingSplit, cnicNumber: boolean) =>
    tutorStatusFact('pending', {
      feePaid: false,
      verified: false,
      notVerified: null,
      stage: pipelineStage({ ...pd(s), feePaid: false, completion: 50, split, cnicNumber }),
      missing: missingDocs({ ...pd(s), split, cnicNumber }),
    })
  assert.equal(status(S(N, N, N), AFTER, true), 'Approved, fee pending', 'CNIC photos After fee — the fee is next')
  assert.equal(status(S(N, N, N), AFTER, false), 'Pending: fee not paid · CNIC number missing')
  assert.equal(status(S(N, N, N), BEFORE, true), 'Pending: fee not paid · CNIC missing')
  // PR-37: an unpaid tutor's waiting CNIC is reviewed after payment — the fee is next.
  assert.equal(status(S(W, N, N), BEFORE, true), 'Approved, fee pending')
  assert.equal(status(S(R, N, N), AFTER, true), 'Pending: fee not paid · documents rejected')
})

test('Documents to approve / People badge: the live and the stored card agree under both settings', () => {
  const states: DocState[] = ['approved', 'waiting', 'rejected', 'none']
  const st = (d: DocState): CardDocState => (d === 'approved' ? A : d === 'waiting' ? W : d === 'rejected' ? R : N)
  for (const feePaid of [false, true]) for (const split of [AFTER, BEFORE]) for (const c of states) for (const p of states) for (const s of states) {
    const docs = card(S(st(c), st(p), st(s)))
    const live = readyForReviewFrom(docs, 90, split, feePaid)
    const stored = cardReadyForReview(pipeCardFrom({ name: 'X', feePaid, completion: 90, docs, contacts: [], notInterested: false, paused: false, lastActiveAt: null, support: null, nowMs: Date.now(), split, cnicNumber: true }))
    assert.equal(stored, live, JSON.stringify({ feePaid, split: split.cnic_photos, c, p, s }))
  }
  // After fee: a photo waiting with no CNIC photos is a document to approve.
  assert.equal(docsReadyForReview({ cnic: 'none', photo: 'waiting', selfie: 'none' }, AFTER, true), true)
  assert.equal(docsReadyForReview({ cnic: 'none', photo: 'waiting', selfie: 'none' }, BEFORE, true), false)
  assert.equal(docsReadyForReview({ cnic: 'none', photo: 'none', selfie: 'none' }, AFTER, true), false)
})

test('follow-up and WhatsApp queues: "documents done" follows the settings', () => {
  const none = { cnic: { status: 'none', hasUpload: false }, profilePic: { status: 'none', hasUpload: false }, selfie: { status: 'none', hasUpload: false } }
  assert.equal(docFactsFrom(none, AFTER, true).docsApproved, true)
  assert.equal(docFactsFrom(none, AFTER, false).docsApproved, false, 'the CNIC number is a Before-fee step')
  assert.equal(docFactsFrom(none, BEFORE, true).docsApproved, false)
  assert.equal(closestStage({ feePaid: false, cnic: 'none', photo: 'none', selfie: 'none' }, AFTER, true), 'ready')
  assert.equal(closestStage({ feePaid: false, cnic: 'none', photo: 'none', selfie: 'none' }, BEFORE, true), null)
  assert.equal(closestMissing({ feePaid: false, cnic: 'none', photo: 'none', selfie: 'none' }, AFTER), 'Pay fee')
  // Paid lists' document word.
  const nb: TutorDocs = { cnic: { present: false, rawStatus: 'none', reasonPresent: false }, photo: { present: false, rawStatus: 'none', reasonPresent: false }, selfie: { present: false, rawStatus: 'none', reasonPresent: false } }
  assert.equal(docOverall(nb, AFTER), 'not_needed')
  assert.equal(docOverall(nb, BEFORE), 'waiting')
})

test('the member page and the CNIC box read the settings', () => {
  const page = src('app/admin/users/[id]/page.tsx')
  assert.match(page, /docSummary\(tutorDocs\.statuses, null, split\)/)
  assert.match(page, /verified: adminTutorVerified\(feePaid, tutorDocs\.statuses, beforeFeeDone, docPeriod\)/)
  assert.match(page, /cnicPhotosOptional=\{split\?\.cnic_photos === 'after'\}/)
  const box = src('components/admin/TutorDocumentReview.tsx')
  assert.match(box, /const notNeeded = \(item !== 'cnic' \|\| optional\) && !state\.hasUpload/)
  assert.match(box, /Optional: nothing to review\./)
  assert.match(box, /optional=\{cnicPhotosOptional\}/)
})

test('a settings save updates every tutor at once', () => {
  const route = src('app/api/admin/settings/tutor-onboarding/route.ts')
  assert.match(route, /rebuildAdminSummary\(\{ force: true \}\)/)
  assert.match(src('lib/onboardingSettings.ts'), /refreshAllPaidOnboardingState\(next\)/)
})

test('check:onboarding passes and catches planted violations', () => {
  const out = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/check-onboarding.ts'], { encoding: 'utf8' })
  assert.match(out, /self-test caught all \d+ planted violations/)
})

test('Part B: the Roman-Urdu Verified answer is the Owner\'s exact text; FAQPage JSON-LD still valid', () => {
  const items = FAQ_GROUPS.flatMap((g) => g.items)
  const ur = items.find((i) => i.q === 'Verified badge ka kya matlab hai?')!
  assert.equal(ur.a, 'Verified ka matlab hai tutor ne Verification Fee ada ki aur apna CNIC number diya. Yeh service ki guarantee nahi hai.')
  assert.equal(ur.lang, 'ur')
  for (const i of items) assert.doesNotMatch(i.a, /hamari team ne approve kiya/)
  const ld = faqJsonLd(items) as { '@type': string; mainEntity: { '@type': string; name: string; acceptedAnswer: { '@type': string; text: string } }[] }
  assert.equal(ld['@type'], 'FAQPage')
  const q = ld.mainEntity.find((e) => e.name === 'Verified badge ka kya matlab hai?')
  assert.ok(q, 'the question is in the JSON-LD')
  assert.equal(q!['@type'], 'Question')
  assert.equal(q!.acceptedAnswer['@type'], 'Answer')
  assert.match(q!.acceptedAnswer.text, /^Verified ka matlab hai tutor ne Verification Fee ada ki/)
  JSON.parse(JSON.stringify(ld))
  assert.doesNotMatch(q!.acceptedAnswer.text, /Rs\s?\d|\b199\b/, 'no price in the new answer')
})
