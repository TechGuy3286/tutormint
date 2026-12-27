/**
 * scripts/test-pr23.ts — npm run test:pr23
 *
 * PR-23 (owner, 29 Nov 2026): the erase is all-or-nothing and resumable
 * (+ check:erased), erased members out of every list and read-only, the new
 * document / Verified rules, strong vs weak duplicates, "Paid, not verified",
 * the Payments breakdown and Unpaid chips, the rejection line, and Finance's
 * Yes / No deposit view around the statement date.
 *
 * Pure rules and source checks with invented data. Reads nothing from
 * production and writes nothing anywhere. (The database half of the erase —
 * one transaction, a failure changes nothing, re-runnable, the CNIC-address
 * row no longer blocks it — is proved on an invented member by
 * scripts/apply-migration-248.ts, always rolled back.)
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import {
  ERASE_STEPS,
  eraseComplete,
  eraseFailedLine,
  eraseLeftovers,
  erasedEmail,
  profileErasePatch,
  rootFileOfMember,
  stepsToRun,
  PROFILE_FIELDS_CLEARED,
  type EraseLeftoverFacts,
} from '../lib/accountEraseCore'
import { excludedReason } from '../lib/peopleDirectoryCore'
import { pipelineStage, docsReadyForReview, missingDocs, photoMissing, profilePctTag, PAID_UNVERIFIED, type DocState } from '../lib/tutorPipelineCore'
import { pipeCardFrom, pipeTags, paidNotVerifiedReason } from '../lib/tutorPipelineCardCore'
import { notVerifiedReason, tutorVerifiedBadgeOk, tutorDocRejected, type TutorDocs, type DocState as BadgeDoc } from '../lib/badgeRule'
import { tutorProfileIndexable, tutorIndexRequirements } from '../lib/seo/indexable'
import { tutorCardStatuses } from '../lib/tutorDocQueueCore'
import { documentsFact, ERASED_DOC_WORD } from '../lib/memberPageCore'
import { DUP_STRENGTH, dupLine, dupStrong, findPossibleDuplicates } from '../lib/peopleDirectoryCore'
import { openPairs } from '../lib/memberDuplicatesCore'
import { UNPAID_CHIPS, cleanRejectionReason, rejectionLine, rejectionReasonProblem, unpaidChipOf, paymentBucket } from '../lib/paymentFiltersCore'
import { depositState, linkCandidates, monthSummary, unmatchedCreditShown, WAITING_GRACE_DAYS } from '../lib/depositViewCore'
import { DEFAULT_SPLIT } from '../lib/onboardingSettingsCore'
/** PR-36: these PR-23/25 cases run with the CNIC photos set to Before fee (the After-fee case: scripts/test-pr36.ts). */
const CB = { ...DEFAULT_SPLIT, cnic_photos: 'before' as const }

let failures = 0
const tests: { name: string; fn: () => void | Promise<void> }[] = []
const test = (name: string, fn: () => void | Promise<void>) => tests.push({ name, fn })
const src = (p: string) => readFileSync(p, 'utf8')
const ID = '11111111-2222-3333-4444-555555555555'

// ------------------------------------------------------------------ PART A
test('A: the erase steps run in order and "done" needs every step', () => {
  assert.deepEqual([...ERASE_STEPS], ['email', 'collect', 'fingerprints', 'rows', 'storage', 'youtube', 'verify'])
  assert.deepEqual(stepsToRun({}), [...ERASE_STEPS])
  assert.deepEqual(stepsToRun({ email: 't', collect: 't', fingerprints: 't', rows: 't' }), ['storage', 'youtube', 'verify'], 'a resume starts at the first step not done')
  assert.equal(eraseComplete({ email: 1, collect: 1, fingerprints: 1, rows: 1, storage: 1, youtube: 1 }), false, 'never complete before the final check')
  assert.equal(eraseComplete(Object.fromEntries(ERASE_STEPS.map((s) => [s, 'x']))), true)
  assert.match(eraseFailedLine('storage'), /Stored files/)
  assert.match(eraseFailedLine(null), /did not finish/)
})

