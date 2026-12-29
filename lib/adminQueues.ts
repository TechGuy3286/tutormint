import { loadTutorDocSummaries } from '@/lib/tutorDocSummaries'
import { readDocPeriods } from '@/lib/docPeriodRead'
import { docsLocked } from '@/lib/docPeriodCore'
import { loadOnboardingSplit } from '@/lib/onboardingSettings'
import { loadAvatarFacts } from '@/lib/memberAvatars'
import { bankFeeLabel, bankFeeShort } from '@/lib/feeMatchCore'
import type { AdminAvatarFacts } from '@/lib/adminAvatarCore'
import type { DocSummaryKind } from '@/lib/tutorDocSummaryCore'
import 'server-only'
import { receiptIsPdf, receiptUnderReview } from '@/lib/payments/receiptCore'
import { pageAll, pageAllIn } from '@/lib/pageAll'
import {
  defaultPaymentFilter,
  isNamelessPayment,
  isUnpaidChip,
  paymentBucket,
  rejectionLine,
  sortPayments,
  unpaidChipOf,
  type PaymentFilter,
  type UnpaidChip,
  type PaymentFilterFacts,
} from '@/lib/paymentFiltersCore'
import { parentsAwaitingReview } from '@/lib/parentDocuments'
import {
  type ParentDocFacts,
  type ParentItemState,
  parentCnicState,
  parentAddressState,
  parentVerified,
  parentWaiting,
} from '@/lib/parentDocsCore'

import { decodeCursor, encodeCursor } from '@/lib/cursor'
import { publicAdUrl } from '@/lib/ads'
import { createAdminClient } from '@/lib/supabase/admin'
import { sanitizeOrTerm } from '@/lib/pgFilter'
import { describeUtm } from '@/lib/utm'
import { describeSource as describeSignupSource } from '@/lib/signupSourceCore'
import { adminCnicDisplay } from '@/lib/cnicRevealCore'
import { tutorCompletionFromFacts } from '@/lib/profileChecklist'
import { flowFactsByTutor } from '@/lib/onboardingStop'
import { directoryBlockers, type ListingBlocker } from '@/lib/tutorListingStatus'
import { normalisePkMobile } from '@/lib/phone'
import { maskCnicHeavy } from '@/lib/cnic'
import { collapseTimeline } from '@/lib/timelineText'
import type { AdminRole } from '@/lib/adminAuth'
import { SCREEN_ACCESS } from '@/lib/adminAuth'
import { formatName } from '@/lib/formatName'
import { FEE_LABEL } from '@/lib/display'
import { refundState, type RefundState } from '@/lib/payments/refundCore'
import { tuitionPath } from '@/lib/slugs'
import { loadVerifiedBadgeOk } from '@/lib/badgeFacts'
import { TEAM_MEMBER_NAME } from '@/lib/teamPosterCore'
import type { ReportTarget, ReporterApplication, ReporterFacts } from '@/lib/reportCardCore'
import { deletedUserLine } from '@/lib/deletedUserCore'
import { bankMatchedReceipts } from '@/lib/bankStatement'
import { tidyTitle } from '@/lib/cleanTitle'

// The admin lists that still ended at a hard cap, on the platform's
// infinite-scroll pattern.
//
// Seven of them: the tutor and parent verification queues, the payments queue
// and the subscription ledger beside it, the reports queue and the block list
// beside that, the advertisements list, and the member timeline. Two lists on
// one screen page independently -- reading further down the ledger has nothing
// to do with the queue above it.
//
// WHY THE FETCH MOVED OUT OF THE PAGES. Each of these lists is now read from
// two places -- the server component that renders the first window, and the
// route that appends the next one -- and the two must agree about filters,
// ordering and shape or a reader gets duplicate rows at the seam. One function
// per queue is the only way that stays true when a filter is added later.
//
// THE KEY IS TOTAL. Every cursor is (order column, id), never the order column
// alone: `created_at` is not unique, and two rows in the same millisecond are
// ordinary on a queue an admin is working or an import that just ran. Without
// the id tiebreaker the page boundary can straddle a pair and lose one of them.
//
// OFFSET IS GONE HERE, unlike /browse. These screens have no crawler and no
// ?page=N URLs to honour; a moderator always holds the last row on screen, and
// OFFSET is wrong for that -- between two requests a payment is approved or a
// report resolved, every row above the window shifts, and the reader sees the
// same row twice or never sees one at all.

export type QueueKind =
  | 'tutors'
  | 'parents'
  | 'payments'
  | 'subscriptions'
  | 'reports'
  | 'blocks'
  | 'ads'
  | 'timeline'

/** Which roles may read each queue. The route re-checks; nothing trusts a screen. */
export const QUEUE_SCREEN: Record<QueueKind, AdminRole[]> = {
  tutors: SCREEN_ACCESS.tutors,
  parents: SCREEN_ACCESS.parents,
  payments: SCREEN_ACCESS.payments,
  // The ledger sits on the payments screen and is read by the same roles.
  subscriptions: SCREEN_ACCESS.payments,
  reports: SCREEN_ACCESS.reports,
  // The block list sits on the reports screen, likewise.
  blocks: SCREEN_ACCESS.reports,
  ads: SCREEN_ACCESS.ads,
  // The member timeline, on /admin/users/[id].
  timeline: SCREEN_ACCESS.usersView,
}

/**
 * The timeline's filter buckets.
 *
 * They live here rather than on the page because the filter now runs IN THE
 * QUERY. Filtering 300 fetched rows in JavaScript quietly meant that a member
 * with 300 logins had no visible payments at all -- the money group was
 * filtering a window that never reached one.
 */
export const TIMELINE_GROUPS: Record<string, string[]> = {
  account: [
    'registered', 'email_confirmed', 'login', 'otp_verified', 'profile_updated',
    'completion_changed', 'subjects_changed', 'document_uploaded', 'video_submitted',
    'verification_submitted', 'verification_decision_received', 'video_visibility_changed',
    'admin_message_received',
  ],
  activity: [
    'job_posted', 'job_edited', 'job_closed', 'application_submitted', 'application_withdrawn',
    'demo_requested', 'demo_accepted', 'demo_declined', 'demo_completed', 'message_sent',
    'shortlist_added', 'shortlist_removed', 'profile_viewed', 'search_performed',
  ],
  money: [
    'payment_submitted', 'payment_rejected', 'plan_purchased', 'plan_expiring', 'plan_granted',
    'plan_revoked', 'plan_expired',
  ],
  moderation: [
    'blocked', 'blocked_by', 'unblocked', 'reported', 'reported_by', 'report_resolved',
    'warned', 'suspended', 'unsuspended', 'banned', 'unbanned', 'staff_created',
    'staff_role_changed', 'staff_suspended', 'staff_reactivated',
  ],
}

/**
 * The server-rendered first window.
 *
 * Smaller than the old 100-row cap on purpose: the cap was there because the
 * page had no way to ask for more, so it had to guess high. With a cursor the
 * first window only has to fill a screen.
 */
export const QUEUE_PAGE = 25

type Cursor = { c: string; i: string }

const NO_MATCH = '00000000-0000-0000-0000-000000000000'

/**
 * The shape this helper needs from a PostgREST query, and no more.
 *
 * Structural rather than the imported builder generic: the five queues select
 * five different column sets, so the concrete type differs at every call site
 * and naming it buys nothing the rows are not already cast for.
 */
type Pageable = {
  order(col: string, opts: { ascending: boolean }): Pageable
  limit(n: number): Pageable
  or(filter: string): Pageable
  then: PromiseLike<{ data: unknown[] | null; count: number | null; error?: { message: string } | null }>['then']
}

