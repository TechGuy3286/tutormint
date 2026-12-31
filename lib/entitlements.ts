// lib/entitlements.ts
//
// What a member is allowed to do, decided in one place, on the server.
//
// CLAUDE.md rule 6: "Entitlements are enforced server-side (RLS +
// lib/entitlements.ts), never only by hiding a button." Every gated surface --
// contact reveal, WhatsApp link, message initiation, hire, quotas -- asks this
// module and acts on the answer. Hiding a button is the cosmetic half; the
// route that would have been called must refuse too.
//
// Plan powers come from the `plans` table, not from constants here, so the
// owner can change a plan's abilities in SQL without a deploy and without the
// code and the database disagreeing about what was sold.
//
// Two things this module owns that are easy to get wrong:
//
//   * Expiry. A subscription is only active while status='active' AND
//     expires_at is in the future. There is no grace period (owner decision),
//     so an expired plan gives nothing from the moment it lapses.
//
//   * The free-verified parent. parent_verified costs nothing, so a verified
//     parent has no subscription row at all. Reading only `subscriptions`
//     would leave them with no powers, unable to message or post. Their plan
//     is therefore synthesised from CNIC + address approval.

import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { badgesForPlan, isFeaturedPlan, type BadgeName } from '@/lib/planBadges'
import { tutorDocStatusesFromProfile } from '@/lib/tutorDocStatus'
import { tutorVerifiedBadgeOk, firstRejectedDoc, REUPLOAD_HREF, type RejectedDoc } from '@/lib/badgeRule'
import { directoryBlockers, type ListingBlocker } from '@/lib/tutorListingStatus'
import { readBeforeFeeDone } from '@/lib/onboardingStateRead'
import { deriveCnicStatus } from '@/lib/cnicStatus'
import { readDocPeriod } from '@/lib/docPeriodRead'
import { docsLocked, type DocPeriod } from '@/lib/docPeriodCore'
import { tutorPoolKey } from '@/lib/poolKeyCore'

// The pure plan -> badge mapping lives in lib/planBadges.ts so client
// components can import it without pulling next/headers into the browser
// bundle. Re-exported here so server callers still have one import.
export { badgesForPlan, isFeaturedPlan }
export type { BadgeName }

export type PlanCode =
  | 'basic'
  | 'premium'
  | 'featured'
  | 'parent_verified'
  | 'parent_featured'

