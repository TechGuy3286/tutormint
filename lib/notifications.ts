// lib/notifications.ts
//
// In-app notifications.
//
// Written from server code through the service-role client. `notifications`
// has read and mark-read policies only -- there is no insert policy at all --
// so nothing holding the anon key can put a notification in front of someone
// else. That matters here more than usual: a notification is a message from
// the platform, and a forged one ("your tutor has cancelled") is a very cheap
// way to manipulate somebody.

import { inviteAllowed } from '@/lib/upgradesPausedCore'
import { createAdminClient } from '@/lib/supabase/admin'

// A live SIGNAL to the recipient's bell — no content crosses the wire, just
// "you have a new one". The bell (components/notifications/NotificationBell.tsx)
// subscribes to `notify:<userId>` and increments; on panel open it re-syncs the
// exact count from the authenticated route. Broadcast (not postgres_changes) for
// the same reason the messages system uses it: it works through Supabase's HTTP
// broadcast endpoint with no RLS-on-the-socket subtlety, and it carries no data,
// so a guessed channel name leaks nothing. Fire-and-forget: a notification that
// is stored must never be reported as failed because the live ping did not send.
async function broadcastNotify(userIds: string[]): Promise<void> {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key || userIds.length === 0) return
  try {
    await fetch(`${base}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        messages: [...new Set(userIds)].map((id) => ({ topic: `notify:${id}`, event: 'new', payload: {} })),
      }),
    })
  } catch {
    /* the row is stored; the live ping is best-effort */
  }
}

export type NotificationKind =
  | 'application_received'
  | 'application_withdrawn'
  | 'application_shortlisted'
  | 'application_rejected'
  | 'hired'
  | 'job_filled'
  | 'job_closed'
  | 'message_received'
  | 'demo_requested'
  | 'demo_accepted'
  | 'demo_declined'
  | 'demo_cancelled'
  | 'demo_feedback'
  | 'onboarding_continue'
  // PR-42: "Upload your CNIC to keep your account active." (days 1, 3, 7, 11),
  // the "paused soon" one, and "Your account is paused" — no days, no date.
  | 'documents_due'
  // T6 — money and plan lifecycle.
  | 'plan_activated'
  | 'plan_expiring'
  | 'plan_expired'
  | 'payment_submitted'
  | 'payment_rejected'
  | 'payment_reopened'
  // T7a — moderation outcomes.
  | 'warning_issued'
  | 'account_suspended'
  | 'account_reinstated'
  // T-Funnel -- a matching job, told to tutors who cannot yet apply for it.
  | 'job_matched'
  // The verification decision itself. Both queues emailed the member and wrote
  // their timeline, and neither put anything in the product -- so the single
  // most consequential message the platform sends ("you are verified", "here is
  // why you were not") was the one thing a member could not find by opening the
  // site. Added when the bell shipped, because that is when it became visible.
  | 'verification_approved'
  | 'verification_rejected'
  // Admin action outcomes that were silent (owner, 9 Sep). A manually revoked
  // plan and a resolved report both change or answer something for the member,
  // so they are told. notifications.kind is text with no CHECK constraint.
  | 'plan_revoked'
  | 'report_resolved'
  // A refund was recorded against a payment (PR106-H4 §4.12).
  | 'refund_recorded'
  // T-AdminJobs. An admin closing, un-featuring or removing somebody's tuition
  // is a consequential change to a thing they made; finding out by noticing it
  // gone is the worst way to learn it. No migration needed --
  // notifications.kind is text with no CHECK constraint.
  | 'job_closed_by_admin'
  | 'job_unfeatured_by_admin'
  | 'job_removed_by_admin'
  // T-SEO2. An admin moving a tutor's public URL. The old address 301s, so
  // nothing breaks -- but a tutor finding out by noticing the link they pasted
  // into WhatsApp now redirects is the version of this that becomes a support
  // ticket. No migration: notifications.kind is text with no CHECK constraint.
  | 'profile_address_changed'
  // T-Teaser. Two events that already existed as facts on the dashboard and
  // as nothing a member could be told about.
  //
  // `profile_viewed` is throttled to one a day per tutor in recordView(): a
  // notification per view would be a notification per page load by a browsing
  // parent, and the dashboard card carries the running total anyway. It never
  // names the viewer — identity is what Premium sells, and a notification is
  // not a place to give it away.
  //
  // `rank_dropped` fires from the position widget when a tutor's rank for
  // their main subject falls, at most once a day. It is a real event with a
  // real cause, which is the whole test for whether a notification should
  // exist.
  | 'profile_viewed'
  | 'rank_dropped'
  // T-Conversion (Part 3). The weekly roll-up of the view teaser and the quota
  // heads-up, both fired from the daily cron (lib/conversionSweep.ts). Unlike
  // `profile_viewed` (per-day, no upsell), `viewer_weekly_teaser` carries the
  // Premium CTA — "N parents viewed your profile this week, see who with
  // Premium" — capped at one a week and never sent on a zero-view week. It is
  // sent only to tutors who cannot already see viewer identity, so a Premium or
  // Featured tutor is never pitched what they already have. `quota_nudge` fires
  // once a period at 80% of a real numeric allowance — never for a plan that
  // advertises "Unlimited", whose real cap must not be surfaced to the member.
  | 'viewer_weekly_teaser'
  | 'quota_nudge'
  // Part 4 — an official message from the TutorMint Team, and the report-driven
  // "under review" pause and its clearance.
  | 'admin_message'
  | 'under_review'
  | 'under_review_cleared'
  // The one-time Rs 199 verification fee was paid — a tutor is now verified and
  // listed on Basic. Distinct from plan_activated (a subscription). No migration:
  // notifications.kind is text with no CHECK constraint.
  | 'verification_fee_paid'
  // PR27 §3 — a tuition auto-paused after 20 days, or resumed. notifications.kind
  // is text with no CHECK constraint.
  | 'tuition_paused'
  | 'tuition_resumed'
  // The Owner is told when someone else changes bank details, gateway
  // settings, plan prices or team roles (owner, 13 Oct 2026).
  | 'owner_alert'
  // A staff alert in the bell (owner, 27 Oct 2026): payments, receipts,
  // re-uploads, duplicate CNICs, blog suggestions — lib/staffAlerts.
  | 'staff_alert'
  // The Owner's daily "Approved by staff" list (owner, 31 Oct 2026).
  | 'staff_approvals_daily'
  // The Owner's daily 'Documents approved by staff' list, and a document put
  // back to waiting by the Owner's Undo (owner, 5 Nov 2026).
  | 'staff_documents_daily'
  | 'verification_pending'
  // SMS may not be sending (owner, 15 Oct 2026) — the hourly SMS health check.
  | 'sms_alert'
  // My sign-ups (owner, 16 Oct 2026): someone signed up through this staff
  // member's join link or code.
  | 'staff_signup'
  // PR54 §B — a parent tried to send a hiring/demo request to a tutor who has
  // reached this month's free limit. No parent name or details.
  | 'incoming_request_capped'
  // Staff changed the account type, Parent ↔ Tutor (owner, 23 Oct 2026).
  | 'account_type_changed'
  // A parent review was approved or not (owner, 27 Oct 2026).
  | 'review_decided'
  // PR-06 (owner, 18 Nov 2026) — paid-tutor teasers, every one a count of real
  // rows (lib/tutorTeasersCore): the weekly profile views (blurred parent names,
  // never a phone/email/address) or the 0-views tip, the daily new matching
  // tuitions, the Monday weekly summary — at most 3 a week together — and the
  // instant "A parent opened your application" (not capped). No upsell.
  | 'teaser_profile_views'
  | 'teaser_views_tip'
  | 'teaser_new_tuitions'
  | 'teaser_weekly_summary'
  | 'application_opened'
  // PR-07: instant "Your application for … was sent to the parent" (not capped).
  | 'application_forwarded'
  // PR-08: grouped "❤️ N parents shortlisted / tried to contact you" — real
  // parent events only, blurred names, counts towards the 3-a-week cap.
  | 'teaser_parent_interest'

export async function notify(params: {
  userId: string
  kind: NotificationKind
  title: string
  body?: string | null
  href?: string | null
  /**
   * A small structured bag the card can style from — e.g. { online_suitable:
   * true } so a cross-city matched-tuition notification shows the "Suitable for
   * online" chip. Defaults to '{}'. Never message text; the privacy line holds.
   */
  meta?: Record<string, unknown> | null
}): Promise<void> {
  // No upgrade invitation while upgrades are "Coming soon" (owner, 10 Nov 2026).
  if (!inviteAllowed(params.kind)) return
  const admin = createAdminClient()
  if (!admin) {
    console.error('[notify] service-role client unavailable; not sent', params.kind)
    return
  }

  const { error } = await admin.from('notifications').insert({
    user_id: params.userId,
    kind: params.kind,
    title: params.title,
    body: params.body ?? null,
    href: params.href ?? null,
    meta: params.meta ?? {},
  })

  if (error) {
    console.error('[notify] failed', params.kind, error.message)
    return
  }
  await broadcastNotify([params.userId])
}

/** Same notification to several people — used when a job is filled. */
export async function notifyMany(
  userIds: string[],
  params: Omit<Parameters<typeof notify>[0], 'userId'>,
): Promise<void> {
  if (!inviteAllowed(params.kind)) return
  const admin = createAdminClient()
  if (!admin || userIds.length === 0) return

  const { error } = await admin.from('notifications').insert(
    userIds.map((user_id) => ({
      user_id,
      kind: params.kind,
      title: params.title,
      body: params.body ?? null,
      href: params.href ?? null,
    })),
  )

  if (error) {
    console.error('[notify] bulk failed', params.kind, error.message)
    return
  }
  await broadcastNotify(userIds)
}