/** Applies the keyset ordering, the cursor and the +1 look-ahead. */
async function keysetPage<T extends Record<string, unknown>>(
  build: () => Pageable,
  { orderCol, cursor, limit }: { orderCol: string; cursor?: string | null; limit: number },
): Promise<{ page: T[]; nextCursor: string | null; total: number }> {
  let query = build()
    .order(orderCol, { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1)

  const after = decodeCursor<Cursor>(cursor ?? null)
  if (after) {
    query = query.or(
      `${orderCol}.lt.${after.c},and(${orderCol}.eq.${after.c},id.lt.${after.i})`,
    )
  }

  const { data, count, error } = await query
  // Do not swallow a query error into a silent "0 rows" (PR99 §1): an admin
  // list showing "0 events" when the query actually FAILED (e.g. a renamed
  // column) is indistinguishable from a genuinely empty list. Surface it in the
  // server log so the next such failure is visible rather than mysterious.
  if (error) console.error(`[keysetPage] query on '${orderCol}' failed:`, error.message)
  const all = (data ?? []) as T[]
  const hasMore = all.length > limit
  const page = hasMore ? all.slice(0, limit) : all
  const last = page[page.length - 1]

  return {
    page,
    nextCursor:
      hasMore && last
        ? encodeCursor({ c: String(last[orderCol]), i: String(last.id) })
        : null,
    total: count ?? 0,
  }
}

// --------------------------------------------------------------- tutors ----

export type QueueTutorRow = {
  id: string
  fullName: string
  email: string
  headline: string | null
  city: string | null
  area: string | null
  avatarUrl: string | null
  gender: string | null
  videoYoutubeId: string | null
  videoStatus: string
  videoVisibility: string
  videoAttempts: number
  verificationStatus: string
  ratingAvg: number
  ratingCount: number
  degrees: string[]
  /** Computed live from the checklist, so this and `missing` cannot disagree. */
  completion: number
  /** The incomplete checklist items — what is stopping this tutor being listed. */
  missing: { key: string; label: string }[]
  /** Heavily masked (owner PR8 §3.3) — XXXXX-XXXXXXX-4. The full number is never
   *  sent to the browser; owner/admin reveal it through a logged endpoint. */
  cnicNumber: string | null
  phone: string | null
  /** PR86: the tutor's WhatsApp number (profiles.whatsapp), for the staff chat button. */
  whatsapp: string | null
  documents: { id: string; kind: 'cnic' | 'degree'; label: string | null; createdAt: string }[]
  /** The combined Documents status — lib/tutorDocSummaries, the one source the
   *  People cards and the member page read (owner, 21 Oct 2026). */
  docs: { kind: DocSummaryKind; label: string } | null
  /** Is this tutor returned by tutor_directory (visible in browse, migration 94)? */
  listed: boolean
  /** Every reason they are not, in the view's order. Empty when visible. */
  blockers: ListingBlocker[]
  /** Has the one-time verification fee been paid? Verified tutors rank first, can
   *  apply, and read parent messages; visible-but-unverified show "Not verified". */
  verified: boolean
  /** This tutor's verified mobile is verified on more than one account
   *  (owner PR8 §1.5). The owner clears it from the losing account. */
  duplicateMobile: boolean
}

export async function loadTutorQueue({
  filter,
  search = '',
  cursor,
  limit = QUEUE_PAGE,
}: {
  filter: string
  search?: string
  cursor?: string | null
  limit?: number
}) {
  const admin = createAdminClient()
  if (!admin) return { rows: [] as QueueTutorRow[], nextCursor: null, total: 0 }

  const term = search.trim().replace(/[%,()]/g, '')
  const build = () => {
    let q = admin
      .from('tutor_profiles')
      .select(
        'id, full_name, email, headline, city, area, avatar_url, gender, bio, experience_years, hourly_rate_pkr, teaching_mode, job_types, video_youtube_id, video_status, video_visibility, video_attempts, verification_status, rating_avg, rating_count, degrees, created_at, verified_fee_paid_at, under_review, imported, claimed_at',
        { count: 'exact' },
      )
    if (filter === 'pending') q = q.eq('video_status', 'uploaded')
    else if (filter === 'suspended') q = q.eq('verification_status', 'suspended')
    // Free-text search over the columns tutor_profiles carries directly.
    if (term) {
      q = q.or(
        `full_name.ilike.%${term}%,email.ilike.%${term}%,city.ilike.%${term}%,headline.ilike.%${term}%,slug.ilike.%${term}%`,
      )
    }
    return q
  }

  const { page, nextCursor, total } = await keysetPage<Record<string, unknown>>(build, {
    orderCol: 'created_at',
    cursor,
    limit,
  })

  const ids = page.map((t) => t.id as string)
  const [{ data: profiles }, { data: docs }, { data: subjectRows }] = await Promise.all([
    admin
      .from('profiles')
      .select('id, role, full_name, city, email, profile_completion, cnic_number, cnic_image_path, phone_number, phone_verified_at, whatsapp, is_seed, is_team_account, is_test_name, is_suspended, is_banned, hidden_from_public, paused_by_user_at, verification_state, profile_pic_status, selfie_status')
      .in('id', ids.length ? ids : [NO_MATCH]),
    admin
      .from('user_documents')
      .select('id, user_id, kind, label, created_at')
      .eq('status', 'active') // PR106-H3 §1.4 — ignore paused duplicate uploads
      .in('user_id', ids.length ? ids : [NO_MATCH]),
    admin
      .from('tutor_subjects')
      .select('tutor_id')
      .in('tutor_id', ids.length ? ids : [NO_MATCH]),
  ])

  // Per-tutor subject counts, from one query rather than N.
  const subjectCount = new Map<string, number>()
  for (const s of subjectRows ?? []) {
    const id = s.tutor_id as string
    subjectCount.set(id, (subjectCount.get(id) ?? 0) + 1)
  }

  // Every mobile number verified on MORE than one account (owner PR8 §1.5), so a
  // row can be flagged "Duplicate mobile" without a per-row query. Normalised to
  // the canonical MSISDN so number variants collide.
  const allVerified = await pageAll((from, to) =>
    admin.from('profiles').select('id, phone_number, phone_verified_at, role').not('phone_verified_at', 'is', null).order('id').range(from, to),
  )
  const verifiedNumberCount = new Map<string, number>()
  for (const r of allVerified) {
    if (!r.phone_verified_at) continue
    const n = normalisePkMobile(r.phone_number as string)
    if (n) verifiedNumberCount.set(n, (verifiedNumberCount.get(n) ?? 0) + 1)
  }

  // ONE document-status source (owner, 21 Oct 2026): the same summary the
  // People cards and the member page show (lib/tutorDocSummaries).
  const docSummaries = await loadTutorDocSummaries(ids, await loadOnboardingSplit())
  // The shared completion rule over the flow's facts (owner, 4 Nov 2026).
  const [flowFacts, periods] = await Promise.all([admin ? flowFactsByTutor(admin, ids) : Promise.resolve(new Map()), readDocPeriods(ids as string[])])

  const rows: QueueTutorRow[] = page.map((t) => {
    const p = profiles?.find((x) => x.id === t.id)
    const ds = docSummaries.get(t.id as string)
    const myDocs = (docs ?? []).filter((d) => d.user_id === t.id)
    // Completion computed HERE from the same engine the dashboard and the stored
    // percentage use, so the number and the "what's missing" list cannot
    // disagree (owner, 9 Sep). profile.* comes from `profiles` (as computeCompletion
    // reads it), tutor fields from tutor_profiles.
    const facts = flowFacts.get(t.id as string)
    const completion = facts ? tutorCompletionFromFacts(facts) : { percent: 0, missing: [] as { key: string; label: string }[] }
    // The public-directory rule (migration 94), computed from the same facts as
    // the view so Operations sees WHY a tutor is invisible without a SQL client.
    // The fee is NO LONGER a visibility gate; it is surfaced separately as
    // `verified` (PR16 §1).
    const blockers = directoryBlockers({
      phoneVerified: !!(p?.phone_verified_at as string | null),
      hasSubjects: (subjectCount.get(t.id as string) ?? 0) > 0,
      city: (t.city as string | null) ?? null,
      area: (t.area as string | null) ?? null,
      gender: (t.gender as string | null) ?? null,
      isSuspended: (p?.is_suspended as boolean | null) ?? null,
      isBanned: (p?.is_banned as boolean | null) ?? null,
      underReview: (t.under_review as boolean | null) ?? null,
      verificationStatus: (t.verification_status as string | null) ?? null,
      imported: (t.imported as boolean | null) ?? null,
      claimedAt: (t.claimed_at as string | null) ?? null,
      isSeed: (p?.is_seed as boolean | null) ?? null,
      isTeamAccount: (p?.is_team_account as boolean | null) ?? null,
      // PR-42: paused for missing documents (the stored lock).
      docsLocked: docsLocked(periods.get(t.id as string) ?? null),
      // ONE SOURCE (item 8): the view's own conditions, role + hidden included.
      role: (p?.role as string | null) ?? null,
      hiddenFromPublic: (p?.hidden_from_public as boolean | null) ?? null,
      isTestName: (p?.is_test_name as boolean | null) ?? null,
      pausedByUser: !!(p?.paused_by_user_at as string | null),
      // §5 (migration 137): a staff-rejected identity document delists — the
      // admin row reads "Not listed · A document was rejected …".
      cnicRejected: ((p?.verification_state as string | null) ?? '').toLowerCase() === 'rejected',
      photoRejected: ((p?.profile_pic_status as string | null) ?? '').toLowerCase() === 'rejected',
      selfieRejected: ((p?.selfie_status as string | null) ?? '').toLowerCase() === 'rejected',
    })
    return {
      id: t.id as string,
      fullName: formatName(t.full_name as string | null),
      email: t.email as string,
      headline: (t.headline as string) ?? null,
      city: (t.city as string) ?? null,
      area: (t.area as string) ?? null,
      avatarUrl: (t.avatar_url as string) ?? null,
      gender: (t.gender as string | null) ?? null,
      videoYoutubeId: (t.video_youtube_id as string) ?? null,
      videoStatus: (t.video_status as string) ?? 'none',
      videoVisibility: (t.video_visibility as string) ?? 'private',
      videoAttempts: (t.video_attempts as number) ?? 0,
      verificationStatus: (t.verification_status as string) ?? 'pending',
      ratingAvg: Number(t.rating_avg ?? 0),
      ratingCount: (t.rating_count as number) ?? 0,
      degrees: ((t.degrees as string[]) ?? []) as string[],
      completion: completion.percent,
      missing: completion.missing.map((m) => ({ key: m.key, label: m.label })),
      cnicNumber: maskCnicHeavy(p?.cnic_number as string | null),
      phone: (p?.phone_number as string) ?? null,
      whatsapp: (p?.whatsapp as string) ?? null,
      documents: myDocs.map((d) => ({
        id: d.id as string,
        kind: d.kind as 'cnic' | 'degree',
        label: (d.label as string) ?? null,
        createdAt: (d.created_at as string) ?? '',
      })),
      docs: ds ? { kind: ds.kind, label: ds.label } : null,
      listed: blockers.length === 0,
      blockers,
      verified: !!(t.verified_fee_paid_at as string | null),
      duplicateMobile: (() => {
        if (!p?.phone_verified_at) return false
        const n = normalisePkMobile(p.phone_number as string)
        return !!(n && (verifiedNumberCount.get(n) ?? 0) > 1)
      })(),
    }
  })

  return { rows, nextCursor, total }
}

// --------------------------------------------------------------- parents ---

export type QueueParentRow = {
  id: string
  fullName: string
  email: string
  city: string | null
  address: string | null
  cnicNumber: string | null
  phone: string | null
  phoneVerified: boolean
  state: string
  submittedAt: string | null
  completion: number
  /**
   * Both sides of the card, newest first per side.
   *
   * Was a single `cnicDocumentId`. A verifier comparing a typed number against
   * a photograph needs the side the number is printed on, and the queue was
   * showing whichever document happened to sort first -- so a parent who
   * uploaded the back last had their back photo shown as "the CNIC" with no
   * number visible on it at all.
   */
  cnicFrontId: string | null
  cnicBackId: string | null
  /** A new upload of an approved CNIC waiting for review (owner, 9 Oct 2026). */
  cnicFrontReviewId?: string | null
  cnicBackReviewId?: string | null
  /** Per-item review state (owner, 8 Oct 2026) — the same shape the member
   *  page's Documents box renders, so the two places agree. */
  cnic: ParentItemState
  addressItem: ParentItemState
  verified: boolean
  waiting: string[]
  whatsapp: string | null
}

export async function loadParentQueue({
  filter,
  cursor,
  limit = QUEUE_PAGE,
}: {
  filter: string
  cursor?: string | null
  limit?: number
}) {
  const admin = createAdminClient()
  if (!admin) return { rows: [] as QueueParentRow[], nextCursor: null, total: 0 }

  // "Awaiting review" is EVERY parent with an item waiting, oldest submission
  // first — the same list the Overview "Documents to approve" row counts
  // (parentsAwaitingReview), not a page of verification_state='submitted'.
  if (filter === 'submitted') {
    if (cursor) return { rows: [] as QueueParentRow[], nextCursor: null, total: 0 }
    const waiting = await parentsAwaitingReview()
    const ids = waiting.map((w) => w.parentId)
    const { data: extra } = await admin
      .from('profiles')
      .select('id, email, phone_number, phone_verified_at, verification_state, profile_completion')
      .in('id', ids.length ? ids : [NO_MATCH])
    const ex = new Map((extra ?? []).map((e) => [e.id as string, e]))
    const rows: QueueParentRow[] = waiting.map((w) => {
      const e = ex.get(w.parentId)
      return {
        id: w.parentId,
        fullName: w.name,
        email: (e?.email as string) ?? '',
        city: w.city,
        address: w.address,
        cnicNumber: w.cnicNumber,
        phone: (e?.phone_number as string) ?? null,
        phoneVerified: Boolean(e?.phone_verified_at),
        state: (e?.verification_state as string) ?? 'none',
        submittedAt: w.submittedAt,
        completion: (e?.profile_completion as number) ?? 0,
        cnicFrontId: w.cnicFrontId,
        cnicBackId: w.cnicBackId,
        cnicFrontReviewId: w.cnicFrontReviewId,
        cnicBackReviewId: w.cnicBackReviewId,
        cnic: w.cnic,
        addressItem: w.addressItem,
        verified: w.verified,
        waiting: w.waiting,
        whatsapp: w.whatsapp,
      }
    })
    return { rows, nextCursor: null, total: rows.length }
  }

  const build = () => {
    let q = admin
      .from('profiles')
      .select(
        'id, full_name, email, city, address, cnic_number, phone_number, whatsapp, phone_verified_at, verification_state, verification_rejection_reason, verification_submitted_at, cnic_verified_at, address_status, address_reason, address_verified_at, profile_completion, created_at',
        { count: 'exact' },
      )
      .in('role', ['parent', 'academy'])
    if (filter === 'approved') q = q.not('cnic_verified_at', 'is', null).not('address_verified_at', 'is', null)
    return q
  }

  // Ordered by created_at rather than the old verification_submitted_at: a
  // nullable column cannot key a cursor -- every unsubmitted parent shares the
  // value NULL, which no comparison can order or resume from.
  const { page, nextCursor, total } = await keysetPage<Record<string, unknown>>(build, {
    orderCol: 'created_at',
    cursor,
    limit,
  })

  const ids = page.map((p) => p.id as string)
  const { data: docs } = await admin
    .from('user_documents')
    .select('id, user_id, kind, label, created_at')
    .eq('kind', 'cnic')
    .eq('status', 'active') // PR106-H3 §1.4
    .in('user_id', ids.length ? ids : [NO_MATCH])
    .order('created_at', { ascending: false })

  const rows: QueueParentRow[] = page.map((p) => ({
    id: p.id as string,
    fullName: formatName(p.full_name as string | null),
    email: p.email as string,
    city: (p.city as string) ?? null,
    address: (p.address as string) ?? null,
    // Masked: the full number reaches the Owner only, through the logged Show.
    cnicNumber: adminCnicDisplay(p.cnic_number as string | null),
    phone: (p.phone_number as string) ?? null,
    phoneVerified: Boolean(p.phone_verified_at),
    state: (p.verification_state as string) ?? 'none',
    submittedAt: (p.verification_submitted_at as string) ?? null,
    completion: (p.profile_completion as number) ?? 0,
    // A row written before the front/back split has no label and is the front:
    // that is what the single uploader asked for, in copy that said "the front
    // of the card".
    cnicFrontId:
      (docs?.find((d) => d.user_id === p.id && (d.label as string | null) !== 'back')
        ?.id as string) ?? null,
    cnicBackId:
      (docs?.find((d) => d.user_id === p.id && (d.label as string | null) === 'back')
        ?.id as string) ?? null,
    ...parentItemsFor(p, docs ?? []),
  }))

  return { rows, nextCursor, total }
}

function parentItemsFor(p: Record<string, unknown>, docs: Record<string, unknown>[]) {
  const mine = docs.filter((d) => d.user_id === p.id)
  const facts: ParentDocFacts = {
    verification_state: p.verification_state as string | null,
    verification_rejection_reason: p.verification_rejection_reason as string | null,
    cnic_verified_at: p.cnic_verified_at as string | null,
    address: p.address as string | null,
    address_status: p.address_status as string | null,
    address_reason: p.address_reason as string | null,
    address_verified_at: p.address_verified_at as string | null,
    hasCnicFront: mine.some((d) => (d.label as string | null) !== 'back'),
    hasCnicBack: mine.some((d) => (d.label as string | null) === 'back'),
  }
  return {
    cnic: parentCnicState(facts),
    addressItem: parentAddressState(facts),
    verified: parentVerified(facts),
    waiting: parentWaiting(facts),
    whatsapp: (p.whatsapp as string | null) ?? (p.phone_number as string | null) ?? null,
  }
}

// -------------------------------------------------------------- payments ---

/** "Bank fee — Rs X short" when an approved amount is 1–15 below its price (PR-24). */
function shortNoteFor(amount: number, price: number): string | null {
  const short = bankFeeShort(amount, price)
  return short === null ? null : bankFeeLabel(short)
}

export type QueuePaymentRow = {
  id: string
  /** Null when the payer account was hard-deleted (the payment is kept — owner,
   *  5 Oct 2026); `note` then says why. */
  userId: string | null
  name: string
  email: string
  /** payments.note — e.g. "deleted test account". */
  note: string | null
  planCode: string
  planName: string
  /** Null when the viewer may not see amounts (owner, 8 Oct 2026, item 3:
   *  only the owner and the Partner see rupees; other staff see the status). */
  amountPkr: number | null
  provider: string
  method: string | null
  ourReference: string | null
  payerReference: string | null
  cameFrom: string | null
  hasScreenshot: boolean
  /** The receipt is a PDF (opened in a new tab; the viewer shows images). */
  receiptPdf: boolean
  status: 'pending' | 'approved' | 'rejected'
  rejectionReason: string | null
  createdAt: string
  reviewedAt: string | null
  /** "Checked for the owner" by staff (owner, 31 Oct 2026). */
  checkedAt: string | null
  checkedByName: string | null
  /** Approved by Backend Support under the matched-credit rule. */
  staffApprovedByName: string | null
  /** PR106-H4 §4: refund state (0/null = none). Null when amounts are hidden. */
  refundedAmountPkr: number | null
  /** Refund state in words-free form, kept even when amounts are hidden. */
  refund: RefundState
  refundMethod: string | null
  refundedAt: string | null
  /** The status words on the Payments page (lib/paymentFiltersCore). */
  statusLabel: string
  /** A bank receipt waiting for the Owner's decision. */
  waitingReview: boolean
  /** The payer's picture (PR-04): photo + gender; the default when none. */
  avatar?: AdminAvatarFacts | null
  /** PR-03: why the bank statement matched this waiting receipt ("Bank-matched") — words, never rupees. */
  bankMatch: string | null
  /** PR-03: a rejected receipt the Owner reopened. */
  reopenedAt: string | null
  /** PR-24: "Bank fee — Rs X short" on an approved payment up to Rs 15 short. */
  shortNote?: string | null
  /** PR-11: the payer's account was erased on request — a grey "Deleted user" row. */
  erasedAt?: string | null
  /** PR-23: "Rejected by <staff> · <reason> · <date>" (null unless rejected). */
  rejectedLine?: string | null
}

/** PR-23: the Paid / Completed total broken down so it adds up exactly (Owner
 *  only — counts, never rupees). */
export type PaidBreakdown = {
  total: number
  tutorFees: number
  tutorPlans: number
  parentPlans: number
  /** Staff, test, erased or no-account payers. */
  excluded: number
  /** Of the tutor fees: paid by a tutor who is Verified now (fee + CNIC approved). */
  tutorFeesVerified: number
}

export type PaymentQueueCounts = {
  /** Visible rows per filter, after the search and the hidden rule. */
  paid: number
  unpaid: number
  /** Bank receipts waiting for the Owner (never hidden). */
  waiting: number
  /** Nameless rows left out of the chosen filter (after the search). */
  hidden: number
  /** PR-23: the Unpaid chips (after the search and the hidden rule). */
  unpaidChips?: Record<UnpaidChip, number>
}

/**
 * The Payments page list (owner, 21 Oct 2026): two filters, Paid / Completed
 * and Unpaid / Incomplete (rules: lib/paymentFiltersCore). Every payment is
 * read once and classified here, so the header count, the chip counts and the
 * footer all describe the SAME list — the rows in the chosen filter after the
 * search and the hidden rule. The cursor is an offset into that list.
 */
export async function loadPaymentQueue({
  filter,
  search = '',
  cursor,
  limit = QUEUE_PAGE,
  showHidden = false,
  nowMs = Date.now(),
  unpaidChip,
  withBreakdown = false,
}: {
  /** 'paid' | 'unpaid'; anything else is chosen by defaultPaymentFilter. */
  filter: string
  /** PR-23: the Unpaid chip (default: Waiting for approval). */
  unpaidChip?: string | null
  /** PR-23: work out the Paid breakdown (the Owner's view). */
  withBreakdown?: boolean
  search?: string
  cursor?: string | null
  limit?: number
  showHidden?: boolean
  nowMs?: number
}) {
  const empty = { paid: 0, unpaid: 0, waiting: 0, hidden: 0 }
  const admin = createAdminClient()
  if (!admin)
    return { rows: [] as QueuePaymentRow[], nextCursor: null, total: 0, counts: empty, filter: 'paid' as PaymentFilter, unpaidChip: 'waiting' as UnpaidChip, breakdown: null as PaidBreakdown | null }

  const all = await pageAll<Record<string, unknown>>((from, to) =>
    admin
      .from('payments')
      .select(
        'id, user_id, plan_code, amount_pkr, method, provider, provider_ref, reference, screenshot_path, status, rejection_reason, reviewed_at, created_at, utm_source, utm_medium, utm_campaign, refunded_amount_pkr, refund_method, refunded_at, note, checkout_closed_at, checkout_close_reason, staff_checked_at, staff_checked_by_name, staff_approved_by_name, reopened_at, reviewed_by',
      )
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to),
  )

  const userIds = Array.from(new Set(all.map((p) => p.user_id as string | null).filter((x): x is string => !!x)))
  // PR-23: who rejected — the reviewers' names for the "Rejected by …" line.
  const reviewerIds = Array.from(new Set(all.filter((p) => p.status === 'rejected').map((p) => p.reviewed_by as string | null).filter((x): x is string => !!x)))
  const [profiles, { data: plans }, reviewers] = await Promise.all([
    pageAllIn<Record<string, unknown>, string>(userIds, (ids, from, to) =>
      admin.from('profiles').select('id, full_name, email, is_test_name, hidden_from_public, erased_at, role, is_team_account, is_seed').in('id', ids).order('id').range(from, to),
    ),
    admin.from('plans').select('code, name, audience, price_pkr'),
    pageAllIn<Record<string, unknown>, string>(reviewerIds, (ids, from, to) => admin.from('profiles').select('id, full_name').in('id', ids).order('id').range(from, to)),
  ])
  const planName = new Map((plans ?? []).map((p) => [p.code as string, p.name as string]))
  const planPrice = new Map((plans ?? []).map((p) => [p.code as string, Number(p.price_pkr) || 0]))
  const planAudience = new Map((plans ?? []).map((p) => [p.code as string, (p.audience as string | null) ?? null]))
  const reviewerName = new Map(reviewers.map((r) => [r.id as string, formatName(r.full_name as string | null) || null]))
  const staffOrTest = new Map(
    profiles.map((p) => [p.id as string, (p.role as string) === 'admin' || !!p.is_team_account || !!p.is_seed || !!p.is_test_name || !!p.hidden_from_public || !!p.erased_at]),
  )
  const who = new Map(
    profiles.map((p) => [
      p.id as string,
      {
        name: formatName(p.full_name as string | null),
        email: (p.email as string) ?? '—',
        test: !!p.is_test_name || !!p.hidden_from_public,
        erasedAt: (p.erased_at as string | null) ?? null,
      },
    ]),
  )

  const term = search.trim().toLowerCase()
  type Classified = QueuePaymentRow & { waiting: boolean; filter: PaymentFilter; nameless: boolean; unpaidChip: UnpaidChip }
  const classified: Classified[] = []
  for (const p of all) {
    const member = p.user_id ? who.get(p.user_id as string) : undefined
    const facts: PaymentFilterFacts = {
      status: p.status as string,
      provider: p.provider as string,
      hasReceipt: !!p.screenshot_path,
      payerReference: (p.reference as string | null) ?? null,
      amountPkr: p.amount_pkr as number,
      refundedAmountPkr: (p.refunded_amount_pkr as number | null) ?? null,
      refundedAt: (p.refunded_at as string | null) ?? null,
      checkoutClosedAt: (p.checkout_closed_at as string | null) ?? null,
      checkoutCloseReason: (p.checkout_close_reason as string | null) ?? null,
      createdAt: p.created_at as string,
      hasMember: !!member && !!member.name,
      isTestAccount: member?.test ?? false,
      systemClosed: p.status === 'rejected' && !p.reviewed_by,
    }
    const bucket = paymentBucket(facts, nowMs)
    const row: Classified = {
      id: p.id as string,
      userId: (p.user_id as string | null) ?? null,
      // A payment whose account was hard-deleted keeps its amount, reference and
      // dates; the name line reads its note instead of a dash.
      // PR-11: an erased payer reads "Deleted user · erased <date>", no email.
      name: member?.erasedAt ? deletedUserLine(member.erasedAt) : member?.name || (p.note ? String(p.note) : '—'),
      email: member?.erasedAt ? '—' : (member?.email ?? (p.user_id ? '—' : 'account deleted')),
      erasedAt: member?.erasedAt ?? null,
      note: (p.note as string | null) ?? null,
      planCode: (p.plan_code as string) ?? '—',
      planName: (p.plan_code as string) === 'verified' ? FEE_LABEL : (planName.get(p.plan_code as string) ?? ((p.plan_code as string) ?? '—')),
      amountPkr: p.amount_pkr as number,
      provider: p.provider as string,
      method: (p.method as string) ?? null,
      ourReference: (p.provider_ref as string) ?? null,
      payerReference: (p.reference as string) ?? null,
      cameFrom: describeSignupSource(p as Parameters<typeof describeUtm>[0], describeUtm(p as Parameters<typeof describeUtm>[0])),
      hasScreenshot: !!p.screenshot_path,
      receiptPdf: receiptIsPdf(p.screenshot_path as string | null),
      status: p.status as QueuePaymentRow['status'],
      rejectionReason: (p.rejection_reason as string) ?? null,
      createdAt: p.created_at as string,
      reviewedAt: (p.reviewed_at as string) ?? null,
      checkedAt: (p.staff_checked_at as string | null) ?? null,
      checkedByName: (p.staff_checked_by_name as string | null) ?? null,
      staffApprovedByName: (p.staff_approved_by_name as string | null) ?? null,
      refundedAmountPkr: (p.refunded_amount_pkr as number | null) ?? null,
      refund: refundState(p.amount_pkr as number, (p.refunded_amount_pkr as number | null) ?? null),
      refundMethod: (p.refund_method as string | null) ?? null,
      refundedAt: (p.refunded_at as string | null) ?? null,
      statusLabel: bucket.label,
      waitingReview: bucket.waiting,
      bankMatch: null,
      reopenedAt: (p.reopened_at as string | null) ?? null,
      // PR-24: an approved payment up to Rs 15 short of the price (the bank's fee).
      shortNote: p.status === 'approved' ? shortNoteFor(Number(p.amount_pkr), planPrice.get(p.plan_code as string) ?? 0) : null,
      rejectedLine:
        p.status === 'rejected'
          ? rejectionLine({ byName: p.reviewed_by ? (reviewerName.get(p.reviewed_by as string) ?? null) : null, reason: (p.rejection_reason as string | null) ?? null, at: (p.reviewed_at as string | null) ?? null })
          : null,
      waiting: bucket.waiting,
      filter: bucket.filter,
      nameless: isNamelessPayment(facts),
      unpaidChip: unpaidChipOf(bucket),
    }
    // Search: the payer's name or email, or a reference off the row or receipt.
    if (term) {
      const hay = [row.name, row.email, row.ourReference, row.payerReference].filter(Boolean).join(' ').toLowerCase()
      if (!hay.includes(term)) continue
    }
    classified.push(row)
  }

  const counts: PaymentQueueCounts = { ...empty, unpaidChips: { waiting: 0, rejected: 0, started: 0, refunded: 0, duplicate: 0 } }
  for (const r of classified) {
    if (r.waiting) counts.waiting += 1
    if (r.nameless && !showHidden) continue
    counts[r.filter] += 1
    if (r.filter === 'unpaid') counts.unpaidChips![r.unpaidChip] += 1
  }
  const chosen: PaymentFilter = filter === 'paid' || filter === 'unpaid' ? filter : defaultPaymentFilter(counts.waiting)
  // PR-23: Unpaid splits into chips — Waiting for approval first and by default.
  const chip: UnpaidChip = isUnpaidChip(unpaidChip) ? unpaidChip : 'waiting'
  const inChip = (r: Classified) => chosen !== 'unpaid' || r.unpaidChip === chip
  counts.hidden = classified.filter((r) => r.filter === chosen && r.nameless && inChip(r)).length

  // PR-23: the Paid breakdown — the SAME rows as the Paid / Completed chip, so
  // the two numbers are one number and the parts add up to it.
  let breakdown: PaidBreakdown | null = null
  if (withBreakdown) {
    const paid = classified.filter((r) => r.filter === 'paid' && (showHidden || !r.nameless))
    breakdown = { total: paid.length, tutorFees: 0, tutorPlans: 0, parentPlans: 0, excluded: 0, tutorFeesVerified: 0 }
    const feeUsers: string[] = []
    for (const r of paid) {
      if (!r.userId || staffOrTest.get(r.userId) !== false) breakdown.excluded++
      else if (r.planCode === 'verified') {
        breakdown.tutorFees++
        feeUsers.push(r.userId)
      } else if (planAudience.get(r.planCode) === 'parent') breakdown.parentPlans++
      else breakdown.tutorPlans++
    }
    const verified = await loadVerifiedBadgeOk([...new Set(feeUsers)]).catch(() => new Set<string>())
    breakdown.tutorFeesVerified = feeUsers.filter((u) => verified.has(u)).length
  }

  const list = sortPayments(classified.filter((r) => r.filter === chosen && inChip(r) && (showHidden || !r.nameless)))
  const offset = Math.max(0, Number(cursor) || 0)
  const page = list.slice(offset, offset + limit)
  const nextCursor = offset + limit < list.length ? String(offset + limit) : null
  const rows: QueuePaymentRow[] = page.map(({ waiting: _w, filter: _f, nameless: _n, unpaidChip: _u, ...r }) => r)
  // PR-03: Bank-matched receipts (the statement import found their bank credit).
  const matched = await bankMatchedReceipts(rows.filter((r) => r.status === 'pending').map((r) => r.id)).catch(() => new Map<string, string>())
  for (const r of rows) r.bankMatch = matched.get(r.id) ?? null
  const avatars = await loadAvatarFacts(rows.map((r) => r.userId))
  for (const r of rows) r.avatar = r.userId && !r.erasedAt ? (avatars[r.userId] ?? null) : null

  return { rows, nextCursor, total: list.length, counts, filter: chosen, unpaidChip: chip, breakdown }
}


