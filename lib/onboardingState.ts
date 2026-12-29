import 'server-only'

// lib/onboardingState.ts — PR-35 Part B (owner, 20 Dec 2026).
//
// The Verified badge = the fee paid + every step set to "Before fee" completed
// (lib/badgeRule tutorVerifiedBadgeOk; a Before-fee document counts once staff
// APPROVE it). "Every Before-fee step completed" is worked out HERE, in
// TypeScript, from the Owner's split (lib/onboardingSettingsCore) and the same
// step tests as onboarding (lib/profileRequired beforeFeeStatus), and stored
// per tutor in tutor_onboarding_state (migration 258, service role only). The
// database's badge/indexing copies (listed_tutor_slugs, the rank cache,
// rank_tutors_live) read the stored flag, so one rule decides everywhere.
//
// Kept current: on every tutor profile save, onboarding save and staff
// document decision (refreshOnboardingStateSoon), for every paid tutor when the
// Owner saves the settings, and by the 5-minute cron (stale rows: a different
// split digest, a profile change after the check, or no row yet). A changed
// flag refreshes the tutor's rank-cache row and rebuilds their profile page
// and the tutor listings. Ids and booleans only — nothing personal is logged.

import { createAdminClient } from '@/lib/supabase/admin'
import { pageAll, pageAllIn } from '@/lib/pageAll'
import { flowFactsByTutor } from '@/lib/onboardingStop'
import { beforeFeeStatus, tutorCompletion, type DocApprovals } from '@/lib/profileRequired'
import { splitDigest, type OnboardingSplit } from '@/lib/onboardingSettingsCore'
import { isDocPeriodCohort } from '@/lib/docPeriodCore'
import { deriveCnicStatus } from '@/lib/cnicStatus'
import { refreshRankCacheFor } from '@/lib/rankCache'
import { revalidatePublicTutors, revalidateTutorProfile } from '@/lib/publicRevalidate'

type Admin = NonNullable<ReturnType<typeof createAdminClient>>

export type StoredState = { done: boolean; missing: string[]; digest: string }

export { readBeforeFeeDone } from '@/lib/onboardingStateRead'

async function approvalsFor(admin: Admin, ids: string[]): Promise<Map<string, DocApprovals>> {
  const out = new Map<string, DocApprovals>()
  const rows = await pageAllIn(ids, (part, from, to) =>
    admin
      .from('profiles')
      .select('id, verification_state, cnic_verified_at, cnic_number, cnic_image_path, verification_rejection_reason, profile_pic_status, profile_pic_reason, selfie_status')
      .in('id', part)
      .order('id')
      .range(from, to),
  )
  const blank = (v: unknown) => !(typeof v === 'string' && v.trim())
  for (const p of rows) {
    const cnicApproved = deriveCnicStatus(p as never) === 'approved'
    const cnicState = String(p.verification_state ?? '').toLowerCase()
    const photoState = String(p.profile_pic_status ?? '').toLowerCase()
    // lib/badgeRule docBlocks: rejected, or a rejection reason not yet cleared
    // by an approval (a re-upload awaiting review).
    const cnicBlocks = !cnicApproved && (cnicState === 'rejected' || !blank(p.verification_rejection_reason))
    const photoBlocks = photoState !== 'approved' && (photoState === 'rejected' || !blank(p.profile_pic_reason))
    out.set(p.id as string, {
      cnicPhotosApproved: cnicApproved,
      photoApproved: photoState === 'approved',
      selfieApproved: String(p.selfie_status ?? '').toLowerCase() === 'approved',
      rejected: cnicBlocks || photoBlocks,
    })
  }
  return out
}

export type ComputedState = { writes: Record<string, unknown>[]; changed: string[]; checked: number }

/** Work out the flag for these tutors against `split` WITHOUT writing (PR-36:
 *  the data op's dry run reads it; refreshOnboardingState stores it).
 *  `changed` = paid tutors whose stored flag would move. */
export async function computeOnboardingState(ids: string[], s: OnboardingSplit): Promise<ComputedState> {
  const admin = createAdminClient()
  const unique = [...new Set(ids)]
  if (!admin || unique.length === 0) return { writes: [], changed: [], checked: 0 }
  const digest = splitDigest(s)
  const [facts, approvals, existing] = await Promise.all([
    flowFactsByTutor(admin, unique),
    approvalsFor(admin, unique),
    pageAllIn(unique, (part, from, to) =>
      admin.from('tutor_onboarding_state').select('tutor_id, before_fee_done, missing, digest').in('tutor_id', part).order('tutor_id').range(from, to),
    ),
  ])
  const before = new Map(existing.map((r) => [r.tutor_id as string, r]))
  const now = new Date().toISOString()
  const writes: Record<string, unknown>[] = []
  const changed: string[] = []
  for (const [id, f] of facts) {
    const appr = approvals.get(id) ?? { cnicPhotosApproved: false, photoApproved: false, selfieApproved: false, rejected: false }
    const st = beforeFeeStatus(f, appr, s)
    // PR-42: a tutor who signed up on or after 1 Jan 2027 gets the Verified
    // badge the moment the fee is paid, with no documents — only a rejected
    // CNIC or photo pauses it (the lock is the document period's own rule,
    // lib/docPeriodCore periodBlocksBadge, read beside this flag).
    const done = isDocPeriodCohort(f.signedUpAt) ? !appr.rejected : st.done
    const old = before.get(id)
    const flagChanged = !!old?.before_fee_done !== done
    if (flagChanged && f.feePaid) changed.push(id)
    const incomplete = tutorCompletion(f).missing.map((m) => m.key).filter((k) => k !== 'verify')
    writes.push({ tutor_id: id, before_fee_done: done, missing: st.missing, incomplete, digest, checked_at: now })
  }
  return { writes, changed, checked: facts.size }
}

