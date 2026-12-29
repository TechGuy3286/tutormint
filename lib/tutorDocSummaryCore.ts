// lib/tutorDocSummaryCore.ts
//
// One combined "Documents" status for an admin tutor card (owner, 19 Oct
// 2026). Built ONLY from tutorCardStatuses() — the statuses the member page's
// Documents section (components/admin/TutorDocumentReview via
// lib/tutorDocuments loadDocumentStatuses) shows — so the card and the member
// page can never disagree about a tutor.
//
// PR-25 (owner): the CNIC alone decides the overall status — Verified = fee
// paid + CNIC approved; the profile photo and the selfie are optional.
//   CNIC approved → Approved (photo/selfie missing or not, or a photo waiting)
//   CNIC waiting  → Waiting for approval
//   CNIC rejected → Rejected (a rejected profile photo too: it still blocks
//                   applying — PR-23 firstRejectedDoc — and is the People
//                   Rejected stage)
//   CNIC missing  → Missing
// A missing photo or selfie reads "Not needed" on its own row, never a status
// that holds the tutor back. "Partly approved" is never produced for a tutor
// (the kind stays for parents: CNIC + address, lib/memberPageCore).
//
// PR-36 (owner, 27 Dec 2026): the Documents status follows the Owner's Tutor
// onboarding settings (lib/onboardingSettingsCore) — the same split the public
// Verified badge reads. While the CNIC photos are "After fee" a tutor without
// them is not "Missing": with no After-fee document uploaded the status is
// "Not needed"; an uploaded one reads Waiting / Approved / Rejected as before.
// Every caller passes the live split (npm run check:onboarding).
//
// PURE — unit-tested by scripts/test-doc-summary.ts and scripts/test-pr36.ts.

import type { CardDocState, CardStatuses } from '@/lib/tutorDocQueueCore'
import type { OnboardingSplit } from '@/lib/onboardingSettingsCore'
import type { DocPeriod } from '@/lib/docPeriodCore'
import { notVerifiedReason, tutorVerifiedBadgeOk, type DocState as BadgeDocState, type NotVerifiedReason, type TutorDocs } from '@/lib/badgeRule'

export type DocSummaryKind = 'approved' | 'waiting' | 'rejected' | 'partial' | 'none' | 'not_needed'

export type DocSummary = {
  kind: DocSummaryKind
  /** The row's text, e.g. "🟡 Waiting for approval (2)". */
  label: string
  /** The one-line breakdown: "CNIC ✅ · Photo 🟡 · Selfie ⚪ · Video —". */
  breakdown: string
  /** Required items waiting for a decision. */
  waitingCount: number
}

const ITEMS: { key: keyof CardStatuses; name: string }[] = [
  { key: 'cnic', name: 'CNIC' },
  { key: 'profilePic', name: 'Photo' },
  { key: 'selfie', name: 'Selfie' },
]

/** What one required item counts as. A Pending status with no file on file is
 *  not uploaded — the same rule as the approval queue (tutorWaiting). */
export function itemState(s: CardDocState): 'approved' | 'waiting' | 'rejected' | 'none' {
  if (s.status === 'rejected') return 'rejected'
  if (s.status === 'pending') return s.hasUpload ? 'waiting' : 'none'
  if (s.status === 'approved') return 'approved'
  return 'none'
}

const ICON = { approved: '✅', waiting: '🟡', rejected: '🔴', none: '⚪' } as const

function videoIcon(videoStatus: string | null | undefined): string {
  if (videoStatus === 'approved') return '✅'
  if (videoStatus === 'uploaded') return '🟡'
  if (videoStatus === 'rejected') return '🔴'
  return '—'
}

export function docSummary(statuses: CardStatuses, videoStatus: string | null | undefined, split: OnboardingSplit): DocSummary {
  const states = ITEMS.map((i) => ({ name: i.name, state: itemState(statuses[i.key]) }))
  // PR-25: a missing photo / selfie is optional — "not needed", not ⚪.
  // PR-36: the CNIC photos too while they are After fee.
  const cnicOptional = split.cnic_photos === 'after'
  const breakdown = [
    ...states.map((s) => (s.state === 'none' && (s.name !== 'CNIC' || cnicOptional) ? `${s.name} not needed` : `${s.name} ${ICON[s.state]}`)),
    `Video ${videoIcon(videoStatus)}`,
  ].join(' · ')
  const rejected = states.filter((s) => s.state === 'rejected' && s.name !== 'Selfie').map((s) => s.name)
  const waitingCount = states.filter((s) => s.state === 'waiting').length

  const kind = tutorDocKind(statuses, split)
  if (kind === 'not_needed') return { kind, label: `✓ ${NOT_NEEDED_LABEL}`, breakdown, waitingCount }
  if (kind === 'rejected') return { kind, label: `🔴 Rejected — ${rejected.join(', ')}`, breakdown, waitingCount }
  if (kind === 'waiting') return { kind, label: `🟡 Waiting for approval (${waitingCount})`, breakdown, waitingCount }
  if (kind === 'approved') return { kind, label: waitingCount > 0 ? `✅ Approved · ${waitingCount} ${waitingCount === 1 ? 'upload' : 'uploads'} waiting` : '✅ Approved', breakdown, waitingCount }
  return { kind: 'none', label: '⚪ CNIC missing', breakdown, waitingCount }
}

