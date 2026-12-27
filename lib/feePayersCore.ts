// lib/feePayersCore.ts
//
// "Paid this month" on Admin → Overview (owner, 7 Oct 2026) — the PURE half:
// which Rs 199 Verification Fee payments count, and a tutor's overall
// document status. No I/O, so the counting rule is unit-tested.
//
// A payment counts when it is the fee (plan_code 'verified'), approved, still
// attached to an account (a deleted account's payment has user_id null), and
// not refunded. Each tutor counts ONCE. "This month" is the calendar month in
// Pakistan time; "the last 7 days" is the last 7 × 24 hours.

import type { TutorDocs } from './badgeRule'
import type { OnboardingSplit } from './onboardingSettingsCore'

export type FeePaymentRow = {
  userId: string | null
  status: string
  planCode: string | null
  /** When it was approved (ISO). */
  approvedAt: string | null
  refundedAmountPkr: number | null
  refundedAt: string | null
}

const PK_OFFSET_MS = 5 * 60 * 60 * 1000

/** The instant the current Pakistan-time calendar month began. */
export function pkMonthStartMs(nowMs: number): number {
  const shifted = new Date(nowMs + PK_OFFSET_MS)
  return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1) - PK_OFFSET_MS
}

export function countsAsFeePayment(r: FeePaymentRow): boolean {
  if (r.planCode !== 'verified' || r.status !== 'approved' || !r.userId || !r.approvedAt) return false
  if ((r.refundedAmountPkr ?? 0) > 0 || r.refundedAt) return false
  return Number.isFinite(Date.parse(r.approvedAt))
}

/** Distinct tutors paid this month and in the last 7 days. */
export function countFeePayers(rows: FeePaymentRow[], nowMs: number): { month: number; week: number } {
  const monthStart = pkMonthStartMs(nowMs)
  const weekStart = nowMs - 7 * 86_400_000
  const month = new Set<string>()
  const week = new Set<string>()
  for (const r of rows) {
    if (!countsAsFeePayment(r)) continue
    const t = Date.parse(r.approvedAt as string)
    if (t > nowMs) continue
    if (t >= monthStart) month.add(r.userId as string)
    if (t >= weekStart) week.add(r.userId as string)
  }
  return { month: month.size, week: week.size }
}

export type DocOverall = 'approved' | 'waiting' | 'rejected' | 'not_needed'

/** One word for a tutor's documents (PR-25: the CNIC decides — the photo and
 *  the selfie are optional): rejected if the CNIC or the photo is rejected,
 *  approved when the CNIC is, otherwise waiting. PR-36: no CNIC photos while
 *  the Owner set them to After fee → "not needed", unless an uploaded photo or
 *  selfie waits (the lib/tutorDocSummaryCore tutorDocKind rule). */
export function docOverall(docs: TutorDocs, split: OnboardingSplit): DocOverall {
  if (docs.cnic.rawStatus === 'rejected' || docs.photo.rawStatus === 'rejected') return 'rejected'
  if (docs.cnic.rawStatus === 'approved') return 'approved'
  if (docs.cnic.present && docs.cnic.rawStatus !== 'none') return 'waiting'
  if (split.cnic_photos === 'before') return 'waiting'
  const waits = (d: TutorDocs['photo']) => d.present && (d.rawStatus === 'pending' || d.rawStatus === 'submitted')
  if (waits(docs.photo) || waits(docs.selfie)) return 'waiting'
  return docs.photo.rawStatus === 'approved' || docs.selfie.rawStatus === 'approved' ? 'approved' : 'not_needed'
}
