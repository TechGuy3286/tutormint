/**
 * scripts/report-pr25-stages.ts — READ-ONLY (PR-25, owner 30 Nov 2026).
 *
 * From the same live data, every real tutor under the PR-23/24 rule and the
 * PR-25 rule (the CNIC alone decides; a photo waiting beside an approved CNIC
 * no longer holds a tutor in "Waiting for approval"):
 *   - People stage counts old → new, and how many moved to "Approved, fee pending";
 *   - Verified (fee paid + CNIC approved) count;
 *   - the member page's Documents word old → new, and how many tutors with an
 *     APPROVED CNIC still read "Partly approved" / "Not uploaded" / a
 *     "documents missing" status line under each rule (new must be 0).
 * Writes nothing — only derived statuses are computed here; the stored People
 * rows are rebuilt by the admin summary cron with the deployed code.
 * Counts only — never a name, phone, email, CNIC number or file address.
 *   npx tsx --env-file=.env.local scripts/report-pr25-stages.ts
 */
import { createClient } from '@supabase/supabase-js'
import { tutorCardStatuses, type CardStatuses } from '../lib/tutorDocQueueCore'
import { docSummary, itemState, type DocSummaryKind } from '../lib/tutorDocSummaryCore'
import { pipelineStage, type DocState, type PipeStage } from '../lib/tutorPipelineCore'
import { tutorDocStatusesFromProfile } from '../lib/tutorDocStatus'
import { tutorVerifiedBadgeOk } from '../lib/badgeRule'
import { DOC_KIND_WORD, tutorStatusFact } from '../lib/memberPageCore'
import { pageAll, pageAllIn } from '../lib/pageAll'
import { DEFAULT_SPLIT } from '../lib/onboardingSettingsCore'
/** The PR-25 report: CNIC photos read as Before fee (its rule at the time). */
const split = { ...DEFAULT_SPLIT, cnic_photos: 'before' as const }

type P = Record<string, unknown> & { id: string }

/** The PR-23 stage rule (a photo waiting kept the tutor in Waiting). */
function oldStage(d: { cnic: DocState; photo: DocState }, feePaid: boolean): PipeStage {
  if (feePaid) return 'paid'
  if (d.cnic === 'rejected' || d.photo === 'rejected') return 'rejected'
  if (d.cnic === 'none') return 'missing'
  if (d.cnic === 'waiting' || d.photo === 'waiting') return 'waiting'
  return 'approved'
}

/** The PR-24 Documents summary kind (all three required; "k of 3 approved"). */
function oldKind(s: CardStatuses): DocSummaryKind {
  const st = [itemState(s.cnic), itemState(s.profilePic), itemState(s.selfie)]
  if (st.includes('rejected')) return 'rejected'
  if (st.includes('waiting')) return 'waiting'
  if (st.every((x) => x === 'approved')) return 'approved'
  if (st.includes('approved')) return 'partial'
  return 'none'
}
const OLD_WORD: Record<DocSummaryKind, string> = { approved: 'Approved', waiting: 'Waiting for approval', partial: 'Partly approved', rejected: 'Rejected', none: 'Not uploaded', not_needed: 'Not needed' }
function oldStatusLine(feePaid: boolean, kind: DocSummaryKind): string {
  if (feePaid && kind === 'approved') return 'Verified'
  const why: string[] = []
  if (!feePaid) why.push('fee not paid')
  if (kind === 'waiting') why.push('documents waiting')
  if (kind === 'rejected') why.push('documents rejected')
  if (kind === 'none' || kind === 'partial') why.push('documents missing')
  return why.length ? `Pending: ${why.join(' · ')}` : 'Pending'
}

