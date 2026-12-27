// scripts/test-pr25.ts — PR-25 (owner, 30 Nov 2026). Pure rules + source checks;
// nothing here reads or writes the database.
//   npm run test:pr25
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

import type { CardDocState, CardStatuses } from '../lib/tutorDocQueueCore'
import { adminTutorVerified, docSummary, NOT_NEEDED_LABEL, optionalItemWord, tutorDocKind } from '../lib/tutorDocSummaryCore'
import { DOC_KIND_WORD, documentsFact, tutorStatusFact } from '../lib/memberPageCore'
import { pipelineStage, requiredReadyForReview, docsReadyForReview, STAGE_LABEL, type DocState } from '../lib/tutorPipelineCore'
import { allDocumentsApproved, cnicApprovedNote, CNIC_APPROVED_FEE_NOTE, CNIC_APPROVED_VERIFIED_NOTE } from '../lib/documentsApprovedCore'
import { docFactsFrom } from '../lib/tutorFollowUpCore'
import { closestStage } from '../lib/closestToPayCore'
import { TUTOR_FUNNEL, INSIGHTS_DAY_VERSION } from '../lib/insightsCore'
import { tutorVerifiedBadgeOk } from '../lib/badgeRule'
import { FAQ_GROUPS } from '../lib/faqContent'
import { IMAGE_RENDER_VERSION } from '../lib/social/imageVersionCore'
import { LOCKUP_RATIO } from '../app/api/admin/social/image/pieces'
import { DEFAULT_SPLIT } from '../lib/onboardingSettingsCore'
/** PR-36: these PR-23/25 cases run with the CNIC photos set to Before fee (the After-fee case: scripts/test-pr36.ts). */
const CB = { ...DEFAULT_SPLIT, cnic_photos: 'before' as const }

const src = (p: string) => readFileSync(p, 'utf8')

const A: CardDocState = { status: 'approved', reason: null, hasUpload: true }
const W: CardDocState = { status: 'pending', reason: null, hasUpload: true }
const R: CardDocState = { status: 'rejected', reason: 'Blurry', hasUpload: true }
const N: CardDocState = { status: 'none', reason: null, hasUpload: false }
const S = (cnic: CardDocState, profilePic: CardDocState, selfie: CardDocState): CardStatuses => ({ cnic, profilePic, selfie })
const STATES: DocState[] = ['approved', 'waiting', 'rejected', 'none']

// ------------------------------------------------------------- A: documents

test('A.1: a missing photo or selfie reads "✓ Not needed" — not "Not uploaded", not "Approved"', () => {
  assert.equal(NOT_NEEDED_LABEL, 'Not needed')
  assert.equal(optionalItemWord(N), 'Not needed')
  assert.notEqual(optionalItemWord(N), 'Approved')
  const card = src('components/admin/TutorDocumentReview.tsx')
  assert.match(card, /function NotNeededPicture/)
  assert.match(card, /<AdminAvatar name=\{null\} src=\{null\} gender=\{gender\}/, 'the default picture beside it')
  assert.match(card, /const notNeeded = \(item !== 'cnic' \|\| optional\) && !state\.hasUpload/) // PR-36: the CNIC too while After fee
  assert.doesNotMatch(card, /Not uploaded · default/)
})

test('A.2: overall Documents status — the CNIC decides', () => {
  for (const p of [A, W, N]) for (const s of [A, W, R, N]) {
    assert.equal(DOC_KIND_WORD[docSummary(S(A, p, s), null, CB).kind], 'Approved')
    assert.equal(DOC_KIND_WORD[docSummary(S(W, p, s), null, CB).kind], 'Waiting for approval')
    assert.equal(DOC_KIND_WORD[docSummary(S(R, p, s), null, CB).kind], 'Rejected')
    assert.equal(DOC_KIND_WORD[docSummary(S(N, p, s), null, CB).kind], 'Missing')
  }
  // The "Ahmad" case: CNIC approved, no photo, no selfie, fee not paid.
  const ahmad = docSummary(S(A, N, N), null, CB).kind
  assert.equal(documentsFact(ahmad).text, 'Approved')
  const ahmadSt = S(A, N, N)
  assert.equal(tutorStatusFact('pending', { feePaid: false, verified: adminTutorVerified(false, ahmadSt, false), notVerified: null, stage: 'approved', missing: [] }), 'Approved, fee pending')
  assert.equal(tutorStatusFact('pending', { feePaid: true, verified: adminTutorVerified(true, ahmadSt, false), notVerified: null, stage: 'paid', missing: [] }), 'Verified')
  assert.equal(tutorDocKind(S(A, R, N), CB), 'rejected', 'a rejected photo still blocks')
})

