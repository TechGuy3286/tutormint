// scripts/report-pr36.ts — READ-ONLY. PR-36 Part C: the admin labels before
// (the PR-35 code: Documents and Tutor status from the CNIC photos alone) and
// after (the shared badge rule + the Owner's Tutor onboarding settings), over
// the tutors People counts (staff, seed, team, test, hidden, merged, erased
// and erase-requested out). Also how many paid tutors' stored "every Before-fee
// step done" flag is missing or stale. COUNTS ONLY — no name, number or id.
//   npx tsx --conditions=react-server --env-file=.env.local scripts/report-pr36.ts

import { inTab, loadDirectory, loadDirectoryDocs } from '../lib/peopleDirectory'
import { loadOnboardingSplit } from '../lib/onboardingSettings'
import { readOnboardingState } from '../lib/onboardingStateRead'
import { splitDigest } from '../lib/onboardingSettingsCore'
import { createAdminClient } from '../lib/supabase/admin'
import { pageAllIn } from '../lib/pageAll'
import { adminNotVerifiedReason, adminTutorVerified, docSummary, itemState } from '../lib/tutorDocSummaryCore'
import type { CardStatuses } from '../lib/tutorDocQueueCore'
import { tutorStatusFact } from '../lib/memberPageCore'
import { missingDocs, pipelineStage } from '../lib/tutorPipelineCore'
import { pipeDocsOf, readyForReviewFrom } from '../lib/tutorPipelineCardCore'

/** The PR-35 member page: Documents (lib/tutorDocSummaryCore before PR-36). */
function oldDocKind(s: CardStatuses): 'approved' | 'waiting' | 'rejected' | 'none' {
  const cnic = itemState(s.cnic)
  if (cnic === 'rejected' || itemState(s.profilePic) === 'rejected') return 'rejected'
  if (cnic === 'waiting') return 'waiting'
  if (cnic === 'approved') return 'approved'
  return 'none'
}
/** The PR-35 member page: Tutor status (lib/memberPageCore before PR-36). */
function oldStatus(feePaid: boolean, k: ReturnType<typeof oldDocKind>): string {
  if (k === 'approved') return feePaid ? 'Verified' : 'Approved, fee pending'
  const why: string[] = []
  if (!feePaid) why.push('fee not paid')
  if (k === 'waiting') why.push('CNIC waiting')
  if (k === 'rejected') why.push('documents rejected')
  if (k === 'none') why.push('CNIC missing')
  return `Pending: ${why.join(' · ')}`
}
/** The PR-35 "Documents to approve" rule (CNIC photos required to be counted). */
function oldReady(s: CardStatuses): boolean {
  const c = itemState(s.cnic)
  const p = itemState(s.profilePic)
  const sf = itemState(s.selfie)
  if (c === 'none') return false
  if (c === 'rejected' || p === 'rejected') return false
  return c === 'waiting' || p === 'waiting' || sf === 'waiting'
}