// --------------------------------------------------------------- reports ---

export type QueueReportRow = {
  id: string
  reporterId: string | null
  reporterName: string
  reportedId: string | null
  reportedName: string | null
  reportedRole: string | null
  reportedSuspended: boolean
  reportedBanned: boolean
  targetType: string
  targetId: string | null
  reason: string
  detail: string | null
  status: 'open' | 'actioned' | 'dismissed'
  actionTaken: string | null
  resolutionNote: string | null
  createdAt: string
  reviewedAt: string | null
  messages: { who: string; body: string; at: string }[] | null
  /** The exact tuition or profile reported, with links (owner, 27 Oct 2026). */
  target: ReportTarget
  /** The reporter's paid / verified status. */
  reporter: ReporterFacts | null
  /** The reporter's applications on the reported tuition (job reports only). */
  reporterApplications: ReporterApplication[]
}

export async function loadReportQueue({
  filter,
  cursor,
  limit = QUEUE_PAGE,
}: {
  filter: string
  cursor?: string | null
  limit?: number
}) {
  const admin = createAdminClient()
  if (!admin) return { rows: [] as QueueReportRow[], nextCursor: null, total: 0 }

  const build = () => {
    let q = admin
      .from('reports')
      .select(
        'id, reporter_id, reported_id, target_type, target_id, reason, detail, status, action_taken, resolution_note, reviewed_at, created_at',
        { count: 'exact' },
      )
    if (filter !== 'all') q = q.eq('status', filter)
    return q
  }

  const { page, nextCursor, total } = await keysetPage<Record<string, unknown>>(build, {
    orderCol: 'created_at',
    cursor,
    limit,
  })

  const ids = Array.from(
    new Set(
      page.flatMap((r) => [r.reporter_id, r.reported_id]).filter(Boolean) as string[],
    ),
  )

  const { data: people } = await admin
    .from('profiles')
    .select('id, full_name, email, role, is_suspended, is_banned, is_team_account, phone_verified_at, cnic_verified_at, address_verified_at')
    .in('id', ids.length ? ids : [NO_MATCH])

  const who = new Map(
    (people ?? []).map((p) => [
      p.id as string,
      {
        // The team account never by its stored name (owner, 27 Oct 2026).
        name: p.is_team_account ? TEAM_MEMBER_NAME : formatName(p.full_name as string | null) || '—',
        role: p.role as string,
        suspended: !!p.is_suspended,
        banned: !!p.is_banned,
        mobileVerified: !!p.phone_verified_at,
        parentVerified: !!p.cnic_verified_at && !!p.address_verified_at,
      },
    ]),
  )

  // THE PRIVACY LINE. Message bodies are loaded only for reports whose target
  // IS a thread, and only for the threads on this page. There is no input
  // anywhere on the reports screen that could ask for any other conversation,
  // and the member timeline never carries a body at all.
  const threadIds = Array.from(
    new Set(
      page
        .filter((r) => r.target_type === 'thread' && r.target_id)
        .map((r) => r.target_id as string)
        .filter((id) => /^[0-9a-f-]{36}$/i.test(id)),
    ),
  )

  const messagesByThread = new Map<string, { senderId: string; body: string; at: string }[]>()
  if (threadIds.length > 0) {
    const { data: msgs } = await admin
      .from('messages')
      .select('thread_id, sender_id, body, created_at')
      .in('thread_id', threadIds)
      .order('created_at')
      .limit(400)

    for (const m of msgs ?? []) {
      const k = m.thread_id as string
      if (!messagesByThread.has(k)) messagesByThread.set(k, [])
      messagesByThread.get(k)!.push({
        senderId: m.sender_id as string,
        body: m.body as string,
        at: m.created_at as string,
      })
    }
  }

  // A reported MESSAGE loads only that one message — never the rest of the
  // thread. This is stricter than the thread report above and is the privacy
  // rule for a per-message report: the admin sees exactly what was reported.
  const messageTargetIds = Array.from(
    new Set(
      page
        .filter((r) => r.target_type === 'message' && r.target_id)
        .map((r) => r.target_id as string)
        .filter((id) => /^[0-9a-f-]{36}$/i.test(id)),
    ),
  )
  const messageById = new Map<string, { senderId: string; body: string; at: string }>()
  if (messageTargetIds.length > 0) {
    const { data: single } = await admin
      .from('messages')
      .select('id, sender_id, body, created_at')
      .in('id', messageTargetIds)
    for (const m of single ?? []) {
      messageById.set(m.id as string, {
        senderId: m.sender_id as string,
        body: (m.body as string) ?? '',
        at: m.created_at as string,
      })
    }
  }

  // The exact item reported, and who reported it (owner, 27 Oct 2026).
  const isUuid = (v: unknown) => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v)
  const jobTargetIds = Array.from(new Set(page.filter((r) => r.target_type === 'job' && isUuid(r.target_id)).map((r) => r.target_id as string)))
  const profileIds = Array.from(new Set(page.filter((r) => r.target_type === 'profile').map((r) => (isUuid(r.target_id) ? r.target_id : r.reported_id) as string).filter(isUuid)))
  const reporterIds = Array.from(new Set(page.map((r) => r.reporter_id as string).filter(isUuid)))
  const [{ data: targetJobs }, { data: slugRows }, { data: reporterTps }, badgeOk, { data: reporterApps }, { data: teamRow }] = await Promise.all([
    admin.from('jobs').select('id, ref_id, title, public_slug, city, job_tx_id, parent_id').in('id', jobTargetIds.length ? jobTargetIds : [NO_MATCH]),
    admin.from('tutor_profiles').select('id, slug').in('id', profileIds.length ? profileIds : [NO_MATCH]),
    admin.from('tutor_profiles').select('id, verified_fee_paid_at').in('id', reporterIds.length ? reporterIds : [NO_MATCH]),
    loadVerifiedBadgeOk(reporterIds).catch(() => new Set<string>()),
    admin
      .from('applications')
      .select('job_id, tutor_id, stage, created_at, withdrawn_at')
      .in('job_id', jobTargetIds.length ? jobTargetIds : [NO_MATCH])
      .in('tutor_id', reporterIds.length ? reporterIds : [NO_MATCH]),
    admin.from('profiles').select('id').eq('is_team_account', true).limit(1).maybeSingle(),
  ])
  const jobById = new Map((targetJobs ?? []).map((j) => [j.id as string, j]))
  const slugById = new Map((slugRows ?? []).map((t) => [t.id as string, (t.slug as string | null) ?? null]))
  const feeBy = new Map((reporterTps ?? []).map((t) => [t.id as string, !!t.verified_fee_paid_at]))
  const teamId = (teamRow?.id as string | undefined) ?? null
  const targetOf = (r: Record<string, unknown>): ReportTarget => {
    const tt = r.target_type as string
    if (tt === 'job' && isUuid(r.target_id)) {
      const j = jobById.get(r.target_id as string)
      if (!j) return { kind: 'unknown' }
      return {
        kind: 'tuition',
        jobId: j.id as string,
        refId: (j.ref_id as string | null) ?? null,
        title: tidyTitle(j.title as string | null) || 'Tuition',
        adminHref: `/admin/jobs/${j.id as string}`,
        publicHref: tuitionPath({ public_slug: j.public_slug as string | null, city: j.city as string | null, job_tx_id: j.job_tx_id as string | null, id: j.id as string }),
        postedByTeam: !!teamId && (j.parent_id as string | null) === teamId,
      }
    }
    if (tt === 'profile') {
      const id = (isUuid(r.target_id) ? r.target_id : r.reported_id) as string | null
      if (!id) return { kind: 'unknown' }
      const slug = slugById.get(id) ?? null
      return { kind: 'profile', memberId: id, name: who.get(id)?.name ?? '—', adminHref: `/admin/users/${id}`, publicHref: slug ? `/tutor/${slug}` : null }
    }
    if (tt === 'thread' || tt === 'message') {
      const id = (r.reported_id as string | null) ?? null
      return { kind: 'conversation', memberId: id, name: id ? (who.get(id)?.name ?? null) : null, adminHref: id ? `/admin/users/${id}` : null }
    }
    return { kind: 'unknown' }
  }
  const reporterOf = (id: string | null): ReporterFacts | null => {
    if (!id || !who.has(id)) return null
    const p = who.get(id)!
    return {
      role: p.role ?? null,
      feePaid: feeBy.get(id) ?? false,
      verified: p.role === 'tutor' ? badgeOk.has(id) : p.parentVerified,
      mobileVerified: p.mobileVerified,
    }
  }

  const rows: QueueReportRow[] = page.map((r) => {
    const reportedId = (r.reported_id as string) ?? null
    return {
      id: r.id as string,
      reporterId: (r.reporter_id as string) ?? null,
      reporterName: r.reporter_id
        ? (who.get(r.reporter_id as string)?.name ?? '—')
        : 'Deleted account',
      reportedId,
      reportedName: reportedId ? (who.get(reportedId)?.name ?? '—') : null,
      reportedRole: reportedId ? (who.get(reportedId)?.role ?? null) : null,
      reportedSuspended: reportedId ? !!who.get(reportedId)?.suspended : false,
      reportedBanned: reportedId ? !!who.get(reportedId)?.banned : false,
      targetType: r.target_type as string,
      targetId: (r.target_id as string) ?? null,
      reason: r.reason as string,
      detail: (r.detail as string) ?? null,
      status: r.status as QueueReportRow['status'],
      actionTaken: (r.action_taken as string) ?? null,
      resolutionNote: (r.resolution_note as string) ?? null,
      createdAt: r.created_at as string,
      reviewedAt: (r.reviewed_at as string) ?? null,
      messages:
        r.target_type === 'thread' && r.target_id
          ? (messagesByThread.get(r.target_id as string) ?? []).map((m) => ({
              who: who.get(m.senderId)?.name ?? 'Member',
              body: m.body,
              at: m.at,
            }))
          : r.target_type === 'message' && r.target_id && messageById.has(r.target_id as string)
            ? [
                {
                  who: who.get(messageById.get(r.target_id as string)!.senderId)?.name ?? 'Member',
                  body: messageById.get(r.target_id as string)!.body,
                  at: messageById.get(r.target_id as string)!.at,
                },
              ]
            : null,
      target: targetOf(r),
      reporter: reporterOf((r.reporter_id as string | null) ?? null),
      reporterApplications:
        r.target_type === 'job'
          ? (reporterApps ?? [])
              .filter((a) => a.job_id === r.target_id && a.tutor_id === r.reporter_id)
              .map((a) => ({ stage: (a.stage as string) ?? 'applied', appliedAt: a.created_at as string, withdrawn: !!a.withdrawn_at }))
          : [],
    }
  })

  return { rows, nextCursor, total }
}