test('A: the leftover check finds every kind of personal data and passes a clean account', () => {
  const clean: EraseLeftoverFacts = {
    profile: { full_name: 'Deleted user', email: erasedEmail(ID), phone_number: '', cnic_name: null, display_name: null, cnic_number: null, address: null, avatar_url: null },
    tutor: { full_name: 'Deleted user', email: erasedEmail(ID), slug: 'deleted-1111111122', bio: null, degrees: [], selfie_url: null },
    documents: 0, addressSuggestions: 0, areas: 0, photoRotations: 0, otps: 0, messagesNotDeleted: 0, receiptPaths: 0, jobContacts: 0, storageFiles: 0,
    authEmailLeft: false, authPhoneLeft: false,
  }
  assert.deepEqual(eraseLeftovers(clean), [])
  const dirty = eraseLeftovers({ ...clean, profile: { ...clean.profile, cnic_name: 'Invented Name' }, tutor: { ...clean.tutor, degrees: ['BSc'] }, documents: 2, addressSuggestions: 1, storageFiles: 3, authEmailLeft: true })
  for (const k of ['profile.cnic_name', 'tutor.degrees', 'documents', 'CNIC address read', 'stored files', 'sign-in email']) assert.ok(dirty.includes(k), k)
  assert.ok(!dirty.some((d) => /Invented|BSc/.test(d)), 'names fields, never values')
})

test('A: the profile patch clears the pending photo and the old name too', () => {
  const p = profileErasePatch(ID, '2026-11-29T00:00:00Z')
  for (const k of ['avatar_pending_url', 'name_rereview_from', 'cnic_name', 'display_name', 'cnic_number', 'address']) assert.equal(p[k], null, k)
  for (const k of ['avatar_pending_url', 'name_rereview_from']) assert.ok((PROFILE_FIELDS_CLEARED as readonly string[]).includes(k))
})

test('A: a root-level file named with the member id is found', () => {
  assert.equal(rootFileOfMember(`${ID}-1793821558261.jpg`, ID), true)
  assert.equal(rootFileOfMember(`${ID}/cnic/1-original`, ID), false, 'folder files come from the folder listing')
  assert.equal(rootFileOfMember('someone-else.jpg', ID), false)
})

test('A: the erase I/O is resumable and marks done only after the final check', () => {
  const s = src('lib/accountErase.ts')
  assert.match(s, /stepsToRun\(steps\)/)
  assert.match(s, /admin\.rpc\('erase_member_rows'/, 'every row in one transaction')
  assert.ok(s.indexOf("todo.has('verify')") < s.indexOf("status: 'done', done_at: erasure.done_at"), 'done after verify')
  assert.match(s, /failed_step: step/)
  assert.match(s, /status: 'failed'\) \|\| true|eq\('status', 'failed'\)/, 'failed erases are resumed')
  assert.match(src('supabase/migrations/248_pr23_erase_atomic_verified_rule.sql'), /on delete set null/i, 'the PR-07 foreign key no longer blocks the erase')
  assert.match(src('supabase/migrations/248_pr23_erase_atomic_verified_rule.sql'), /delete from public\.address_suggestions/)
  assert.ok(JSON.parse(src('package.json')).scripts['check:erased'], 'npm run check:erased exists')
})

// ------------------------------------------------------------------ PART B
test('B: erased and erase-requested (incl. a failed erase) are out of every list', () => {
  const base = { role: 'tutor', isSeed: false, isTeam: false, isTestName: false, hidden: false, staffLinked: false, activity: true, mergedInto: null }
  assert.equal(excludedReason({ ...base, erased: true }), 'deleted')
  assert.equal(excludedReason({ ...base, eraseRequested: true }), 'erase_requested')
  const dir = src('lib/peopleDirectory.ts')
  assert.match(dir, /erased: erased\.has\(id\) \|\| !!p\.erased_at/, 'profiles.erased_at counts as erased even when the request row failed')
  assert.match(dir, /in\('status', \['scheduled', 'failed'\]\)/, 'a failed erase counts as requested')
  for (const f of ['lib/applicationTracking.ts', 'lib/eraseRequestedGuard.ts']) assert.match(src(f), /\['scheduled', 'failed'\]/, f)
  for (const f of ['lib/parentInterest.ts', 'lib/tutorTeasers.ts']) assert.match(src(f), /\['scheduled', 'done', 'failed'\]/, f)
})

