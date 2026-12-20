// lib/completion.ts
//
// Server-side recompute-and-persist for profiles.profile_completion.
// Every route that writes profile data calls recomputeCompletion() afterwards,
// so the stored percentage can never drift from what the checklist says.

import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { flowFactsByTutor } from '@/lib/onboardingStop'
import {
  calculateParentCompletion,
  tutorCompletionFromFacts,
  type Completion,
} from '@/lib/profileChecklist'

/**
 * Works out the checklist from live data WITHOUT writing anything.
 *
 * Split out of recomputeCompletion so a page can show a tutor where they stand
 * without persisting a side effect. That mattered: the dashboard used to call
 * the writing version on every render, which meant simply opening the
 * dashboard could rewrite profile_completion and, because listing is keyed on
 * that column, drop a tutor out of the public directory as a side effect of
 * looking at a page. Reads read; writes write.
 */
export async function computeCompletion(userId: string): Promise<Completion | null> {
  const supabase = await createClient()

  const { data: profile } = await supabase
    .from('profiles')
    .select(
      'id, role, full_name, city, email, address, cnic_number, cnic_image_path, phone_verified_at',
    )
    .eq('id', userId)
    .maybeSingle()

  if (!profile) return null

  let completion: Completion

  if (profile.role === 'tutor') {
    // THE shared rule over the same facts the onboarding flow, Follow-ups and
    // admin read (lib/onboardingStop flowFactsByTutor → lib/profileRequired), so
    // the stored number and every "what's missing" list agree (owner, 4 Nov 2026).
    const facts = (await flowFactsByTutor(createAdminClient() ?? supabase, [userId])).get(userId)
    if (!facts) return null
    completion = tutorCompletionFromFacts(facts)
  } else {
    completion = calculateParentCompletion({ profile })
  }

  return completion
}

/**
 * Recalculates and PERSISTS profiles.profile_completion.
 *
 * Called from routes that write profile data, so the stored percentage can
 * never drift from what the checklist says. Never call this from a page
 * render.
 */
export async function recomputeCompletion(userId: string): Promise<Completion | null> {
  const completion = await computeCompletion(userId)
  if (!completion) return null

  const supabase = await createClient()
  await supabase
    .from('profiles')
    .update({ profile_completion: completion.percent })
    .eq('id', userId)

  // Start a paused plan the moment the tutor becomes LISTED. Since listing no
  // longer requires 100% completion (migration 86/87 — the fee lists, completion
  // only ranks/indexes), and the directory rule now includes having a subject and
  // a city (PR 3b §1), a tutor can cross into the directory at any completion
  // level — most often by adding the subject or city that was missing. So this
  // runs on every recompute, not only at 100%. Idempotent and cheap: it does
  // anything only for a tutor who is now in the directory AND holds a paused
  // subscription (it checks the role and the paused row itself), so it is safe to
  // call for anyone. A dynamic import keeps the payments module out of the many
  // write routes that call recomputeCompletion but never touch a plan.
  {
    const { activatePausedIfListed } = await import('@/lib/payments/goLive')
    await activatePausedIfListed(userId)
  }

  // PR-35: the stored "every Before-fee step completed" flag (badge, Google).
  {
    const { refreshOnboardingStateSoon } = await import('@/lib/onboardingState')
    await refreshOnboardingStateSoon(userId)
  }

  // The tutor's own cached profile page is rebuilt (push 3, owner 1 Nov 2026).
  {
    const { revalidateTutorProfile } = await import('@/lib/publicRevalidate')
    await revalidateTutorProfile(userId)
  }

  // The landing cache is NOT cleared here any more (owner, 28 Oct 2026 — site
  // speed): every profile save, onboarding's autosave included, cleared it, so
  // it was rarely warm. Listing no longer depends on completion; a tutor's new
  // subject or city reaches the landing pages and sitemap within the shared
  // cache's five minutes (lib/landing LANDING_LIVE_REVALIDATE). Listing changes
  // (fee, moderation, pause, merge, erase) still clear it at once.

  return completion
}
