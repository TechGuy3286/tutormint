// lib/badgeRule.ts
//
// THE ONE Verified-badge rule for tutors (owner, PR106-H4). Pure — no server
// imports — so lib/badgeFacts (lists), lib/entitlements (dashboard/profile) and
// the activity gates all read the SAME rule and can never disagree.
//
// PR-23 (owner, 29 Nov 2026):
//
//   Verified badge (tutor) = the Verification Fee paid AND the CNIC APPROVED.
//
// The PROFILE PHOTO IS OPTIONAL, like the selfie (owner, 12 Nov 2026): a
// Verified tutor with no photo shows the default picture with the badge. The
// Google-indexing rule follows the same definition (lib/seo/indexable). A
// staff REJECTION of the CNIC or an uploaded photo still blocks new activity
// (firstRejectedDoc) until it is re-uploaded and approved.
//
// PR-35 (owner, 20 Dec 2026):
//
//   Verified badge (tutor) = the Verification Fee paid AND every step the
//   Owner set to "Before fee" completed (Admin → Settings → Tutor onboarding;
//   a Before-fee document counts once staff APPROVE it).
//
// With the default settings that is the fee + gender, city, areas, subjects,
// the verified mobile, WhatsApp and the CNIC NUMBER: CNIC photos are no longer
// needed while they are After fee. "Every Before-fee step completed" is the
// stored flag lib/onboardingState works out (`beforeFeeDone`; false while the
// CNIC or photo is rejected). Today's rule — fee + CNIC approved — still holds
// too, so no paid tutor loses the badge. A rejection still pauses the badge.
//
// THE RE-REVIEW SUBTLETY (§2.7): once staff reject a document, re-uploading it
// must NOT auto-restore the badge — it re-queues for staff, who approve before
// the badge returns. We represent this WITHOUT a new column: the rejection
// REASON lingers (reviewTutorDocument clears it only on approve), so a document
// with a reason still set is "blocked" even after its status goes back to
// pending/submitted on re-upload. Approval clears the reason and the block.

import { periodBlocksBadge, type DocPeriod } from '@/lib/docPeriodCore'

export type DocStatusValue = 'none' | 'submitted' | 'pending' | 'approved' | 'rejected'

/** One required document's state. `reasonPresent` = staff left a rejection reason
 *  that has not been cleared by an approval (so it blocks even if re-uploaded). */
export type DocState = {
  present: boolean
  rawStatus: DocStatusValue
  reasonPresent: boolean
}

export type TutorDocs = {
  cnic: DocState
  photo: DocState
  /** Optional (owner, 12 Nov 2026) — read for display, never required. */
  selfie: DocState
}

/** The documents the badge needs: the CNIC (PR-23 — photo and selfie optional). */
export const REQUIRED_DOCS = ['cnic'] as const
/** The documents whose rejection blocks activity (re-upload screen). */
const BLOCKING = ['cnic', 'photo'] as const

/** A document blocks the badge/activity when it is rejected, or was rejected and
 *  is awaiting re-review (reason still present and not yet re-approved). */
export function docBlocks(d: DocState): boolean {
  if (d.rawStatus === 'approved') return false
  return d.rawStatus === 'rejected' || d.reasonPresent
}

/** A document counts as submitted once a file is present (any non-'none' state). */
export function docSubmitted(d: DocState): boolean {
  return d.present && d.rawStatus !== 'none'
}

export function tutorDocsSubmitted(docs: TutorDocs): boolean {
  return REQUIRED_DOCS.every((k) => docSubmitted(docs[k]))
}

/** The CNIC or an uploaded photo is blocked by a rejection (blocks activity). */
export function tutorDocRejected(docs: TutorDocs): boolean {
  return BLOCKING.some((k) => docBlocks(docs[k]))
}

/** The Verified badge rule (PR-35): fee paid + (CNIC approved, or every
 *  Before-fee step completed — the stored flag, never with a rejected CNIC).
 *  PR-42: never while the account is paused for missing documents (the
 *  document period of a tutor who signed up from 1 Jan 2027 —
 *  lib/docPeriodCore). Shipped code always passes the period (null = none;
 *  npm run check:onboarding). */
export function tutorVerifiedBadgeOk(feePaid: boolean, docs: TutorDocs, beforeFeeDone = false, period: DocPeriod | null = null): boolean {
  if (!feePaid) return false
  if (periodBlocksBadge(period)) return false
  if (docs.cnic.present && docs.cnic.rawStatus === 'approved') return true
  return beforeFeeDone && !docBlocks(docs.cnic) && !docBlocks(docs.photo)
}

/** Why a paid tutor has no Verified badge (People "Paid, not verified"). */
export type NotVerifiedReason = 'cnic_waiting' | 'cnic_rejected' | 'cnic_missing' | 'photo_rejected' | 'steps_missing' | 'docs_paused'
export const NOT_VERIFIED_LABEL: Record<NotVerifiedReason, string> = {
  cnic_waiting: 'CNIC waiting',
  cnic_rejected: 'CNIC rejected',
  cnic_missing: 'CNIC not uploaded',
  photo_rejected: 'Photo rejected',
  steps_missing: 'Before-fee steps missing',
  docs_paused: 'Paused: documents missing',
}
export function notVerifiedReason(feePaid: boolean, docs: TutorDocs, beforeFeeDone = false, period: DocPeriod | null = null): NotVerifiedReason | null {
  if (!feePaid || tutorVerifiedBadgeOk(feePaid, docs, beforeFeeDone, period)) return null
  if (periodBlocksBadge(period)) return 'docs_paused'
  if (docBlocks(docs.cnic)) return 'cnic_rejected'
  if (docBlocks(docs.photo)) return 'photo_rejected'
  // Every Before-fee step done but a Before-fee document still waits for staff.
  if (docSubmitted(docs.cnic) && docs.cnic.rawStatus !== 'approved') return 'cnic_waiting'
  return 'steps_missing'
}

export type RejectedDoc = {
  key: 'cnic' | 'photo'
  label: string
  /** True once the member re-uploaded it and it is awaiting staff re-review
   *  (status back to pending/submitted but the reason still lingers). Drives
   *  "being reviewed" vs "please upload a correct …". */
  awaitingReview: boolean
}

const LABELS: Record<RejectedDoc['key'], { label: string }> = {
  cnic: { label: 'CNIC photo' },
  photo: { label: 'profile photo' },
}

/** The FIRST blocked required document (CNIC → photo), or null. Drives
 *  the single block screen. */
export function firstRejectedDoc(docs: TutorDocs): RejectedDoc | null {
  for (const key of BLOCKING) {
    const d = docs[key]
    if (docBlocks(d)) {
      return { key, ...LABELS[key], awaitingReview: d.rawStatus !== 'rejected' }
    }
  }
  return null
}

/** Where the member re-uploads — the identity section of tutor settings. */
export const REUPLOAD_HREF = '/tutor/dashboard/settings#identity'
