import 'server-only'

// lib/onboardingStateRead.ts — PR-35. Reads the stored "every Before-fee step
// completed" flag (tutor_onboarding_state, written only by lib/onboardingState).
// Kept apart so the badge readers (lib/badgeFacts, lib/entitlements) import no
// writer, revalidation or onboarding loader.

import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { pageAllIn } from '@/lib/pageAll'

/** The tutors (of `ids`) whose stored flag is true; no row = false. A read
 *  failure gives an empty set (the CNIC-approved path still holds). */
export async function readBeforeFeeDone(ids: string[], db?: SupabaseClient | null): Promise<Set<string>> {
  const out = new Set<string>()
  const admin = db ?? createAdminClient()
  const unique = [...new Set(ids.filter(Boolean))]
  if (!admin || unique.length === 0) return out
  try {
    const rows = await pageAllIn(unique, (part, from, to) =>
      admin.from('tutor_onboarding_state').select('tutor_id, before_fee_done').in('tutor_id', part).order('tutor_id').range(from, to),
    )
    for (const r of rows) if (r.before_fee_done) out.add(r.tutor_id as string)
  } catch {
    /* the CNIC-approved path still holds */
  }
  return out
}

export type OnboardingStateRow = { done: boolean; missing: string[]; incomplete: string[] }

/** The stored rows for these tutors (Before-fee missing keys, completion items
 *  still to do — the People nudges). */
export async function readOnboardingState(ids: string[], db?: SupabaseClient | null): Promise<Map<string, OnboardingStateRow>> {
  const out = new Map<string, OnboardingStateRow>()
  const admin = db ?? createAdminClient()
  const unique = [...new Set(ids.filter(Boolean))]
  if (!admin || unique.length === 0) return out
  try {
    const rows = await pageAllIn(unique, (part, from, to) =>
      admin.from('tutor_onboarding_state').select('tutor_id, before_fee_done, missing, incomplete').in('tutor_id', part).order('tutor_id').range(from, to),
    )
    for (const r of rows) {
      out.set(r.tutor_id as string, {
        done: !!r.before_fee_done,
        missing: (r.missing as string[] | null) ?? [],
        incomplete: (r.incomplete as string[] | null) ?? [],
      })
    }
  } catch {
    /* nudges are a help, never a blocker */
  }
  return out
}