// ------------------------------------------------------------------- ads ---

export type QueueAdRow = {
  id: string
  title: string
  clientName: string | null
  description: string | null
  imageUrl: string | null
  targetUrl: string | null
  audience: 'parents' | 'tutors' | 'both'
  startsAt: string
  endsAt: string | null
  weight: number
  status: 'active' | 'paused' | 'archived'
  impressions: number
  clicks: number
  live: boolean
  expired: boolean
}

export async function loadAdList({
  cursor,
  limit = QUEUE_PAGE,
}: {
  cursor?: string | null
  limit?: number
}) {
  const admin = createAdminClient()
  if (!admin) return { rows: [] as QueueAdRow[], nextCursor: null, total: 0 }

  const build = () =>
    admin
      .from('advertisements')
      .select(
        'id, title, client_name, description, image_path, target_url, audience, starts_at, ends_at, weight, status, impressions, clicks, created_at',
        { count: 'exact' },
      )

  const { page, nextCursor, total } = await keysetPage<Record<string, unknown>>(build, {
    orderCol: 'created_at',
    cursor,
    limit,
  })

  const now = Date.now()
  const rows: QueueAdRow[] = page.map((a) => {
    const starts = new Date(a.starts_at as string).getTime()
    const ends = a.ends_at ? new Date(a.ends_at as string).getTime() : null
    return {
      id: a.id as string,
      title: a.title as string,
      clientName: (a.client_name as string) || null,
      description: (a.description as string) || null,
      imageUrl: a.image_path ? publicAdUrl(a.image_path as string) : null,
      targetUrl: (a.target_url as string) ?? null,
      audience: a.audience as QueueAdRow['audience'],
      startsAt: a.starts_at as string,
      endsAt: (a.ends_at as string) ?? null,
      weight: a.weight as number,
      status: a.status as QueueAdRow['status'],
      impressions: Number(a.impressions ?? 0),
      clicks: Number(a.clicks ?? 0),
      // "Live" is the state that matters and it is not a column: an ad is in
      // rotation only if it is active AND inside its window.
      live: a.status === 'active' && starts <= now && (ends === null || ends > now),
      expired: ends !== null && ends <= now,
    }
  })

  return { rows, nextCursor, total }
}

