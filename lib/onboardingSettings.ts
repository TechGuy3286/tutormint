import 'server-only'

// lib/onboardingSettings.ts — PR-35 Part A (owner, 20 Dec 2026).
//
// THE one place the Tutor onboarding settings are read and written
// (app_settings 'onboarding.tutor_steps', rules lib/onboardingSettingsCore).
// No row = the defaults (nothing is written for the Owner — they decide).
//
// Owner only: the page (requireOwnerOnly), the API (refuseUnlessOwner) and the
// database (migration 258 restrictive policies) refuse everyone else. Every
// change is in Audit: settings.tutor_onboarding, one line per save with each
// step's old → new. A save re-checks the stored before-fee flag of every paid
// tutor (lib/onboardingState) — the badge and Google indexing follow it.

import { createAdminClient } from '@/lib/supabase/admin'
import { memoize, invalidateMemoTag } from '@/lib/memoCache'
import { pageAll } from '@/lib/pageAll'
import { logAdminAction } from '@/lib/auditLog'
import type { AdminActor } from '@/lib/adminAuth'
import { flowFactsByTutor } from '@/lib/onboardingStop'
import { missingSteps, NEW_FLOW_ORDER, type FlowFacts } from '@/lib/tutorFlow'
import {
  DEFAULT_SPLIT,
  ONBOARDING_SETTING_KEY,
  parseSplit,
  previewCounts,
  serialiseSplit,
  splitChanges,
  splitForTutor,
  type OnboardingPreview,
  type OnboardingSplit,
  type SplitChange,
} from '@/lib/onboardingSettingsCore'

const TAG = 'tutor-onboarding-split'

/** The Owner's split (memoised 60 s per server; a save clears it here). A
 *  read failure gives the defaults — never a blocked tutor. */
export const loadOnboardingSplit = memoize(
  async (): Promise<OnboardingSplit> => {
    const admin = createAdminClient()
    if (!admin) return DEFAULT_SPLIT
    const { data, error } = await admin.from('app_settings').select('value').eq('key', ONBOARDING_SETTING_KEY).maybeSingle()
    if (error) return DEFAULT_SPLIT
    return parseSplit((data?.value as string | null) ?? null)
  },
  ['tutor-onboarding-split'],
  { revalidate: 60, tags: [TAG] },
)

/** PR-42: ONE tutor's split — the Owner's, with the CNIC steps After fee for
 *  a tutor who signed up on or after 1 Jan 2027 (splitForTutor). Every page
 *  that hands a split to one tutor's onboarding screens uses this. */
export async function loadTutorSplit(tutorId: string): Promise<OnboardingSplit> {
  const split = await loadOnboardingSplit()
  const admin = createAdminClient()
  if (!admin) return split
  const { data } = await admin.from('profiles').select('created_at').eq('id', tutorId).maybeSingle()
  return splitForTutor(split, (data?.created_at as string | null) ?? null)
}

/** Before-fee steps still to do (the fee counted) — the preview's measure. */
export function remainingBeforeFee(f: FlowFacts, split: OnboardingSplit): number {
  return missingSteps(f, split, NEW_FLOW_ORDER).length
}

/**
 * Unpaid tutors stuck in onboarding: real tutor accounts (not seed, team,
 * test, hidden, merged, erased, suspended or banned) with the fee unpaid and
 * at least one Before-fee step left under any of `splits`. Read-only.
 */
export async function stuckUnpaidFacts(...splits: OnboardingSplit[]): Promise<Map<string, FlowFacts>> {
  const out = new Map<string, FlowFacts>()
  const admin = createAdminClient()
  if (!admin) return out
  const rows = await pageAll((from, to) =>
    admin
      .from('profiles')
      .select('id, is_seed, is_team_account, is_test_name, hidden_from_public, merged_into, erased_at, is_suspended, is_banned')
      .eq('role', 'tutor')
      .order('id')
      .range(from, to),
  )
  const ids = rows
    .filter((p) => !p.is_seed && !p.is_team_account && !p.is_test_name && !p.hidden_from_public && !p.merged_into && !p.erased_at && !p.is_suspended && !p.is_banned)
    .map((p) => p.id as string)
  const facts = await flowFactsByTutor(admin, ids)
  for (const [id, f] of facts) {
    if (!f.feePaid && splits.some((split) => missingSteps(f, split, NEW_FLOW_ORDER).some((k) => k !== 'verify'))) out.set(id, f)
  }
  return out
}

/** "X tutors currently stuck in onboarding would reach the fee screen sooner"
 *  (or later) — comparing the saved split with `next`. Stuck = stuck under
 *  either split. */
export async function previewOnboardingChange(next: OnboardingSplit): Promise<OnboardingPreview & { changes: SplitChange[] }> {
  const current = await loadOnboardingSplit()
  const changes = splitChanges(current, next)
  if (changes.length === 0) return { sooner: 0, later: 0, message: 'Nothing changes.', changes }
  const stuck = await stuckUnpaidFacts(current, next)
  return { ...previewCounts([...stuck.values()], remainingBeforeFee, current, next), changes }
}

export type SaveOnboardingResult =
  | { ok: true; changes: SplitChange[]; preview: OnboardingPreview }
  | { ok: false; status: number; error: string }

export async function saveOnboardingSplit(actor: AdminActor, next: OnboardingSplit): Promise<SaveOnboardingResult> {
  if (actor.adminRole !== 'owner') return { ok: false, status: 403, error: 'Only the Owner can change this.' }
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now.' }
  invalidateMemoTag(TAG)
  const current = await loadOnboardingSplit()
  const changes = splitChanges(current, next)
  if (changes.length === 0) return { ok: true, changes, preview: { sooner: 0, later: 0, message: 'Nothing changes.' } }
  const preview = await previewOnboardingChange(next)
  const { error } = await admin
    .from('app_settings')
    .upsert({ key: ONBOARDING_SETTING_KEY, value: serialiseSplit(next), updated_at: new Date().toISOString(), updated_by: actor.id }, { onConflict: 'key' })
  if (error) return { ok: false, status: 400, error: 'That did not save. Please try again.' }
  invalidateMemoTag(TAG)
  await logAdminAction({
    actorId: actor.id,
    actorRole: actor.adminRole,
    actorEmail: actor.email,
    action: 'settings.tutor_onboarding',
    targetType: 'app_setting',
    targetId: ONBOARDING_SETTING_KEY,
    detail: { changes: changes.map((c) => ({ step: c.key, from: c.from, to: c.to })), sooner: preview.sooner, later: preview.later },
  })
  // The badge and Google indexing follow the new split: re-check every paid
  // tutor's stored before-fee flag now (the 5-minute job is the safety net).
  const { refreshAllPaidOnboardingState } = await import('@/lib/onboardingState')
  await refreshAllPaidOnboardingState(next).catch((e) => console.error('[tutor-onboarding] badge re-check failed:', e instanceof Error ? e.message : 'unknown'))
  return { ok: true, changes, preview }
}