test('B: the erased member page is read-only and its routes refuse', () => {
  const page = src('app/admin/users/[id]/page.tsx')
  const i = page.indexOf('if (profile.erased_at) {')
  assert.ok(i > 0, 'an early read-only branch')
  const branch = page.slice(i, page.indexOf('\n  return (', i + 30))
  for (const banned of ['MemberActions', 'TutorDocumentReview', 'ConvertAccountCard', 'LinkBankCredit', 'NameEditForm', 'OnItButton', 'MemberTabs']) assert.ok(!branch.includes(`<${banned}`), `no ${banned}`)
  assert.match(branch, /Erased on/)
  assert.match(branch, /<Timeline/)
  for (const r of ['app/api/admin/tutors/document-review/route.ts', 'app/api/admin/documents/read-cnic/route.ts', 'app/api/admin/members/route.ts', 'app/api/admin/plans/route.ts', 'app/api/admin/tutors/edit/route.ts', 'app/api/admin/members/convert/route.ts'])
    assert.match(src(r), /refuseErasedMember\(/, r)
  assert.match(src('lib/adminMessaging.ts'), /erased_at\) return \{ ok: false, status: 409/)
})

test('B: a document never reads Approved without a file', () => {
  const s = tutorCardStatuses({ verification_state: 'none', profile_pic_status: 'approved', avatar_url: null, selfie_status: 'approved', hasSelfieFile: false } as never)
  assert.equal(s.profilePic.status, 'none')
  assert.equal(s.selfie.status, 'none')
  assert.equal(documentsFact('approved', { erased: true }).text, ERASED_DOC_WORD)
  assert.equal(documentsFact('approved').text, 'Approved')
})

// ------------------------------------------------------------------ PART C
const st = (cnic: DocState, photo: DocState, completion = 90, feePaid = false) => pipelineStage({ cnic, photo, selfie: 'none', feePaid, completion })
test('C: Documents missing = no CNIC only; Waiting whatever the completion', () => {
  assert.equal(st('none', 'approved'), 'missing')
  assert.equal(st('none', 'none'), 'missing')
  // PR-37: an unpaid tutor's waiting CNIC is reviewed after payment — they are
  // Approved, fee pending (and under "Uploaded, not paid"), never Waiting.
  assert.equal(st('waiting', 'none'), 'approved', 'no photo needed')
  assert.equal(st('waiting', 'none', 40), 'approved', 'the completion never decides')
  assert.equal(st('waiting', 'waiting', 10), 'approved')
  assert.equal(st('approved', 'none'), 'approved', 'CNIC approved, no photo → Approved, fee pending (the 7)')
  assert.equal(st('approved', 'waiting'), 'approved', 'PR-25: a photo waiting beside an approved CNIC is Approved, fee pending')
  assert.equal(st('rejected', 'none'), 'rejected')
  assert.equal(st('approved', 'rejected'), 'rejected')
  assert.equal(st('none', 'none', 0, true), 'paid')
  assert.deepEqual(missingDocs({ cnic: 'approved', photo: 'none', selfie: 'none' }), [], 'the photo is never "missing"')
  assert.equal(docsReadyForReview({ cnic: 'waiting', photo: 'none', selfie: 'none' }, CB, true), true)
  assert.equal(profilePctTag(79), 'Profile 79%')
  assert.equal(profilePctTag(80), null)
  assert.equal(photoMissing({ cnic: 'approved', photo: 'none', selfie: 'none' }), true)
})

const doc = (rawStatus: BadgeDoc['rawStatus'], present = rawStatus !== 'none', reasonPresent = false): BadgeDoc => ({ present, rawStatus, reasonPresent })
const docs = (cnic: BadgeDoc, photo: BadgeDoc = doc('none')): TutorDocs => ({ cnic, photo, selfie: doc('none') })
test('C: Verified = fee paid + CNIC approved; the photo is optional', () => {
  assert.equal(tutorVerifiedBadgeOk(true, docs(doc('approved'))), true, 'no photo → still Verified')
  assert.equal(tutorVerifiedBadgeOk(true, docs(doc('submitted'), doc('approved'))), false, 'CNIC only submitted → not yet')
  assert.equal(tutorVerifiedBadgeOk(false, docs(doc('approved'), doc('approved'))), false, 'fee unpaid')
  assert.equal(tutorDocRejected(docs(doc('approved'), doc('rejected'))), true, 'a rejected photo still blocks activity')
  assert.equal(notVerifiedReason(true, docs(doc('submitted'))), 'cnic_waiting')
  assert.equal(notVerifiedReason(true, docs(doc('rejected'))), 'cnic_rejected')
  assert.equal(notVerifiedReason(true, docs(doc('none'))), 'steps_missing', 'PR-35: no CNIC and Before-fee steps not done')
  assert.equal(tutorVerifiedBadgeOk(true, docs(doc('none')), true), true, 'PR-35: every Before-fee step done → Verified without CNIC photos')
  assert.equal(tutorVerifiedBadgeOk(true, docs(doc('rejected')), true), false, 'PR-35: a rejected CNIC still pauses the badge')
  assert.equal(notVerifiedReason(true, docs(doc('approved'))), null)
  assert.equal(tutorProfileIndexable({ feePaid: true, cnicApproved: true, profilePicApproved: false }), true, 'Google follows the same Verified rule')
  assert.equal(tutorProfileIndexable({ feePaid: true, cnicApproved: false, profilePicApproved: true }), false)
  assert.deepEqual(tutorIndexRequirements({ feePaid: true, cnicApproved: true, profilePicApproved: false }).map((r) => r.key), ['fee', 'cnic'])
  const sql = src('supabase/migrations/248_pr23_erase_atomic_verified_rule.sql')
  assert.ok(!/profile_pic_status = 'approved'/.test(sql.slice(sql.indexOf('listed_tutor_slugs'), sql.indexOf('do $do$'))), 'the sitemap no longer needs the photo')
})

test('C: FAQ and the blog facts state the new rule', () => {
  const faq = src('lib/faqContent.ts')
  // PR-35: the badge meaning follows the Owner's onboarding settings.
  assert.match(faq, /then pay the one-time Verification Fee, and you are Verified \(a profile photo and a selfie are optional\)/)
  assert.match(faq, /Verified means the tutor paid the one-time Verification Fee and gave their CNIC number \(a profile photo and a selfie are optional\)\. It is not a guarantee of service\./)
  assert.match(src('lib/ai/factsSheet.ts'), /including their CNIC number\. Verified means/)
})

// ------------------------------------------------------------------ PART D
test('D: strong vs weak duplicates', () => {
  assert.deepEqual(DUP_STRENGTH, { cnic: 'strong', mobile: 'strong', email: 'strong', name: 'weak' })
  const p = (id: string, over: Record<string, unknown> = {}) => ({ id, name: 'Invented Person', city: 'Lahore', phones: [], cnic: null, verifiedEmail: null, linkedId: null, ...over })
  const t1 = findPossibleDuplicates([p('a', { cnic: '35202-1234567-1' }), p('b', { cnic: '3520212345671', name: 'Other Name', city: 'Karachi' })])
  assert.equal(t1.get('a')?.[0].reason, 'cnic', 'normalised CNIC digits match')
  const t2 = findPossibleDuplicates([p('a', { verifiedEmail: 'x@example.invalid' }), p('b', { verifiedEmail: 'x@example.invalid', name: 'Zed', city: 'Multan' })])
  assert.equal(t2.get('a')?.[0].reason, 'email')
  const t3 = findPossibleDuplicates([p('a'), p('b')])
  assert.equal(t3.get('a')?.[0].reason, 'name')
  assert.equal(dupStrong('name'), false)
  const t4 = findPossibleDuplicates([p('a', { cnic: '3520212345671' }), p('b', { cnic: '3520212345671' })])
  assert.equal(t4.get('a')?.[0].reason, 'cnic', 'the strong reason wins over the similar name')
  assert.equal(dupLine('cnic', 'Ali Raza'), 'Same CNIC as Ali Raza')
  assert.equal(dupLine('name', 'Ali Raza'), 'Similar name: Ali Raza')
  const pairs = openPairs(new Map([['a', [{ id: 'b', name: 'B', reason: 'name' as const }]], ['c', [{ id: 'd', name: 'D', reason: 'cnic' as const }]]]), new Set(), new Map([['a', { name: 'A', role: 'tutor' }], ['b', { name: 'B', role: 'tutor' }], ['c', { name: 'Z', role: 'tutor' }], ['d', { name: 'D', role: 'tutor' }]]))
  assert.equal(pairs[0].reason, 'cnic', 'strong first')
  assert.match(src('lib/peopleDirectory.ts'), /phone_verified_at && r\.phone_number/, 'only a verified mobile')
  assert.match(src('lib/cnicReader.ts'), /erasedCnicMatch/, 'new CNIC numbers are checked against erase fingerprints')
  assert.match(src('components/admin/OverviewCardGrid.tsx'), /data-dup-weak/)
})

// ------------------------------------------------------------------ PART E
test('E: Paid, not verified — the chip and the reason on the card', () => {
  const card = (cnic: 'approved' | 'pending' | 'rejected' | 'none') =>
    pipeCardFrom({
      name: 'Invented Person',
      feePaid: true,
      docs: { statuses: { cnic: { status: cnic, reason: cnic === 'rejected' ? 'blurry' : null, hasUpload: cnic !== 'none' }, profilePic: { status: 'none', reason: null, hasUpload: false }, selfie: { status: 'none', reason: null, hasUpload: false } }, oldestUploadAt: null } as never,
      contacts: [],
      notInterested: false,
      paused: false,
      lastActiveAt: null,
      support: null,
      nowMs: Date.now(),
    })
  assert.equal(paidNotVerifiedReason(card('approved')), null)
  assert.equal(paidNotVerifiedReason(card('pending')), 'CNIC waiting')
  assert.equal(paidNotVerifiedReason(card('rejected')), 'CNIC rejected')
  assert.equal(paidNotVerifiedReason(card('none')), 'No CNIC number', 'PR-35 defaults: the CNIC number is Before fee')
  assert.ok(pipeTags(card('pending')).stages.includes(PAID_UNVERIFIED))
  assert.ok(!pipeTags(card('approved')).stages.includes(PAID_UNVERIFIED))
  assert.equal(card('approved').badge, true)
})

test('E: the Paid breakdown is the Owner\'s and adds up to the chip', () => {
  const q = src('lib/adminQueues.ts')
  assert.match(q, /classified\.filter\(\(r\) => r\.filter === 'paid' && \(showHidden \|\| !r\.nameless\)\)/, 'the same rows as the Paid chip')
  assert.match(q, /breakdown\.excluded\+\+/)
  assert.match(src('app/admin/payments/page.tsx'), /withBreakdown: canApproveRole\(actor\.adminRole\)/, 'Owner only')
})

// ------------------------------------------------------------------ PART F
test('F: Unpaid chips and the rejection line', () => {
  assert.deepEqual(UNPAID_CHIPS.slice(0, 3).map((c) => c.label), ['Waiting for approval', 'Rejected', 'Started, not submitted'])
  const b = (status: string, extra: Record<string, unknown> = {}) =>
    paymentBucket({ status, provider: 'manual', hasReceipt: false, payerReference: null, amountPkr: 199, refundedAmountPkr: null, checkoutClosedAt: null, checkoutCloseReason: null, createdAt: new Date().toISOString(), hasMember: true, ...extra }, Date.now())
  assert.equal(unpaidChipOf(paymentBucket({ status: 'pending', provider: 'manual', hasReceipt: true, payerReference: 'X1', amountPkr: 199, refundedAmountPkr: null, checkoutClosedAt: null, checkoutCloseReason: null, createdAt: new Date().toISOString(), hasMember: true }, Date.now())), 'waiting')
  assert.equal(unpaidChipOf(b('rejected')), 'rejected')
  assert.equal(unpaidChipOf(b('pending')), 'started')
  assert.equal(cleanRejectionReason('@invented123@'), null, 'a handle is not a reason')
  assert.equal(cleanRejectionReason('Receipt is unclear'), 'Receipt is unclear')
  assert.equal(rejectionLine({ byName: 'Invented Staff', reason: 'Receipt is unclear', at: '2026-11-18T10:00:00Z' }), 'Rejected by Invented Staff · Receipt is unclear · 18 Nov 2026')
  assert.equal(rejectionLine({ byName: 'Invented Staff', reason: '@invented123@', at: '2026-11-18T10:00:00Z' }), 'Rejected by Invented Staff · No reason recorded · 18 Nov 2026')
  assert.ok(rejectionReasonProblem('@invented123@'))
  assert.equal(rejectionReasonProblem('Amount does not match'), null)
  assert.match(src('app/api/admin/payments/decide/route.ts'), /rejectionReasonProblem\(reason\)/, 'refused on the server too')
})

// ------------------------------------------------------------------ PART G
test('G: deposited / not in bank / waiting around the statement date', () => {
  const to = '2026-11-26'
  assert.equal(WAITING_GRACE_DAYS, 2)
  assert.equal(depositState({ deposited: true, date: '2026-10-01' }, to), 'deposited')
  assert.equal(depositState({ deposited: false, date: '2026-11-28' }, to), 'waiting', 'after the statement date')
  assert.equal(depositState({ deposited: false, date: '2026-11-24' }, to), 'waiting', 'within 2 days of it')
  assert.equal(depositState({ deposited: false, date: '2026-11-23' }, to), 'missing', '3 days before → not in bank')
  assert.equal(depositState({ deposited: false, date: '2026-01-01' }, null), 'waiting', 'no statement yet')
  const rows = [
    { date: '2026-11-02', state: 'deposited' as const },
    { date: '2026-11-20', state: 'missing' as const },
    { date: '2026-11-27', state: 'waiting' as const },
    { date: '2026-10-30', state: 'deposited' as const },
  ]
  assert.deepEqual(monthSummary(rows, '2026-11'), { payments: 3, deposited: 1, missing: 1, waiting: 1 })
  assert.equal(unmatchedCreditShown({ state: 'unmatched', isPaypro: false, personal: null, category: null, amountPkr: 199 }), true)
  assert.equal(unmatchedCreditShown({ state: 'unmatched', isPaypro: false, personal: { at: 'x' }, category: null, amountPkr: 199 }), false, 'personal never returns')
  assert.equal(unmatchedCreditShown({ state: 'matched', isPaypro: false, personal: null, category: null, amountPkr: 199 }), false)
  assert.equal(unmatchedCreditShown({ state: 'unmatched', isPaypro: true, personal: null, category: null, amountPkr: 5000 }), false)
  const c = linkCandidates([{ id: 'a', state: 'deposited', amount: 199, date: '2026-11-20' }, { id: 'b', state: 'missing', amount: 999, date: '2026-11-20' }, { id: 'c', state: 'missing', amount: 199, date: '2026-11-01' }] as never, { amountPkr: 200, date: '2026-11-20' })
  assert.deepEqual((c as unknown as { id: string }[]).map((x) => x.id), ['c', 'b'], 'not deposited, closest amount first')
  const sc = src('app/admin/finance/statement/StatementClient.tsx')
  assert.match(sc, /Show withdrawals/)
  assert.match(sc, /PayPro \(closed\)/)
  assert.match(sc, /data-row-details/)
})

async function main() {
  for (const t of tests) {
    try {
      await t.fn()
      console.log(`  ✓ ${t.name}`)
    } catch (e) {
      failures++
      console.error(`  ✗ ${t.name}\n    ${e instanceof Error ? e.message : e}`)
    }
  }
  console.log(failures ? `\n${failures} failed` : `\nall ${tests.length} passed`)
  process.exit(failures ? 1 : 0)
}
main()
