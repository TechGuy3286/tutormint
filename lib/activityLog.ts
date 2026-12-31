// lib/activityLog.ts
//
// The member activity timeline (CLAUDE.md calls the table user_activity_log
// and the helper lib/activity.ts; this file is the helper, named per the task
// brief).
//
// Written from server code paths only, through the service-role client. The
// table has a SELECT policy only, so entries cannot be edited or removed by
// anything holding the anon key.
//
// PRIVACY: message events record a thread id and nothing else. Message bodies
// never enter this table. Admin access to content exists only through the
// reports queue when a participant reports a thread.

import { createAdminClient } from '@/lib/supabase/admin'
import { markSummaryDirty } from '@/lib/summaryDirty'
import { DIRTY_IGNORED_EVENTS } from '@/lib/adminSummaryCore'
import { eventRebuildsProfile } from '@/lib/publicRevalidateCore'

export type ActivityEvent =
  | 'registered'
  // PR-20: a signed-in member sent the /contact form (no message text is logged).
  | 'contact_message_sent'
  | 'second_role_created'
  | 'login'
  | 'otp_verified'
  | 'profile_updated'
  // Every required onboarding step answered (owner, 15 Oct 2026; lib/onboardingDone).
  | 'onboarding_done'
  // PR-42: a new-group tutor's account paused for missing CNIC documents /
  // unlocked the moment all three were uploaded (ids only).
  | 'doc_period_locked'
  | 'doc_period_unlocked'
  // PR-42 Part B: an unpaid tutor tapped Apply / View number, saw the
  // "Verify your account to apply" sheet, pressed Verify now (ids only).
  | 'verify_sheet_tap'
  | 'verify_sheet_shown'
  | 'verify_sheet_verify_now'
  // PR-43: the daily tuition swipe deck (ids and a paid flag only).
  | 'deck_shown'
  | 'deck_closed'
  | 'deck_swipe_apply'
  | 'deck_swipe_skip'
  | 'deck_sheet'
  | 'deck_applied'
  | 'deck_limit'
  // PR-46: the application-limit sheet shown / "See Premium|Featured" tapped (tier only).
  | 'limit_sheet_shown'
  | 'limit_sheet_see_plans'
  | 'completion_changed'
  | 'subjects_changed'
  | 'document_uploaded'
  // Staff unlocked an approved CNIC / selfie for one re-upload (9 Oct 2026).
  | 'document_unlocked'
  // Staff followed up a stuck sign-up on WhatsApp / by call (9 Oct 2026).
  | 'follow_up_sent'
  | 'follow_up_undone'
  // Two accounts of the same person merged / the merge undone (owner, 26 Oct 2026).
  | 'account_merged'
  | 'account_merge_undone'
  | 'video_submitted'
  | 'verification_submitted'
  | 'verification_decision_received'
  | 'job_posted'
  | 'seeded_contact_messaged'
  | 'job_edited'
  | 'job_closed'
  | 'application_submitted'
  | 'application_withdrawn'
  // Staff moved an application to a new stage (owner, 22 Oct 2026).
  | 'application_stage_changed'
  // A WhatsApp follow-up on one of their applications (owner, 22 Oct 2026, v3).
  // Recipient type only (parent | tutor) — never a number.
  | 'application_follow_up'
  | 'application_follow_up_undone'
  | 'demo_requested'
  | 'demo_accepted'
  | 'demo_declined'
  | 'demo_completed'
  | 'demo_feedback_edited'
  | 'message_sent'
  | 'shortlist_added'
  | 'shortlist_removed'
  // T4 growth instrumentation. Both are written to the VIEWER's own timeline
  // and never carry personal data about anyone else: profile_viewed records
  // which tutor was opened, search_performed records the filters used and how
  // many results came back -- never the free-text query.
  | 'profile_viewed'
  | 'search_performed'
  // Block and report, given and received. CLAUDE.md's timeline spec asks
  // for both sides: the admin timeline in T7 has to be able to explain why
  // two members suddenly stopped being able to reach each other.
  | 'blocked'
  | 'blocked_by'
  | 'unblocked'
  | 'reported'
  | 'reported_by'
  | 'payment_submitted'
  | 'payment_rejected'
  // The member cancelled a checkout they started (owner, 17 Oct 2026).
  | 'checkout_cancelled'
  // The one-time Rs 199 verification fee — recorded DISTINCTLY from a plan
  // purchase so revenue counts it but the re-subscription metric never does.
  | 'verification_fee_paid'
  | 'refund_recorded'
  | 'fee_flag_cleared'
  | 'plan_purchased'
  | 'plan_expiring'
  | 'plan_granted'
  | 'plan_revoked'
  | 'plan_expired'
  | 'suspended'
  | 'unsuspended'
  // Part 4 — permanent ban, distinct from suspension; official Team message.
  | 'banned'
  | 'unbanned'
  | 'admin_message_received'
  // T7a — moderation outcomes and staff lifecycle.
  | 'warned'
  | 'report_resolved'
  | 'staff_created'
  | 'staff_role_changed'
  | 'account_self_paused'
  | 'account_self_restored'
  | 'staff_suspended'
  | 'staff_reactivated'
  // Suspending a staff member now revokes the role and returns them to an
  // ordinary member (owner, 14 Sep 2026); the older two are kept for history.
  | 'staff_removed'
  | 'video_visibility_changed'
  // T7b — imported accounts and the claim flow.
  | 'imported'
  | 'password_changed'
  | 'terms_accepted'
  | 'profile_claimed'
  // T8a — email confirmation and notification preferences.
  | 'email_confirmed'
  | 'email_preferences_changed'
  // "Send me updates on WhatsApp" turned on or off on Edit Profile (PR-06).
  | 'whatsapp_updates_changed'
  | 'main_subject_changed'
  // A tutor downloaded their CV PDF (the Verified-gated conversion feature).
  | 'cv_downloaded'
  // A tutor chose their CV accent colour (owner, 24 Oct 2026).
  | 'cv_accent_changed'
  // A tutor saved / unsaved a tuition (the tutor-side shortlist).
  | 'saved_job_added'
  | 'saved_job_removed'
  // Parent reviews (owner, 27 Oct 2026): a parent left one (pending), and the
  // Owner's decision on it reached the tutor / the parent.
  | 'review_submitted'
  | 'review_approved'
  | 'review_rejected'

