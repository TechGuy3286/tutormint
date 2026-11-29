/**
 * scripts/report-pr23-stages.ts — READ-ONLY (PR-23, owner 29 Nov 2026).
 *
 * From the same live data, the People stage of every real tutor under the OLD
 * rule (CNIC + profile photo required; Waiting only from 80% completion) and
 * the NEW rule (Documents missing = no CNIC; Waiting whatever the completion;
 * the photo optional):
 *   - who leaves "Documents missing", and where they go (and how many of the
 *     new Waiting are under 80%);
 *   - the stage counts old → new;
 *   - Verified badge old (fee + CNIC and photo submitted, none rejected) →
 *     new (fee + CNIC approved), and "Paid, not verified" by reason;
 *   - how tutors without a profile photo got past the photo step (C.5): the
 *     onboarding photo step reads tutor_profiles.avatar_url, the review reads
 *     profiles.avatar_url; and accounts older than the photo step.
 * Counts only — never a name, phone, email, CNIC number or file address.
 *   npx tsx --env-file=.env.local scripts/report-pr23-stages.ts
 */
import { createClient } from '@supabase/supabase-js'
import { tutorCardStatuses } from '../lib/tutorDocQueueCore'
import { itemState } from '../lib/tutorDocSummaryCore'
import { pipelineStage, type DocState, type PipeStage } from '../lib/tutorPipelineCore'
import { tutorDocStatusesFromProfile } from '../lib/tutorDocStatus'
import { notVerifiedReason, tutorVerifiedBadgeOk, docBlocks, docSubmitted, type TutorDocs } from '../lib/badgeRule'
import { pageAll, pageAllIn } from '../lib/pageAll'

type P = Record<string, unknown> & { id: string }

/** The stage rule before PR-23. */
function oldStage(d: { cnic: DocState; photo: DocState }, feePaid: boolean, completion: number): PipeStage {
  if (feePaid) return 'paid'
  const s = [d.cnic, d.photo]
  if (s.includes('rejected')) return 'rejected'
  if (!s.includes('none') && s.includes('waiting') && completion >= 80) return 'waiting'
  if (s.includes('none') || s.includes('waiting')) return 'missing'
  return 'approved'
}
function oldBadge(feePaid: boolean, docs: TutorDocs): boolean {
  return feePaid && docSubmitted(docs.cnic) && docSubmitted(docs.photo) && !docBlocks(docs.cnic) && !docBlocks(docs.photo)
}

async function main() {
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
  const profiles = await pageAll<P>((from, to) =>
    admin
      .from('profiles')
      .select('id, role, created_at, is_seed, is_team_account, is_test_name, hidden_from_public, is_suspended, is_banned, merged_into, erased_at, profile_completion, verification_state, verification_rejection_reason, cnic_verified_at, cnic_number, cnic_image_path, avatar_url, profile_pic_status, profile_pic_reason, profile_pic_rereview_at, selfie_status, selfie_reason')
      .eq('role', 'tutor')
      .order('id')
      .range(from, to) as never,
  )
  const { data: erasures } = await admin.from('account_erasures').select('member_id').in('status', ['scheduled', 'failed', 'done'])
  const erase = new Set((erasures ?? []).map((e) => e.member_id as string))
  const real = profiles.filter((p) => !p.is_seed && !p.is_team_account && !p.is_test_name && !p.hidden_from_public && !p.merged_into && !p.erased_at && !erase.has(p.id))
  const ids = real.map((p) => p.id)
  const tps = await pageAllIn<P, string>(ids, (part, from, to) => admin.from('tutor_profiles').select('id, verified_fee_paid_at, avatar_url, onboarded_at').in('id', part).order('id').range(from, to) as never)
  const tp = new Map(tps.map((t) => [t.id, t]))
  const docs = await pageAllIn<P, string>(ids, (part, from, to) =>
    admin.from('user_documents').select('id, user_id, kind, status').in('kind', ['selfie', 'cnic']).in('status', ['active', 'review']).in('user_id', part).order('id').range(from, to) as never,
  )
  const has = (uid: string, kind: string, status: string) => docs.some((d) => d.user_id === uid && d.kind === kind && d.status === status)

  const order: PipeStage[] = ['missing', 'waiting', 'rejected', 'approved', 'paid']
  const so: Record<string, number> = {}
  const sn: Record<string, number> = {}
  const leftMissing: Record<string, number> = {}
  let leftMissingUnder80 = 0
  let stayMissing = 0
  let badgeOld = 0
  let badgeNew = 0
  const notVerified: Record<string, number> = {}
  const noPhoto = { total: 0, tutorAvatarOnly: 0, onboarded: 0, before17Sep: 0 }
  for (const p of real) {
    if (p.is_suspended || p.is_banned) continue
    const t = tp.get(p.id)
    const feePaid = !!t?.verified_fee_paid_at
    const statuses = tutorCardStatuses({
      ...(p as never as Record<string, string | null>),
      hasSelfieFile: has(p.id, 'selfie', 'active'),
      hasCnicFile: has(p.id, 'cnic', 'active'),
      hasCnicReview: has(p.id, 'cnic', 'review'),
      hasSelfieReview: has(p.id, 'selfie', 'review'),
    } as never)
    const d = { cnic: itemState(statuses.cnic), photo: itemState(statuses.profilePic), selfie: itemState(statuses.selfie) }
    const completion = Number(p.profile_completion ?? 0)
    const o = oldStage(d, feePaid, completion)
    const n = pipelineStage({ ...d, feePaid, completion })
    so[o] = (so[o] ?? 0) + 1
    sn[n] = (sn[n] ?? 0) + 1
    if (o === 'missing' && n !== 'missing') {
      leftMissing[n] = (leftMissing[n] ?? 0) + 1
      if (n === 'waiting' && completion < 80) leftMissingUnder80++
    }
    if (o === 'missing' && n === 'missing') stayMissing++
    const td = tutorDocStatusesFromProfile(p as never, has(p.id, 'selfie', 'active'))
    if (oldBadge(feePaid, td)) badgeOld++
    if (tutorVerifiedBadgeOk(feePaid, td)) badgeNew++
    const why = notVerifiedReason(feePaid, td)
    if (why) notVerified[why] = (notVerified[why] ?? 0) + 1
    if (d.photo === 'none') {
      noPhoto.total++
      if (String(t?.avatar_url ?? '').trim()) noPhoto.tutorAvatarOnly++
      if (t?.onboarded_at) noPhoto.onboarded++
      if (String(p.created_at ?? '') < '2026-09-17') noPhoto.before17Sep++
    }
  }
  console.log(`real tutors (not suspended/banned/erase): ${Object.values(sn).reduce((a, b) => a + b, 0)}`)
  console.log('stages old:', order.map((s) => `${s} ${so[s] ?? 0}`).join(' · '))
  console.log('stages new:', order.map((s) => `${s} ${sn[s] ?? 0}`).join(' · '))
  console.log(`left Documents missing: ${Object.values(leftMissing).reduce((a, b) => a + b, 0)} →`, JSON.stringify(leftMissing), `(of the new Waiting, under 80%: ${leftMissingUnder80}); stayed (no CNIC): ${stayMissing}`)
  console.log(`Verified badge: old ${badgeOld} → new ${badgeNew}`)
  console.log('Paid, not verified:', JSON.stringify(notVerified))
  console.log('no profile photo:', JSON.stringify(noPhoto))
}

main().then(() => process.exit(0), (e) => { console.error(e instanceof Error ? e.message : 'failed'); process.exit(1) })