async function main() {
  const split = await loadOnboardingSplit()
  const d = await loadDirectory()
  const docs = await loadDirectoryDocs()
  const tutors = inTab(d.people, 'tutor', false)
  const ids = tutors.map((t) => t.id)
  const state = await readOnboardingState(ids)
  const admin = createAdminClient()
  if (!admin) throw new Error('no database')
  const digests = await pageAllIn(ids, (part, from, to) =>
    admin.from('tutor_onboarding_state').select('tutor_id, digest').in('tutor_id', part).order('tutor_id').range(from, to),
  )
  const digestOf = new Map(digests.map((r) => [r.tutor_id as string, r.digest as string]))
  const want = splitDigest(split)

  const c = {
    tutors: tutors.length, paid: 0,
    paidFlagMissing: 0, paidFlagStale: 0,
    // before
    paidWrongLabelBefore: 0, paidCnicMissingBefore: 0, paidVerifiedLabelBefore: 0, paidDocsMissingBefore: 0,
    docsToApproveBefore: 0, docsMissingChipBefore: 0,
    // after
    paidVerifiedLabelAfter: 0, paidWrongLabelAfter: 0, paidDocsMissingAfter: 0, paidDocsNotNeededAfter: 0,
    docsToApproveAfter: 0, docsMissingChipAfter: 0, docsNotNeededChipAfter: 0,
    // the People stage "Documents missing" (PR-35 already followed the settings)
    stageMissing: 0,
    publicBadge: 0,
  }
  for (const t of tutors) {
    const cd = docs.get(t.id)
    if (!cd) continue
    const s = cd.statuses
    const feePaid = !!t.feePaidAt
    const done = !!state.get(t.id)?.done
    const badge = adminTutorVerified(feePaid, s, done) // the public rule (stored flag as it is now)
    const ok = oldDocKind(s)
    const nk = docSummary(s, null, split).kind
    const pd = pipeDocsOf(cd)
    const cnicNumber = !!t.hasCnicNumber
    const stage = pipelineStage({ ...pd, feePaid, completion: t.completion, split, cnicNumber })
    if (stage === 'missing') c.stageMissing++
    if (oldReady(s)) c.docsToApproveBefore++
    if (readyForReviewFrom(cd, t.completion, split, feePaid)) c.docsToApproveAfter++
    if (ok === 'none') c.docsMissingChipBefore++
    if (nk === 'none') c.docsMissingChipAfter++
    if (nk === 'not_needed') c.docsNotNeededChipAfter++
    if (!feePaid) continue
    c.paid++
    if (badge) c.publicBadge++
    if (!state.has(t.id)) c.paidFlagMissing++
    else if (digestOf.get(t.id) !== want) c.paidFlagStale++
    const before = oldStatus(true, ok)
    const after = tutorStatusFact('pending', {
      feePaid: true,
      verified: badge,
      notVerified: adminNotVerifiedReason(true, s, done),
      stage,
      missing: missingDocs({ ...pd, split, cnicNumber }),
    })
    if (before === 'Verified') c.paidVerifiedLabelBefore++
    if (before === 'Pending: CNIC missing') c.paidCnicMissingBefore++
    if ((before === 'Verified') !== badge) c.paidWrongLabelBefore++
    if (ok === 'none') c.paidDocsMissingBefore++
    if (after === 'Verified') c.paidVerifiedLabelAfter++
    if ((after === 'Verified') !== badge) c.paidWrongLabelAfter++
    if (nk === 'none') c.paidDocsMissingAfter++
    if (nk === 'not_needed') c.paidDocsNotNeededAfter++
  }
  console.log(`Settings: CNIC photos ${split.cnic_photos === 'after' ? 'After fee' : 'Before fee'}`)
  console.log(`Tutors counted on People: ${c.tutors} · paid: ${c.paid} · paid with the public Verified badge now: ${c.publicBadge}`)
  console.log(`Paid tutors' stored Before-fee flag: missing ${c.paidFlagMissing} · from older settings ${c.paidFlagStale}`)
  console.log('')
  console.log('Paid tutors — member page "Tutor status"')
  console.log(`  before: "Verified" ${c.paidVerifiedLabelBefore} · "Pending: CNIC Missing" ${c.paidCnicMissingBefore} · label not matching the public badge ${c.paidWrongLabelBefore}`)
  console.log(`  after:  "Verified" ${c.paidVerifiedLabelAfter} · label not matching the public badge ${c.paidWrongLabelAfter}`)
  console.log('Paid tutors — "Documents"')
  console.log(`  before: "Missing" ${c.paidDocsMissingBefore}`)
  console.log(`  after:  "Missing" ${c.paidDocsMissingAfter} · "Not needed" ${c.paidDocsNotNeededAfter}`)
  console.log('')
  console.log('All counted tutors')
  console.log(`  Documents to approve (Overview to-do, tutor rows): before ${c.docsToApproveBefore} · after ${c.docsToApproveAfter}`)
  console.log(`  Documents "Missing" (CNIC missing chip): before ${c.docsMissingChipBefore} · after ${c.docsMissingChipAfter} (+ "Not needed" ${c.docsNotNeededChipAfter})`)
  console.log(`  People stage "Documents missing" (unpaid; already followed the settings in PR-35): ${c.stageMissing}`)
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error('FAILED:', e instanceof Error ? e.message : e)
    process.exit(1)
  },
)