export type Entitlements = {
  userId: string
  role: string | null
  audience: 'tutor' | 'parent' | null
  /** null = no plan at all (a free, unverified or lapsed account). */
  plan: PlanCode | null
  planName: string | null
  expiresAt: string | null
  /** The real cap. 100 even when the plan advertises "Unlimited". */
  quota: number
  /**
   * PR-46: the counter key the allowance is spent from. Tutors: 'basic' (one
   * time, never resets) or 'sub:<subscription id>' (each paid period);
   * parents: the calendar month. null = no plan.
   */
  quotaPeriod: string | null
  quotaUsed: number
  quotaLeft: number
  /** What the member is shown: "10", "25", "Unlimited". */
  displayedQuota: string | null
  canViewContact: boolean
  canWhatsapp: boolean
  canInitiateMessage: boolean
  canHire: boolean
  /**
   * Tutor-side: may see WHO viewed their profile, not just that someone did.
   * Deliberately separate from canViewContact -- Verified (199) and above reveal
   * the viewer's name (migration 57); Featured additionally reveals contact
   * details on the profile.
   */
  canSeeViewerIdentity: boolean
  searchRank: number
  badges: BadgeName[]
  tagLabel: string | null
  /** Tutor only: fee paid but documents not all submitted yet (rare — onboarding
   *  requires them before payment). */
  verificationPending?: boolean
  /** Tutor only: a required document (CNIC/photo) is currently rejected,
   *  so the Verified badge is paused and new activity (apply/contact/message/
   *  demo) is blocked server-side until re-upload + approval (PR106-H4 §2). */
  docRejected?: boolean
  /** Tutor only: the optional selfie is approved — "Selfie checked ✓" on the
   *  tutor's own dashboard (owner, 12 Nov 2026). Never a public badge. */
  selfieChecked?: boolean
  /** Which document to re-upload, when docRejected (the block screen names it). */
  rejectedDoc?: RejectedDoc | null
  /** Where the member re-uploads it. */
  reuploadHref?: string
  /** Badges are withheld below 100% however much was paid. */
  profileComplete: boolean
  /** The raw percentage, for a gate that says "your profile is 93% complete". */
  profileCompletion: number
  /**
   * Tutor is VISIBLE — the `tutor_directory` rule (migration 94): mobile verified,
   * city AND area set, at least one subject, gender set, not suspended/banned/
   * under-review, verification not rejected/suspended, claimed if imported, NOT a
   * fixture. The FEE is deliberately NOT part of this (PR16 §1) — an unverified
   * tutor still appears in browse and has a public profile. `listed` is a
   * backward-compatible alias of `visible`. False for parents.
   */
  visible: boolean
  listed: boolean
  /**
   * Every reason this tutor is NOT visible, in the view's order (empty when
   * visible). Drives the dashboard "not shown in search" card and the onboarding
   * final screen. Empty for parents.
   */
  visibilityBlockers: ListingBlocker[]
  listingBlockers: ListingBlocker[]
  /**
   * VERIFIED — the one-time Rs 199 verification fee is paid (PR16 §1.2). This is
   * what controls the Verified badge, ranking above unverified tutors, APPLYING,
   * and reading/replying to parent messages and demo requests. Separate from
   * `visible`: a visible tutor who has not paid the fee shows "Not verified", ranks
   * below verified tutors, cannot apply, and cannot read parent messages until the
   * fee is paid. False in the suspended/banned/bridge-locked paths. For a parent
   * it mirrors "has a plan" (CNIC + address approved).
   */
  verified: boolean
  /**
   * The member has PAID for a plan whose 30 days have not started, because a
   * tutor bought while not yet listable (identity/mobile not verified). It grants
   * no powers and no badge yet; the clock and the badge both begin on the day
   * they go live. `plan` stays null while paused -- gated routes must not treat a
   * paused plan as active -- but the dashboard shows "<plan> plan active · your
   * badge appears once your identity and mobile number are verified".
   */
  planPaused: boolean
  pausedPlanName: string | null
  /**
   * Suspended by a moderator. Every power is off regardless of what was paid,
   * and no subscription is cancelled -- the plan keeps running, so reinstating
   * restores exactly what they had.
   */
  suspended: boolean
  /** Permanently banned (fraud). Every power is off; login is walled elsewhere. */
  banned: boolean
  /**
   * PR-42: a tutor who signed up from 1 Jan 2027 and missed the document
   * period — paused until the CNIC number + front + back are uploaded
   * (lib/docPeriodCore). Reported as suspended too, so every existing
   * "if suspended" check closes (apply, numbers, messages, requests); the
   * gate and the pages say "Your account is paused. Upload your CNIC…".
   */
  docsLocked?: boolean
  /** How the number was proved: 'otp' | 'bridge' | null. */
  phoneVerifiedVia: string | null
  /**
   * The number was proved only by the BRIDGE_OTP stopgap, never by a real code
   * (owner, Part 5). A shared bridge code proves nothing, and mobile
   * verification is one pillar of "Trust = verification" — so a bridge-verified
   * account holds NO plan and NO badge until it re-verifies with a real code.
   * Every power is off, exactly like a lapsed plan; the account is otherwise
   * usable (it is not suspended), and the dashboard explains the lock.
   */
  bridgeLocked: boolean
}

const NOTHING = (userId: string): Entitlements => ({
  userId,
  role: null,
  audience: null,
  plan: null,
  planName: null,
  expiresAt: null,
  quota: 0,
  quotaPeriod: null,
  quotaUsed: 0,
  quotaLeft: 0,
  displayedQuota: null,
  canViewContact: false,
  canWhatsapp: false,
  canInitiateMessage: false,
  canHire: false,
  canSeeViewerIdentity: false,
  searchRank: 0,
  badges: [],
  tagLabel: null,
  profileComplete: false,
  profileCompletion: 0,
  visible: false,
  listed: false,
  visibilityBlockers: [],
  listingBlockers: [],
  verified: false,
  planPaused: false,
  pausedPlanName: null,
  suspended: false,
  banned: false,
  phoneVerifiedVia: null,
  bridgeLocked: false,
})