async function main() {
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
  const profiles = await pageAll<P>((from, to) =>
    admin
      .from('profiles')
      .select('id, role, is_seed, is_team_account, is_test_name, hidden_from_public, is_suspended, is_banned, merged_into, erased_at, verification_state, verification_rejection_reason, cnic_verified_at, cnic_number, cnic_image_path, avatar_url, profile_pic_status, profile_pic_reason, profile_pic_rereview_at, selfie_status, selfie_reason')
      .eq('role', 'tutor')
      .order('id')
      .range(from, to) as never,
  )
  const { data: erasures } = await admin.from('account_erasures').select('member_id').in('status', ['scheduled', 'failed', 'done'])
  const erase = new Set((erasures ?? []).map((e) => e.member_id as string))
  const real = profiles.filter((p) => !p.is_seed && !p.is_team_account && !p.is_test_name && !p.hidden_from_public && !p.merged_into && !p.erased_at && !erase.has(p.id))
  const ids = real.map((p) => p.id)
  const tps = await pageAllIn<P, string>(ids, (part, from, to) => admin.from('tutor_profiles').select('id, verified_fee_paid_at').in('id', part).order('id').range(from, to) as never)
  const tp = new Map(tps.map((t) => [t.id, t]))
  const docs = await pageAllIn<P, string>(ids, (part, from, to) =>
    admin.from('user_documents').select('id, user_id, kind, status').in('kind', ['selfie', 'cnic']).in('status', ['active', 'review']).in('user_id', part).order('id').range(from, to) as never,
  )
  const has = (uid: string, kind: string, status: string) => docs.some((d) => d.user_id === uid && d.kind === kind && d.status === status)

  const order: PipeStage[] = ['missing', 'waiting', 'rejected', 'approved', 'paid']
  const so: Record<string, number> = {}
  const sn: Record<string, number> = {}
  const moves: Record<string, number> = {}
  const wo: Record<string, number> = {}
  const wn: Record<string, number> = {}
  let verified = 0
  let cnicApproved = 0
  const badOld = { partlyOrNotUploaded: 0, documentsMissingLine: 0 }
  const badNew = { partlyOrNotUploaded: 0, documentsMissingLine: 0 }
  let n = 0
  for (const p of real) {
    if (p.is_suspended || p.is_banned) continue
    n++
    const feePaid = !!tp.get(p.id)?.verified_fee_paid_at
    const statuses = tutorCardStatuses({
      ...(p as never as Record<string, string | null>),
      hasSelfieFile: has(p.id, 'selfie', 'active'),
      hasCnicFile: has(p.id, 'cnic', 'active'),
      hasCnicReview: has(p.id, 'cnic', 'review'),
      hasSelfieReview: has(p.id, 'selfie', 'review'),
    } as never)
    const d = { cnic: itemState(statuses.cnic), photo: itemState(statuses.profilePic), selfie: itemState(statuses.selfie) }
    const o = oldStage(d, feePaid)
    const s = pipelineStage({ ...d, feePaid, completion: 100 })
    so[o] = (so[o] ?? 0) + 1
    sn[s] = (sn[s] ?? 0) + 1
    if (o !== s) moves[`${o} → ${s}`] = (moves[`${o} → ${s}`] ?? 0) + 1
    if (tutorVerifiedBadgeOk(feePaid, tutorDocStatusesFromProfile(p as never, has(p.id, 'selfie', 'active')))) verified++

    const ok = oldKind(statuses)
    const nk = docSummary(statuses, null, split).kind
    wo[OLD_WORD[ok]] = (wo[OLD_WORD[ok]] ?? 0) + 1
    wn[DOC_KIND_WORD[nk]] = (wn[DOC_KIND_WORD[nk]] ?? 0) + 1
    if (d.cnic === 'approved') {
      cnicApproved++
      if (ok === 'partial' || ok === 'none') badOld.partlyOrNotUploaded++
      if (/documents missing/i.test(oldStatusLine(feePaid, ok))) badOld.documentsMissingLine++
      if (nk === 'partial' || nk === 'none') badNew.partlyOrNotUploaded++
      if (/documents missing|cnic missing/i.test(tutorStatusFact('pending', { feePaid, verified: feePaid && nk === 'approved', notVerified: null, stage: pipelineStage({ ...d, feePaid, completion: 100, split }), missing: [] }))) badNew.documentsMissingLine++
    }
  }
  console.log(`real tutors (not suspended/banned/erase): ${n}; CNIC approved: ${cnicApproved}`)
  console.log('stages PR-23:', order.map((s) => `${s} ${so[s] ?? 0}`).join(' · '))
  console.log('stages PR-25:', order.map((s) => `${s} ${sn[s] ?? 0}`).join(' · '))
  console.log('moved:', JSON.stringify(moves))
  console.log(`Verified (fee paid + CNIC approved): ${verified}`)
  console.log('Documents word PR-24:', JSON.stringify(wo))
  console.log('Documents word PR-25:', JSON.stringify(wn))
  console.log('CNIC approved but "Partly approved"/"Not uploaded" — old', badOld.partlyOrNotUploaded, '→ new', badNew.partlyOrNotUploaded)
  console.log('CNIC approved but a "documents missing" status line — old', badOld.documentsMissingLine, '→ new', badNew.documentsMissingLine)
}

main().then(() => process.exit(0), (e) => { console.error(e instanceof Error ? e.message : 'failed'); process.exit(1) })