/** Work out and store the flag for these tutors; returns the ids whose flag
 *  changed. `split` defaults to the Owner's saved one. */
export async function refreshOnboardingState(ids: string[], split?: OnboardingSplit, opts: { revalidate?: boolean } = {}): Promise<{ checked: number; changed: string[] }> {
  const admin = createAdminClient()
  const unique = [...new Set(ids)]
  if (!admin || unique.length === 0) return { checked: 0, changed: [] }
  const s = split ?? (await (await import('@/lib/onboardingSettings')).loadOnboardingSplit())
  const { writes, changed, checked } = await computeOnboardingState(unique, s)
  for (let i = 0; i < writes.length; i += 500) {
    const { error } = await admin.from('tutor_onboarding_state').upsert(writes.slice(i, i + 500), { onConflict: 'tutor_id' })
    if (error) console.error(`[onboarding-state] write failed code=${error.code ?? '?'}`)
  }
  if (changed.length > 0 && opts.revalidate !== false) {
    // The badge moved for these paid tutors: their ranking row, profile page
    // and the tutor listings.
    for (let i = 0; i < changed.length; i += 200) await refreshRankCacheFor(changed.slice(i, i + 200))
    for (const id of changed.slice(0, 200)) await revalidateTutorProfile(id)
    revalidatePublicTutors()
  }
  return { checked, changed }
}

/** After a save or a document decision. Never throws, never slows a save by
 *  more than one tutor's read. */
export async function refreshOnboardingStateSoon(tutorId: string): Promise<void> {
  try {
    await refreshOnboardingState([tutorId])
  } catch (e) {
    console.error('[onboarding-state] refresh failed (caller unaffected):', e instanceof Error ? e.name : 'unknown')
  }
}

async function paidTutorIds(admin: Admin): Promise<string[]> {
  const rows = await pageAll((from, to) =>
    admin.from('tutor_profiles').select('id').not('verified_fee_paid_at', 'is', null).order('id').range(from, to),
  )
  return rows.map((r) => r.id as string)
}

/** Every paid tutor, against `split` (a settings save). */
export async function refreshAllPaidOnboardingState(split?: OnboardingSplit): Promise<{ checked: number; changed: number }> {
  const admin = createAdminClient()
  if (!admin) return { checked: 0, changed: 0 }
  const ids = await paidTutorIds(admin)
  let checked = 0
  let changed = 0
  for (let i = 0; i < ids.length; i += 300) {
    const r = await refreshOnboardingState(ids.slice(i, i + 300), split)
    checked += r.checked
    changed += r.changed.length
  }
  return { checked, changed }
}

/** The 5-minute cron: paid tutors whose stored flag is stale — no row, a
 *  different split, a tutor-profile change after the last check, or a check
 *  older than 6 hours (member-row changes with no save hook, e.g. a WhatsApp
 *  number changed by staff, are caught by then). */
export async function refreshStaleOnboardingState(limit = 600): Promise<{ checked: number; changed: number }> {
  const admin = createAdminClient()
  if (!admin) return { checked: 0, changed: 0 }
  const split = await (await import('@/lib/onboardingSettings')).loadOnboardingSplit()
  const digest = splitDigest(split)
  const ids = await paidTutorIds(admin)
  const [state, tps] = await Promise.all([
    pageAllIn(ids, (part, from, to) => admin.from('tutor_onboarding_state').select('tutor_id, digest, checked_at').in('tutor_id', part).order('tutor_id').range(from, to)),
    pageAllIn(ids, (part, from, to) => admin.from('tutor_profiles').select('id, updated_at').in('id', part).order('id').range(from, to)),
  ])
  const st = new Map(state.map((r) => [r.tutor_id as string, r]))
  const touched = new Map(tps.map((r) => [r.id as string, (r.updated_at as string | null) ?? '']))
  const oldBefore = new Date(Date.now() - 6 * 3_600_000).toISOString()
  const stale = ids.filter((id) => {
    const r = st.get(id)
    if (!r || r.digest !== digest) return true
    const at = (r.checked_at as string | null) ?? ''
    return at < oldBefore || (touched.get(id) ?? '') > at
  })
  let changed = 0
  const pick = stale.slice(0, limit)
  for (let i = 0; i < pick.length; i += 300) changed += (await refreshOnboardingState(pick.slice(i, i + 300), split)).changed.length
  return { checked: pick.length, changed }
}