/** The overall Documents status of a tutor. PR-25: the CNIC decides; a
 *  rejected profile photo still reads Rejected (it blocks applying); never
 *  'partial'. PR-36: with no CNIC photos on file it follows the Owner's
 *  settings — a document step set to Before fee and not uploaded → Missing;
 *  otherwise the uploaded After-fee documents decide (one waiting → Waiting,
 *  one approved → Approved) and with none uploaded → Not needed. */
export function tutorDocKind(statuses: CardStatuses, split: OnboardingSplit): Exclude<DocSummaryKind, 'partial'> {
  const cnic = itemState(statuses.cnic)
  const photo = itemState(statuses.profilePic)
  const selfie = itemState(statuses.selfie)
  if (cnic === 'rejected' || photo === 'rejected') return 'rejected'
  if (cnic === 'waiting') return 'waiting'
  if (cnic === 'approved') return 'approved'
  // No CNIC photos on file.
  if (split.cnic_photos === 'before') return 'none'
  if ((split.photo === 'before' && photo === 'none') || (split.selfie === 'before' && selfie === 'none')) return 'none'
  if (photo === 'waiting' || selfie === 'waiting') return 'waiting'
  if (photo === 'approved' || selfie === 'approved') return 'approved'
  return 'not_needed'
}

/** PR-36: the card's document states in the shape of the ONE Verified-badge
 *  rule (lib/badgeRule). A new upload of an approved document (`rereview`)
 *  keeps its approval; a rejection reason on a waiting re-upload still blocks. */
export function badgeDocsFromCard(s: CardStatuses): TutorDocs {
  const one = (d: CardDocState): BadgeDocState => {
    if (d.status === 'approved' || (d.status === 'pending' && d.rereview)) return { present: true, rawStatus: 'approved', reasonPresent: false }
    if (d.status === 'rejected') return { present: true, rawStatus: 'rejected', reasonPresent: true }
    if (d.status === 'pending' && d.hasUpload) return { present: true, rawStatus: 'pending', reasonPresent: !!(d.reason ?? '').trim() }
    return { present: false, rawStatus: 'none', reasonPresent: false }
  }
  return { cnic: one(s.cnic), photo: one(s.profilePic), selfie: one(s.selfie) }
}

/** PR-36: the admin "Verified" — the public badge rule itself (fee paid +
 *  CNIC approved or every Before-fee step done; a rejection pauses it). */
export function adminTutorVerified(feePaid: boolean, statuses: CardStatuses, beforeFeeDone: boolean, period: DocPeriod | null = null): boolean {
  return tutorVerifiedBadgeOk(feePaid, badgeDocsFromCard(statuses), beforeFeeDone, period)
}

/** PR-36: why a paid tutor has no badge — lib/badgeRule notVerifiedReason. */
export function adminNotVerifiedReason(feePaid: boolean, statuses: CardStatuses, beforeFeeDone: boolean, period: DocPeriod | null = null): NotVerifiedReason | null {
  return notVerifiedReason(feePaid, badgeDocsFromCard(statuses), beforeFeeDone, period)
}

/** PR-25: a missing profile photo or selfie reads "Not needed" (optional) —
 *  never "Not uploaded", never "Approved". */
export const NOT_NEEDED_LABEL = 'Not needed'

/** The status word shown for one optional item (profile photo, selfie). */
export function optionalItemWord(s: CardDocState): string {
  const st = itemState(s)
  if (st === 'none') return NOT_NEEDED_LABEL
  return st === 'approved' ? 'Approved' : st === 'waiting' ? 'Waiting for approval' : 'Rejected'
}

/** One colour per status, shared by the tutor cards' Documents row and the
 *  member page's Documents fact (owner, 20 Oct 2026): green approved, amber
 *  waiting or partly approved, red only for rejected, grey for not uploaded. */
export const DOC_KIND_TONE: Record<DocSummaryKind, string> = {
  approved: 'text-tm-green-deep',
  waiting: 'text-tm-gold-ink',
  partial: 'text-tm-gold-ink',
  rejected: 'text-tm-red',
  none: 'text-gray-500',
  // PR-36: the green "✓ Not needed" of the photo / selfie boxes.
  not_needed: 'text-tm-green-deep',
}

/** PR-37: documents are reviewed after payment — the small note under an
 *  unpaid tutor's "Waiting for approval" Documents label. */
export const REVIEWED_AFTER_PAYMENT = 'Reviewed after payment'

/** PR-37: show the note? An unpaid tutor whose Documents status reads waiting. */
export function reviewedAfterPaymentNote(kind: DocSummaryKind | null | undefined, paid: boolean | null | undefined): boolean {
  return kind === 'waiting' && paid === false
}

// ── The Tutors list's filter chips ────────────────────────────────────────