/** YYYY-MM — the period usage_counters is keyed by. */
export function currentPeriod(d = new Date()): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/**
 * Does a plan's DISPLAYED allowance read as the marketing word ("Unlimited")
 * rather than a plain number?
 *
 * The Featured plans carry `monthly_quota = 100` but `displayed_quota =
 * 'Unlimited'` — the real 100-cap is enforced and shown to admins, but a member
 * is never counted down against it (CLAUDE.md: a plan advertising Unlimited says
 * Unlimited and nothing else; one whose displayed quota IS a number counts down
 * honestly). This is the one predicate that decides which of the two a surface
 * shows, so the dashboards and the jobs header cannot disagree.
 */
export function isUnlimitedDisplay(displayedQuota: string | null | undefined): boolean {
  const d = (displayedQuota ?? '').trim()
  return d.length > 0 && !/^\d+$/.test(d)
}

type PlanRow = {
  code: string
  audience: string
  name: string
  monthly_quota: number | null
  displayed_quota: string | null
  can_view_contact: boolean
  can_whatsapp: boolean
  can_initiate_message: boolean
  can_hire: boolean
  can_see_viewer_identity: boolean
  search_rank: number | null
  badges: string[] | null
  tag_label: string | null
}

/**
 * The one call every gated surface makes.
 *
 * Reads through the service-role client where available: entitlements are
 * consulted for the viewer on pages that also render for anonymous visitors,
 * and `subscriptions` is self-read-only under RLS. Falls back to the session
 * client, which returns the right answer for the signed-in member reading
 * their own entitlements -- so a missing service key degrades to "your own
 * plan still works" rather than to "nobody has a plan".
 */
/** The already-fetched facts computeEntitlements decides from. */
export type EntitlementInputs = {
  userId: string
  /** PR-35: every step the Owner set to "Before fee" is completed (the stored
   *  flag, lib/onboardingState). Absent = false. */
  beforeFeeDone?: boolean
  /** PR-42: the tutor's document period (lib/docPeriodRead); null = none. */
  docPeriod?: DocPeriod | null
  profile: {
    role: string | null
    profile_completion: number | null
    cnic_verified_at: string | null
    address_verified_at: string | null
    phone_verified_at: string | null
    is_suspended: boolean | null
    is_banned: boolean | null
    phone_verified_via: string | null
    /** Fixture flags — a seed or the team account is never listed (migration 87). */
    is_seed: boolean | null
    is_team_account: boolean | null
    /** profiles.hidden_from_public (migration 126) — out of the directory. */
    hidden_from_public?: boolean | null
    /** profiles.paused_by_user_at (migration 151) — out of the directory. */
    paused_by_user_at?: string | null
    /** profiles.is_test_name (migration 154) — out of the directory. */
    is_test_name?: boolean | null
    /** Staff-review columns for the Verified badge (PR105-B §1 / PR106-H4). The
     *  *_reason columns linger after a rejection until approval, keeping the
     *  badge paused through a re-upload (§2.7). */
    verification_state?: string | null
    verification_rejection_reason?: string | null
    cnic_number?: string | null
    cnic_image_path?: string | null
    profile_pic_status?: string | null
    profile_pic_reason?: string | null
    selfie_status?: string | null
    selfie_reason?: string | null
    avatar_url?: string | null
  } | null
  tutorRow: {
    verification_status: string | null
    imported: boolean | null
    claimed_at: string | null
    under_review: boolean | null
    degrees: string[] | null
    /** The one-time Rs 199 verification fee timestamp — what VERIFIES a tutor. */
    verified_fee_paid_at: string | null
    /** The listing city/area/gender (the views key on these, not profiles.city). */
    city: string | null
    area: string | null
    gender: string | null
  } | null
  /** Whether the tutor has at least one tutor_subjects row (listing requires it). */
  hasSubjects: boolean
  /** Active AND unexpired subscription rows — the caller filters status/expiry. */
  activeSubs: { plan_code: string; expires_at: string | null; id?: string | null }[]
  /** The most-recent paused subscription's plan code, or null. */
  pausedPlanCode: string | null
  plans: PlanRow[]
  counter: { jobs_applied: number | null; jobs_posted: number | null } | null
}

/**
 * The whole entitlement decision, as a PURE function (owner, Part 5 — so it is
 * unit-testable without the one shared database). getEntitlements() below does
 * the I/O and hands the fetched rows here; the ordering of the short-circuits —
 * banned, then suspended, then the bridge lock, then plan resolution — is the
 * contract, and each is exercised by scripts/test-auth-trust.ts.
 */