test('A.3: the same rule on every surface — stage, follow-up facts, approved message, closest, badge', () => {
  for (const cnic of STATES) for (const photo of STATES) for (const selfie of STATES) for (const feePaid of [false, true]) {
    const stage = pipelineStage({ cnic, photo, selfie, feePaid, completion: 50 })
    const st = (d: DocState): CardDocState => (d === 'approved' ? A : d === 'waiting' ? W : d === 'rejected' ? R : N)
    const kind = tutorDocKind(S(st(cnic), st(photo), st(selfie)), CB)
    // Approved documents ⇔ the "Approved, fee pending" stage (unpaid) / Paid.
    // PR-37: an unpaid tutor's waiting upload is reviewed after payment — the
    // Documents label still reads waiting, the stage is Approved, fee pending.
    if (!feePaid) assert.equal(stage === 'approved', kind === 'approved' || kind === 'waiting', JSON.stringify({ cnic, photo, selfie }))
    assert.notEqual(stage, 'waiting', 'PR-37: Waiting for approval is never a stage')
    if (!feePaid) assert.equal(stage === 'missing', kind === 'none')
    const raw = (d: DocState) => (d === 'waiting' ? 'pending' : d)
    assert.equal(allDocumentsApproved({ cnic: raw(cnic), profilePic: raw(photo), selfie: raw(selfie) }), kind === 'approved')
    assert.equal(docFactsFrom({ cnic: { status: raw(cnic) }, profilePic: { status: raw(photo) }, selfie: { status: raw(selfie) } }).docsApproved, kind === 'approved')
    assert.equal(closestStage({ feePaid, cnic, photo, selfie }) === 'ready', !feePaid && kind === 'approved')
  }
  assert.equal(STAGE_LABEL.approved, 'Approved, fee pending')
  // A photo waiting beside an approved CNIC: Approved, fee pending — but still in the review queue.
  const d = { cnic: 'approved' as const, photo: 'waiting' as const, selfie: 'none' as const }
  assert.equal(requiredReadyForReview(d), false)
  assert.equal(docsReadyForReview(d, CB, true), true)
  assert.equal(docsReadyForReview(d, CB, false), false, 'PR-37: reviewed after payment')
  // Verified = fee paid + CNIC approved (lib/badgeRule), whatever the photo.
  const docs = (photo: string) => ({
    cnic: { present: true, rawStatus: 'approved' },
    photo: { present: photo !== 'none', rawStatus: photo },
    selfie: { present: false, rawStatus: 'none' },
  })
  for (const photo of ['none', 'pending', 'approved']) assert.equal(tutorVerifiedBadgeOk(true, docs(photo) as never), true, photo)
  assert.equal(tutorVerifiedBadgeOk(false, docs('none') as never), false)
})

test('A.3: Insights funnel steps and the approval notice read the CNIC only', () => {
  assert.deepEqual(TUTOR_FUNNEL.map((s) => s.label).slice(2, 5), ['Then: CNIC uploaded', 'Then: onboarding finished', 'Then: CNIC approved'])
  assert.ok(INSIGHTS_DAY_VERSION >= 4, 'stored days rebuild')
  const ins = src('lib/insights.ts')
  assert.match(ins, /!!\(t\.cnic_front_url \|\| c\.cnic_image_path\),/)
  assert.match(ins, /c\.profile_pic_status !== 'rejected',/)
  assert.equal(cnicApprovedNote(true), CNIC_APPROVED_VERIFIED_NOTE)
  assert.equal(cnicApprovedNote(false), CNIC_APPROVED_FEE_NOTE)
  for (const t of [CNIC_APPROVED_FEE_NOTE, CNIC_APPROVED_VERIFIED_NOTE]) assert.ok(!/\bRs\b|PKR|rupee|\d{3}/i.test(t), 'never a price')
  const docsSrc = src('lib/tutorDocuments.ts')
  assert.match(docsSrc, /approvedNote = cnicApprovedNote\(!!tp\?\.verified_fee_paid_at\)/)
  assert.match(docsSrc, /id: 'document_approved', what: label, href: '\/tutor\/dashboard', note: approvedNote/)
  assert.match(src('lib/overviewItems.ts'), /with the CNIC approved, the Verification Fee not paid/)
})

test('A.5: no shipped code still asks for a photo/selfie for approval or Verified', () => {
  const roots = ['app', 'components', 'lib']
  const bad = /CNIC and (profile )?photo (are )?(approved|checked)|CNIC, photo and selfie approved|CNIC \+ photo \+ selfie|sending your CNIC and profile photo earns/i
  const hits: string[] = []
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.(ts|tsx)$/.test(f) && bad.test(readFileSync(p, 'utf8'))) hits.push(p)
    }
  }
  roots.forEach(walk)
  // closestToPayCore keeps two unreachable selfie-stage texts (main_approved /
  // main_uploaded, never returned since 12 Nov 2026).
  // statusImageCore states the STATUS IMAGE rule (it needs an approved photo —
  // CLAUDE.md), which is not the Verified rule.
  assert.deepEqual(hits.filter((h) => !/closestToPayCore|statusImageCore/.test(h)), [])
})