export type DocFilter = 'all' | 'waiting' | 'approved' | 'rejected' | 'none' | 'not_needed'
// PR-25: no 'Partly approved' chip — the CNIC alone decides (an old ?docs=partial
// address falls back to All). PR-36: "Not needed" (no After-fee document
// uploaded), so the chips still add up to All.
export const DOC_FILTERS: DocFilter[] = ['all', 'waiting', 'approved', 'rejected', 'none', 'not_needed']

export function isDocFilter(v: string): v is DocFilter {
  return (DOC_FILTERS as string[]).includes(v)
}

export function docFilterLabel(f: DocFilter, isOwner: boolean): string {
  if (f === 'waiting') return isOwner ? 'Waiting for my approval' : 'Waiting for approval'
  return { all: 'All', approved: 'Approved', rejected: 'Rejected', none: 'Missing', not_needed: 'Not needed' }[f]
}

type WithDocs = { docs?: { kind: DocSummaryKind; oldestUploadAt: string | null } | null }

export function matchesDocFilter(it: WithDocs, f: DocFilter): boolean {
  if (f === 'all') return true
  return it.docs?.kind === f
}

/** The rows a chip shows, in order. "Waiting" is oldest upload first (an
 *  unknown upload time goes last); every other chip keeps the list's order. */
export function applyDocFilter<T extends WithDocs>(items: T[], f: DocFilter): T[] {
  const out = items.filter((it) => matchesDocFilter(it, f))
  if (f !== 'waiting') return out
  return out
    .map((it, i) => ({ it, i }))
    .sort((a, b) => {
      const x = a.it.docs?.oldestUploadAt ?? null
      const y = b.it.docs?.oldestUploadAt ?? null
      if (x && y && x !== y) return x.localeCompare(y)
      if (x && !y) return -1
      if (!x && y) return 1
      return a.i - b.i
    })
    .map((p) => p.it)
}

/** Each chip's count — by construction the length of what the chip shows. */
export function docFilterCounts<T extends WithDocs>(items: T[]): Record<DocFilter, number> {
  const out = {} as Record<DocFilter, number>
  for (const f of DOC_FILTERS) out[f] = applyDocFilter(items, f).length
  return out
}

/** The card's free-text line without its "Joined <date>" part — the details
 *  table already shows the joined date (owner, 19 Oct 2026) — and without a
 *  "stopped at …" / "Next: …" / "Still to do …" part: the card shows the step
 *  once, as its own "Next:" line (owner, 20 Oct 2026). */
export function withoutJoined(detail: string | null | undefined): string | null {
  if (!detail) return null
  const kept = detail
    .split(' · ')
    .map((s) => s.trim())
    .filter((s) => s && !/^(joined|stopped at|next:|still to do)/i.test(s))
  return kept.length ? kept.join(' · ') : null
}

// ── One way to turn stored rows into the card statuses ────────────────────
// Used by BOTH the member page's loader (lib/tutorDocuments
// loadDocumentStatuses) and the batch loader for the cards
// (lib/tutorDocSummaries), so the two read the same facts the same way.

export type TutorDocRow = {
  verification_state?: string | null
  verification_rejection_reason?: string | null
  cnic_verified_at?: string | null
  cnic_number?: string | null
  cnic_image_path?: string | null
  avatar_url?: string | null
  profile_pic_status?: string | null
  profile_pic_reason?: string | null
  profile_pic_rereview_at?: string | null
  selfie_status?: string | null
  selfie_reason?: string | null
}

export function tutorDocFactsFromRow(
  p: TutorDocRow,
  docs: { hasSelfieFile: boolean; hasCnicReview: boolean; hasSelfieReview: boolean; hasCnicFile?: boolean },
): import('@/lib/tutorDocQueueCore').TutorDocFacts {
  return {
    verification_state: p.verification_state ?? null,
    verification_rejection_reason: p.verification_rejection_reason ?? null,
    cnic_verified_at: p.cnic_verified_at ?? null,
    cnic_number: p.cnic_number ?? null,
    cnic_image_path: p.cnic_image_path ?? null,
    avatar_url: p.avatar_url ?? null,
    profile_pic_status: p.profile_pic_status ?? null,
    profile_pic_reason: p.profile_pic_reason ?? null,
    selfie_status: p.selfie_status ?? null,
    selfie_reason: p.selfie_reason ?? null,
    hasSelfieFile: docs.hasSelfieFile,
    hasCnicFile: !!docs.hasCnicFile,
    hasCnicReview: docs.hasCnicReview,
    hasSelfieReview: docs.hasSelfieReview,
    profile_pic_rereview_at: p.profile_pic_rereview_at ?? null,
  }
}

/**
 * The red "Review" button on an admin tutor card (owner, 21 Oct 2026): shown
 * only when there is something for the Owner to decide — a document waiting.
 * A tutor whose documents are all approved (e.g. on Paid today), rejected and
 * not re-uploaded, or never uploaded has nothing to review. A card with no
 * Documents row (a parent) keeps the button: its list decided it is needed.
 */
export function showReviewButton(reviewHref: string | null | undefined, docs: Pick<DocSummary, 'kind'> | null | undefined): boolean {
  if (!reviewHref) return false
  if (!docs) return true
  return docs.kind === 'waiting'
}