// -------------------------------------------------- subscriptions (ledger) --

export type QueueSubscriptionRow = {
  id: string
  name: string
  email: string
  role: string
  planName: string
  status: string
  startsAt: string
  expiresAt: string | null
  source: string
  note: string | null
  /** The member (owner, 11 Nov 2026: the name links to their admin page). */
  userId?: string | null
  /** PR-11: erased on request — a grey "Deleted user" row. */
  erasedAt?: string | null
}

/** gateway / manual transfer / admin grant, derived not stored. */
function describeSource(source: string, provider: string | undefined): string {
  if (source === 'admin_grant') return 'Admin grant'
  if (provider === 'manual') return 'Manual transfer'
  if (provider === 'simulator') return 'Gateway (test)'
  if (provider === 'assanpay') return 'Gateway'
  return 'Purchase'
}

export async function loadSubscriptionLedger({
  cursor,
  limit = QUEUE_PAGE,
}: {
  cursor?: string | null
  limit?: number
}) {
  const admin = createAdminClient()
  if (!admin) return { rows: [] as QueueSubscriptionRow[], nextCursor: null, total: 0 }

  const build = () =>
    admin
      .from('subscriptions')
      .select('id, user_id, plan_code, status, starts_at, expires_at, source, payment_id, note', {
        count: 'exact',
      })

  const { page, nextCursor, total } = await keysetPage<Record<string, unknown>>(build, {
    orderCol: 'starts_at',
    cursor,
    limit,
  })

  const userIds = Array.from(new Set(page.map((s) => s.user_id as string)))
  const paymentIds = Array.from(
    new Set(page.map((s) => s.payment_id as string | null).filter(Boolean) as string[]),
  )

  const [{ data: profiles }, { data: plans }, { data: payments }] = await Promise.all([
    admin
      .from('profiles')
      .select('id, full_name, email, role, erased_at')
      .in('id', userIds.length ? userIds : [NO_MATCH]),
    admin.from('plans').select('code, name'),
    admin
      .from('payments')
      .select('id, provider')
      .in('id', paymentIds.length ? paymentIds : [NO_MATCH]),
  ])

  const planName = new Map((plans ?? []).map((p) => [p.code as string, p.name as string]))
  const who = new Map(
    (profiles ?? []).map((p) => [
      p.id as string,
      {
        name: p.erased_at ? deletedUserLine(p.erased_at as string) : formatName(p.full_name as string | null) || '—',
        email: p.erased_at ? '—' : ((p.email as string) ?? '—'),
        role: p.role as string,
        erasedAt: (p.erased_at as string | null) ?? null,
      },
    ]),
  )
  // "Source" is not a column on subscriptions. It is read from the payment the
  // subscription points at, because that is where the fact lives -- a row with
  // source='purchase' and a manual payment behind it WAS a bank transfer, and
  // storing that twice is how the two answers start disagreeing.
  const provider = new Map((payments ?? []).map((p) => [p.id as string, p.provider as string]))

  const rows: QueueSubscriptionRow[] = page.map((s) => ({
    id: s.id as string,
    userId: (s.user_id as string | null) ?? null,
    name: who.get(s.user_id as string)?.name ?? '—',
    email: who.get(s.user_id as string)?.email ?? '—',
    role: who.get(s.user_id as string)?.role ?? '—',
    erasedAt: who.get(s.user_id as string)?.erasedAt ?? null,
    planName: (s.plan_code as string) === 'verified' ? FEE_LABEL : (planName.get(s.plan_code as string) ?? (s.plan_code as string)),
    status: s.status as string,
    startsAt: s.starts_at as string,
    expiresAt: (s.expires_at as string) ?? null,
    source: describeSource(s.source as string, provider.get(s.payment_id as string)),
    note: (s.note as string) ?? null,
  }))

  return { rows, nextCursor, total }
}