export function computeEntitlements(input: EntitlementInputs): Entitlements {
  const { userId, profile, tutorRow } = input
  if (!profile) return NOTHING(userId)

  const role = (profile.role as string | null) ?? null
  const audience: 'tutor' | 'parent' | null =
    role === 'tutor' ? 'tutor' : role === 'parent' || role === 'academy' ? 'parent' : null

  const profileCompletion = profile.profile_completion ?? 0
  const profileComplete = profileCompletion >= 100

  // The one-time Rs 199 verification fee (PR16 §1.2). It VERIFIES a tutor —
  // controlling the badge, ranking, applying and reading/replying to parent
  // messages — but no longer controls VISIBILITY.
  const feePaid = !!tutorRow?.verified_fee_paid_at

  // `visible` is the tutor_directory rule (migration 94) in TS — via the ONE pure
  // `directoryBlockers`, mirrored by the view SQL. The FEE is NOT part of it: an
  // unverified tutor is visible in browse once mobile/city/area/subjects/gender
  // are set. `listed` is a backward-compatible alias.
  const visibilityBlockers: ListingBlocker[] =
    role === 'tutor'
      ? directoryBlockers({
          phoneVerified: !!profile.phone_verified_at,
          hasSubjects: input.hasSubjects,
          city: tutorRow?.city ?? null,
          area: tutorRow?.area ?? null,
          gender: tutorRow?.gender ?? null,
          isSuspended: profile.is_suspended,
          isBanned: profile.is_banned,
          underReview: tutorRow?.under_review,
          verificationStatus: tutorRow?.verification_status,
          imported: tutorRow?.imported,
          claimedAt: tutorRow?.claimed_at,
          isSeed: profile.is_seed,
          isTeamAccount: profile.is_team_account,
          // PR-42: paused for missing documents (the stored lock).
          docsLocked: docsLocked(input.docPeriod ?? null),
          // ONE SOURCE (5 Oct 2026, item 8): the exact tutor_directory rule —
          // role + hidden_from_public included; step-1 items are profile gaps.
          role,
          hiddenFromPublic: profile.hidden_from_public ?? null,
          pausedByUser: !!profile.paused_by_user_at,
          isTestName: !!profile.is_test_name,
          // §5 (5 Oct 2026, migration 137): a staff-rejected document delists.
          cnicRejected: (profile.verification_state ?? '').toLowerCase() === 'rejected',
          photoRejected: (profile.profile_pic_status ?? '').toLowerCase() === 'rejected',
        })
      : []
  const visible = role === 'tutor' ? visibilityBlockers.length === 0 : false
  const listed = visible
  // Apply / message / badge rights turn on the fee, not visibility.
  const verified = role === 'tutor' ? feePaid : false

  // The VERIFIED badge (PR-35): the fee paid + (the CNIC approved, or every
  // step the Owner set to "Before fee" completed — the stored flag). A
  // rejection pauses the badge and blocks activity. ONE shared rule
  // (lib/badgeRule), so lists and the dashboard agree. A parent needs CNIC
  // verified, as before.
  const tutorDocs = tutorDocStatusesFromProfile(
    {
      verification_state: profile.verification_state ?? null,
      verification_rejection_reason: profile.verification_rejection_reason ?? null,
      cnic_verified_at: profile.cnic_verified_at,
      cnic_number: profile.cnic_number ?? null,
      cnic_image_path: profile.cnic_image_path ?? null,
      profile_pic_status: profile.profile_pic_status ?? null,
      profile_pic_reason: profile.profile_pic_reason ?? null,
      selfie_status: profile.selfie_status ?? null,
      selfie_reason: profile.selfie_reason ?? null,
      avatar_url: profile.avatar_url ?? null,
    },
    // selfie file present: selfie_status is only set once a selfie is uploaded.
    ['pending', 'approved', 'rejected'].includes((profile.selfie_status ?? '') as string),
  )
  // A parent's green Verified badge = CNIC AND address approved (owner, 8 Oct
  // 2026: both are optional, and the badge is what approving them earns).
  const verifiedOk =
    audience === 'tutor'
      ? tutorVerifiedBadgeOk(feePaid, tutorDocs, !!input.beforeFeeDone, input.docPeriod ?? null)
      : !!profile.cnic_verified_at && !!profile.address_verified_at
  // A required document is currently rejected → the badge is paused AND new
  // activity is blocked until re-upload + approval (PR106-H4 §2).
  const rejected = audience === 'tutor' ? firstRejectedDoc(tutorDocs) : null
  const docRejected = !!rejected
  // Fee paid but the Verified badge is not (yet) on — either documents not all
  // submitted (rare — onboarding requires them) or a rejection is in play. Keeps
  // the header chip off "Get verified" for someone who has already paid; the
  // dashboard shows the actionable detail (verified / re-upload).
  const verificationPending = audience === 'tutor' && feePaid && !verifiedOk

  // BAN short-circuits everything. The login route already refuses a banned
  // account with no session; this is the backstop for a session that was live
  // when the ban landed. Reported as suspended too, so every "if suspended"
  // check downstream also closes for a banned account.
  if (profile.is_banned) {
    return { ...NOTHING(userId), role, audience, profileComplete, profileCompletion, suspended: true, banned: true }
  }

  // SUSPENSION short-circuits the rest. EITHER FLAG COUNTS: profiles.is_suspended
  // is the fact, but tutor_profiles.verification_status='suspended' was once
  // reachable on its own and rows still carry it — reading only the profile flag
  // left such a tutor told to 'complete your profile' at 100%.
  const suspendedByProfile = !!profile.is_suspended
  const suspendedByListing = tutorRow?.verification_status === 'suspended'
  if (suspendedByProfile || suspendedByListing) {
    return { ...NOTHING(userId), role, audience, profileComplete, profileCompletion, suspended: true }
  }

  // PR-42: paused for missing documents — every power off, like a suspension
  // (so every existing "if suspended" check refuses), but named as its own
  // state: the gate and the pages ask for the CNIC, never support.
  if (audience === 'tutor' && docsLocked(input.docPeriod ?? null)) {
    return { ...NOTHING(userId), role, audience, profileComplete, profileCompletion, suspended: true, docsLocked: true }
  }

  // The BRIDGE lock (owner, Part 5). A number proved only by the BRIDGE_OTP
  // stopgap holds no plan and no badge until re-verified with a real code —
  // decided BEFORE plans are considered, so it holds even if a plan row is
  // active. `listed` is kept (the lock removes plan/badge, not the listing).
  const phoneVerifiedVia = (profile.phone_verified_via as string | null) ?? null
  if (phoneVerifiedVia === 'bridge') {
    return { ...NOTHING(userId), role, audience, profileComplete, profileCompletion, visible, listed, visibilityBlockers, listingBlockers: visibilityBlockers, phoneVerifiedVia, bridgeLocked: true }
  }

  const plans = new Map<string, PlanRow>()
  for (const p of input.plans) plans.set(p.code, p)

  // Highest-ranked active subscription wins, so an admin grant layered over an
  // older plan does not downgrade anyone.
  let best: { plan: PlanRow; expiresAt: string | null; subId?: string | null } | null = null
  for (const s of input.activeSubs) {
    const p = plans.get(s.plan_code)
    if (!p || p.audience !== audience) continue
    if (!best || (p.search_rank ?? 0) > (best.plan.search_rank ?? 0)) {
      best = { plan: p, expiresAt: s.expires_at ?? null, subId: s.id ?? null }
    }
  }

  // The free tier a parent gets without paying anything: a VERIFIED MOBILE is
  // all it takes (owner, 8 Oct 2026). It is what posting, messaging and demo
  // requests check, server-side. CNIC + address are optional now; approved,
  // they add the Verified badge (verifiedOk above), nothing else.
  if (!best && audience === 'parent' && profile.phone_verified_at) {
    const free = plans.get('parent_verified')
    if (free) best = { plan: free, expiresAt: null }
  }

  // The free tier a tutor is on once the one-time fee is paid — synthesised the
  // same way as the free parent, since a Basic tutor holds no subscription row.
  // A Premium/Featured sub (found above) always wins over this.
  if (!best && audience === 'tutor' && feePaid) {
    const basic = plans.get('basic')
    if (basic) best = { plan: basic, expiresAt: null }
  }

  // A PAUSED plan: paid for, but the clock has not started. It confers nothing;
  // surfaced only so the dashboard can say the plan is waiting.
  let planPaused = false
  let pausedPlanName: string | null = null
  if (!best && input.pausedPlanCode) {
    planPaused = true
    pausedPlanName = plans.get(input.pausedPlanCode)?.name ?? null
  }

  if (!best) {
    return { ...NOTHING(userId), role, audience, profileComplete, profileCompletion, visible, listed, visibilityBlockers, listingBlockers: visibilityBlockers, verified, planPaused, pausedPlanName, phoneVerifiedVia }
  }

  const p = best.plan
  const quota = p.monthly_quota ?? 0
  // PR-46: a tutor's counter is their pool key's (getEntitlements reads it —
  // 'basic' once, or this paid subscription's); a parent's is this month's.
  const quotaUsed =
    audience === 'tutor' ? (input.counter?.jobs_applied ?? 0) : (input.counter?.jobs_posted ?? 0)
  const quotaPeriod = audience === 'tutor' ? tutorPoolKey(p.code, best.subId ?? null) : currentPeriod()

  return {
    userId,
    role,
    audience,
    plan: p.code as PlanCode,
    planName: p.name,
    expiresAt: best.expiresAt,
    quota,
    quotaPeriod,
    quotaUsed,
    quotaLeft: Math.max(0, quota - quotaUsed),
    displayedQuota: p.displayed_quota,
    canViewContact: !!p.can_view_contact,
    canWhatsapp: !!p.can_whatsapp,
    canInitiateMessage: !!p.can_initiate_message,
    canHire: !!p.can_hire,
    canSeeViewerIdentity: !!p.can_see_viewer_identity,
    searchRank: p.search_rank ?? 0,
    // A tutor's badge clears `verified` (the fee, PR16 §1.2) — a visible but
    // unverified tutor shows "Not verified", not a badge. A parent has no fee, so
    // completion is their gate. The Verified badge needs the staff approvals
    // (verifiedOk) for tutors AND parents (PR105-B §1).
    badges: badgesForPlan(
      p.code,
      audience === 'tutor' ? verified : profileComplete,
      verifiedOk,
    ),
    verificationPending,
    docRejected,
    selfieChecked: audience === 'tutor' && tutorDocs.selfie.rawStatus === 'approved',
    rejectedDoc: rejected,
    reuploadHref: REUPLOAD_HREF,
    tagLabel: (audience === 'tutor' ? verified : profileComplete) ? p.tag_label : null,
    profileComplete,
    profileCompletion,
    visible,
    listed,
    visibilityBlockers,
    listingBlockers: visibilityBlockers,
    verified: audience === 'tutor' ? verified : true,
    planPaused: false,
    pausedPlanName: null,
    suspended: false,
    banned: false,
    phoneVerifiedVia,
    bridgeLocked: false,
  }
}