export async function logActivity(params: {
  userId: string
  event: ActivityEvent
  targetType?: string
  targetId?: string
  meta?: Record<string, unknown>
}): Promise<void> {
  const admin = createAdminClient()
  if (!admin) {
    console.error('[activity] service-role client unavailable; event NOT recorded', params.event)
    return
  }

  const { error } = await admin.from('user_activity_log').insert({
    user_id: params.userId,
    event: params.event,
    target_type: params.targetType ?? null,
    target_id: params.targetId ?? null,
    meta: params.meta ?? {},
  })

  if (error) console.error('[activity] failed to record', params.event, error.message)
  // Admin badges, the Overview and the admin lists are pre-calculated (lib/adminSummary).
  await markSummaryDirty(params.event)
  // A member's own change rebuilds their cached profile page (push 3, owner
  // 1 Nov 2026); sign-ins, searches, messages and views change nothing on it.
  if (!DIRTY_IGNORED_EVENTS.has(params.event)) {
    // PR-15: only an event that changes what a visitor sees rebuilds the page
    // (an application, a message or a payment attempt does not).
    if (eventRebuildsProfile(params.event)) {
      const { revalidateTutorProfile } = await import('@/lib/publicRevalidate')
      await revalidateTutorProfile(params.userId)
    }
    // Their People card moves at once, whatever the change (PR-02).
    const { syncPipelineSoon } = await import('@/lib/pipelineSyncHook')
    await syncPipelineSoon(params.userId)
  }
}

/**
 * search_performed, collapsed.
 *
 * A typeahead re-renders the results page on every debounced keystroke, so the
 * naive call site writes one timeline row per pause -- seven rows for somebody
 * typing "physics". That is noise in the member's own timeline and, worse, it
 * would inflate the demand signal the T9 content queue reads.
 *
 * The free-text query is deliberately NOT part of the recorded meta (it never
 * has been), which makes the collapse simple and exact: refining the text
 * changes nothing in the payload, so consecutive renders produce an identical
 * filter set and only the first is kept. Changing an actual filter -- a
 * subject, a city -- changes the payload and is recorded as the separate
 * search it is.
 *
 * `results` is compared loosely: it moves as the text narrows, and treating a
 * count change as a new search would defeat the whole thing.
 */
export async function logSearchPerformed(params: {
  userId: string
  surface: string
  filters: Record<string, unknown>
  results: number
  /** PR-22: the search failed (timeout / error) — never counted as zero results. */
  failed?: boolean
  withinSeconds?: number
  /** True when called from the search beacon route (lib/searchBeacon). */
  fromBeacon?: boolean
}): Promise<void> {
  // Bots, our own link check and signed-in staff are not demand (owner,
  // 13 Oct 2026 — lib/searchCountCore).
  const { searchNotCounted } = await import('@/lib/searchCount')
  if (await searchNotCounted({ userId: params.userId, fromBeacon: params.fromBeacon })) return

  const admin = createAdminClient()
  if (!admin) return

  // The identical search by this member in the last 30 minutes is one search.
  const since = new Date(Date.now() - (params.withinSeconds ?? 1800) * 1000).toISOString()

  try {
    const { data } = await admin
      .from('user_activity_log')
      .select('meta')
      .eq('user_id', params.userId)
      .eq('event', 'search_performed')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(200)

    for (const row of data ?? []) {
      const previous = (row.meta ?? {}) as Record<string, unknown>
      const sameSurface = previous.surface === params.surface
      const sameFilters = Object.entries(params.filters).every(
        ([k, v]) => (previous[k] ?? null) === (v ?? null),
      )
      if (sameSurface && sameFilters) return
    }
  } catch {
    // A failed lookup must not cost the event. Logging twice is better than
    // not logging.
  }

  await logActivity({
    userId: params.userId,
    event: 'search_performed',
    targetType: 'browse',
    meta: { surface: params.surface, ...params.filters, results: params.results, ...(params.failed ? { failed: true } : {}) },
  })
}