// ------------------------------------------------------------ user blocks --

export type QueueBlockRow = {
  id: string
  blockerId: string
  blockerName: string
  blockedId: string
  blockedName: string
  createdAt: string
}

export async function loadBlockList({
  cursor,
  limit = QUEUE_PAGE,
}: {
  cursor?: string | null
  limit?: number
}) {
  const admin = createAdminClient()
  if (!admin) return { rows: [] as QueueBlockRow[], nextCursor: null, total: 0 }

  const build = () =>
    admin.from('user_blocks').select('id, blocker_id, blocked_id, created_at', { count: 'exact' })

  const { page, nextCursor, total } = await keysetPage<Record<string, unknown>>(build, {
    orderCol: 'created_at',
    cursor,
    limit,
  })

  const ids = Array.from(
    new Set(page.flatMap((b) => [b.blocker_id, b.blocked_id]).filter(Boolean) as string[]),
  )
  const { data: people } = await admin
    .from('profiles')
    .select('id, full_name')
    .in('id', ids.length ? ids : [NO_MATCH])

  const name = new Map(
    (people ?? []).map((p) => [p.id as string, formatName(p.full_name as string | null) || '—']),
  )

  const rows: QueueBlockRow[] = page.map((b) => ({
    id: b.id as string,
    blockerId: b.blocker_id as string,
    blockerName: name.get(b.blocker_id as string) ?? '—',
    blockedId: b.blocked_id as string,
    blockedName: name.get(b.blocked_id as string) ?? '—',
    createdAt: b.created_at as string,
  }))

  return { rows, nextCursor, total }
}