// ------------------------------------------------------------------ B: FAQ

test('B: the degree answer and the Roman-Urdu Verified answer follow the rule', () => {
  const items = FAQ_GROUPS.flatMap((g) => g.items)
  const degree = items.find((i) => /We do not contact universities/.test(i.a))!.a
  assert.match(degree, /^The Verified badge means the tutor paid the Verification Fee and gave their CNIC number \(a profile photo and a selfie are optional\)\. It is not a guarantee of service\./)
  assert.doesNotMatch(degree, /CNIC and profile photo/)
  const ur = items.find((i) => i.q === 'Verified badge ka kya matlab hai?')!.a
  // PR-36 replaced it with the Owner's exact wording (scripts/test-pr36.ts).
  assert.equal(ur, 'Verified ka matlab hai tutor ne Verification Fee ada ki aur apna CNIC number diya. Yeh service ki guarantee nahi hai.')
  assert.doesNotMatch(ur, /CNIC aur profile photo/)
  for (const i of items) assert.doesNotMatch(i.a, /CNIC (and|aur) profile photo (bhejna|that our|earns)/)
})

// --------------------------------------------------------------- C: build

test('C: public dynamic pages are generated on first request (none pre-rendered), revalidation kept', () => {
  const pages = [
    'app/(site)/tutor/[slug]/page.tsx',
    'app/(site)/tuitions/[city]/[slug]/page.tsx',
    'app/(site)/tutors/[city]/page.tsx',
    'app/(site)/tutors/[city]/female/page.tsx',
    'app/(site)/tutors/[city]/[subject]/page.tsx',
    'app/(site)/tuition-jobs/[city]/page.tsx',
    'app/(site)/tuition-jobs/[city]/[variant]/page.tsx',
    'app/(site)/tuition-jobs/school/[school]/page.tsx',
    'app/(site)/blog/[slug]/page.tsx',
  ]
  for (const p of pages) {
    const s = src(p)
    assert.match(s, /export (async )?function generateStaticParams\(\) \{\n  return \[\]\n\}/, p)
    assert.match(s, /export const revalidate = \d+/, p)
    assert.doesNotMatch(s, /dynamicParams = false|export const dynamic = 'force-dynamic'/, p)
  }
})

test('C: a local build skips only the duplicate type-check and the unused cache; Vercel keeps both', () => {
  const cfg = src('next.config.ts')
  assert.match(cfg, /const ON_VERCEL = process\.env\.VERCEL === '1'/)
  assert.match(cfg, /typescript: \{ ignoreBuildErrors: !ON_VERCEL \}/)
  assert.match(cfg, /experimental: \{ turbopackFileSystemCacheForBuild: ON_VERCEL \}/)
  // The separate type-check gate stays in the documented gates.
  assert.match(src('CLAUDE.md'), /`npx tsc --noEmit`/)
})

// ------------------------------------------------------------------ D: logo

test('D: the creatives use the committed lockup with no tagline', () => {
  // lib/covers/assets is server-only: read its source.
  const assets = src('lib/covers/assets.ts')
  assert.ok(assets.includes("export const BRAND_LOCKUP_FILE = 'tutormint-logo-tight.png'"))
  assert.ok(assets.includes('export const BRAND_LOCKUP_RATIO = 2085 / 631'))
  assert.ok(existsSync('public/brand/tutormint-logo-tight.png'))
  assert.ok(Math.abs(2085 / 631 - LOCKUP_RATIO) < 1e-9)
  assert.ok(IMAGE_RENDER_VERSION >= 3)
  for (const f of ['app/api/admin/social/image/route.tsx', 'lib/social/statusImage.ts', 'app/api/tutor/social/verified/route.tsx', 'app/og/tutor/[slug]/route.tsx']) {
    assert.match(src(f), /brandLockupDataUri\(\)/, f)
    assert.match(src(f), /logoLockupDataUri,/, f)
  }
  // Never the files with the old "Largest" tagline.
  for (const f of ['lib/covers/assets.ts', 'app/api/admin/social/image/pieces.tsx']) {
    assert.doesNotMatch(src(f).replace(/\/\*[\s\S]*?\*\//g, ''), /tutormint-logo-1080x1080|TutorMint-Footer-Logo/, f)
  }
})