export async function getEntitlements(userId: string): Promise<Entitlements> {
  if (!userId) return NOTHING(userId)

  const db = createAdminClient() ?? (await createClient())

  const { data: profile } = await db
    .from('profiles')
    .select('id, role, profile_completion, cnic_verified_at, address_verified_at, phone_verified_at, is_suspended, is_banned, phone_verified_via, is_seed, is_team_account, is_test_name, hidden_from_public, paused_by_user_at, verification_state, verification_rejection_reason, cnic_number, cnic_image_path, profile_pic_status, profile_pic_reason, selfie_status, selfie_reason, avatar_url')
    .eq('id', userId)
    .maybeSingle()

  if (!profile) return NOTHING(userId)

  const role = (profile.role as string | null) ?? null

  // Fetch the rest in parallel, then let the pure function decide. The locked
  // paths (banned/suspended/bridge) do not read subs, but fetching them anyway
  // is a couple of small reads on rare accounts and keeps the decision pure.
  const [tutorRes, subjRes, subsRes, planRes, pausedRes, counterRes, beforeFeeDone, docPeriod] = await Promise.all([
    role === 'tutor'
      ? db.from('tutor_profiles').select('verification_status, imported, claimed_at, under_review, degrees, verified_fee_paid_at, city, area, gender').eq('id', userId).maybeSingle()
      : Promise.resolve({ data: null }),
    // At least one subject? The listing rule requires it (migration 87).
    role === 'tutor'
      ? db.from('tutor_subjects').select('tutor_id').eq('tutor_id', userId).limit(1)
      : Promise.resolve({ data: [] as { tutor_id: string }[] }),
    db
      .from('subscriptions')
      .select('id, plan_code, expires_at, status')
      .eq('user_id', userId)
      .eq('status', 'active')
      .gt('expires_at', new Date().toISOString()),
    db
      .from('plans')
      .select(
        'code, audience, name, monthly_quota, displayed_quota, can_view_contact, can_whatsapp, can_initiate_message, can_hire, can_see_viewer_identity, search_rank, badges, tag_label',
      ),
    db
      .from('subscriptions')
      .select('plan_code')
      .eq('user_id', userId)
      .eq('status', 'paused')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    db
      .from('usage_counters')
      .select('jobs_applied, jobs_posted, messages_initiated')
      .eq('user_id', userId)
      .eq('period', currentPeriod())
      .maybeSingle(),
    role === 'tutor' ? readBeforeFeeDone([userId], db as never) : Promise.resolve(new Set<string>()),
    role === 'tutor' ? readDocPeriod(userId, db as never) : Promise.resolve(null),
  ])

  const inputs: EntitlementInputs = {
    userId,
    beforeFeeDone: beforeFeeDone.has(userId),
    docPeriod,
    profile: {
      role,
      profile_completion: (profile.profile_completion as number | null) ?? null,
      cnic_verified_at: (profile.cnic_verified_at as string | null) ?? null,
      address_verified_at: (profile.address_verified_at as string | null) ?? null,
      phone_verified_at: (profile.phone_verified_at as string | null) ?? null,
      is_suspended: (profile.is_suspended as boolean | null) ?? null,
      is_banned: (profile.is_banned as boolean | null) ?? null,
      phone_verified_via: (profile.phone_verified_via as string | null) ?? null,
      is_seed: (profile.is_seed as boolean | null) ?? null,
      is_team_account: (profile.is_team_account as boolean | null) ?? null,
      is_test_name: (profile.is_test_name as boolean | null) ?? null,
      verification_state: (profile.verification_state as string | null) ?? null,
      verification_rejection_reason: (profile.verification_rejection_reason as string | null) ?? null,
      cnic_number: (profile.cnic_number as string | null) ?? null,
      cnic_image_path: (profile.cnic_image_path as string | null) ?? null,
      profile_pic_status: (profile.profile_pic_status as string | null) ?? null,
      profile_pic_reason: (profile.profile_pic_reason as string | null) ?? null,
      selfie_status: (profile.selfie_status as string | null) ?? null,
      selfie_reason: (profile.selfie_reason as string | null) ?? null,
      avatar_url: (profile.avatar_url as string | null) ?? null,
    },
    tutorRow: (tutorRes.data as EntitlementInputs['tutorRow']) ?? null,
    hasSubjects: ((subjRes.data ?? []) as unknown[]).length > 0,
    activeSubs: ((subsRes.data ?? []) as { id: string; plan_code: string; expires_at: string | null }[]).map((s) => ({
      id: s.id,
      plan_code: s.plan_code,
      expires_at: s.expires_at ?? null,
    })),
    pausedPlanCode: (pausedRes.data?.plan_code as string | null) ?? null,
    plans: (planRes.data ?? []) as PlanRow[],
    counter: (counterRes.data as EntitlementInputs['counter']) ?? null,
  }
  const first = computeEntitlements(inputs)
  // PR-46: a tutor's allowance is not this month's — it is the pool key of
  // the plan in force ('basic' once, or this paid subscription's). Read that
  // key's figure (the counter row, else the starting figure from what was
  // already used — migration 266, read-only) and decide again with it.
  if (first.audience !== 'tutor' || !first.quotaPeriod) return first
  const used = await tutorPoolUsed(db, userId, first.quotaPeriod)
  if (used == null) return first
  return computeEntitlements({ ...inputs, counter: { jobs_applied: used, jobs_posted: 0 } })
}

/** What a tutor has used on a pool key, or null when it cannot be read
 *  (the caller then keeps the month's counter — the old rule). */
async function tutorPoolUsed(db: { rpc: (fn: string, args: Record<string, unknown>) => unknown }, userId: string, period: string): Promise<number | null> {
  try {
    const { data, error } = (await db.rpc('tutor_pool_used', { p_tutor: userId, p_period: period })) as { data: unknown; error: unknown }
    if (error || data == null) return null
    const n = Number(Array.isArray(data) ? data[0] : data)
    return Number.isFinite(n) ? n : null
  } catch {
    return null
  }
}

/**
 * Entitlements for whoever is signed in, or null when nobody is.
 * The common shape for a public page that must behave differently for a
 * guest, a free member and a paying one.
 */
export async function getViewerEntitlements(): Promise<Entitlements | null> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null
  return getEntitlements(user.id)
}