// -------------------------------------------------------- member timeline --

export type TimelineRowData = {
  id: string
  event: string
  targetType: string | null
  targetId: string | null
  meta: Record<string, unknown>
  at: string
}

/**
 * One member's activity, newest first.
 *
 * PRIVACY, restated where the query lives: `meta` never contains a message
 * body -- lib/activityLog.ts refuses to put one there -- so a message event is
 * a thread reference and nothing else. There is no path from this data to a
 * conversation; reading one requires a report that names it.
 */
// A wider first window than the other queues (PR100 §3): a run of subject edits
// is collapsed into ONE line, and the whole run must sit in one window to
// collapse fully (a 53-edit burst → one row). Still keyset-paged for the rest.
const TIMELINE_PAGE = 60

export async function loadMemberTimeline({
  userId,
  group,
  cursor,
  limit = TIMELINE_PAGE,
}: {
  userId: string
  group: string
  cursor?: string | null
  limit?: number
}) {
  const admin = createAdminClient()
  if (!admin) return { rows: [] as TimelineRowData[], nextCursor: null, total: 0 }

  const build = () => {
    let q = admin
      .from('user_activity_log')
      .select('id, event, target_type, target_id, meta, created_at', { count: 'exact' })
      .eq('user_id', userId)
    const events = TIMELINE_GROUPS[group]
    if (events) q = q.in('event', events)
    return q
  }

  const { page, nextCursor, total } = await keysetPage<Record<string, unknown>>(build, {
    orderCol: 'created_at',
    cursor,
    limit,
  })

  const raw: TimelineRowData[] = page.map((a) => ({
    id: a.id as string,
    event: a.event as string,
    targetType: (a.target_type as string) ?? null,
    targetId: (a.target_id as string) ?? null,
    meta: (a.meta as Record<string, unknown>) ?? {},
    at: a.created_at as string,
  }))

  // Collapse consecutive same-member subject edits within 10 min into one line.
  const rows = collapseTimeline(raw) as TimelineRowData[]

  return { rows, nextCursor, total }
}

/**
 * Remove every rupee figure from payment rows for a viewer who may not see
 * amounts (owner, 8 Oct 2026, item 3). Done on the SERVER — the page and the
 * load-more route both call it — so an amount never reaches that browser.
 * The status and the refund state stay: staff use them to help tutors.
 */
export function withoutAmounts(rows: QueuePaymentRow[], opts: { keepAwaiting?: boolean } = {}): QueuePaymentRow[] {
  // ONE exception (owner, 11 Oct 2026): staff who may approve a bank-transfer
  // receipt see the amount EXPECTED on a receipt that is waiting — they cannot
  // check a receipt against a figure they are not shown. Nothing else.
  return rows.map((r) =>
    opts.keepAwaiting && receiptUnderReview({ status: r.status, provider: r.provider, screenshot_path: r.hasScreenshot ? 'y' : null, reference: r.payerReference })
      ? { ...r, refundedAmountPkr: null, shortNote: null }
      : { ...r, amountPkr: null, refundedAmountPkr: null, shortNote: null },
  )
}
