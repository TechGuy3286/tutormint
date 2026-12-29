// lib/tutorPipelineCardCore.ts
//
// PURE, client-safe. One tutor's People → Tutors pipeline card (owner, 8 Nov
// 2026), built from facts the server loads (lib/tutorPipeline): the stage, what
// is missing or rejected, where the follow-ups stand and the stage's WhatsApp
// text. The stored list tags and the badge / Overview counts read the SAME
// helpers here, so a count is always the length of its view.
//
// Unit-tested by scripts/test-tutor-pipeline.ts.

import { planTag, type PaidPlanTag, type UpgradeHeld } from '@/lib/upgradePlanCore'
import { firstNameOf } from '@/lib/staffOutreachCore'
import { adminTutorVerified, itemState } from '@/lib/tutorDocSummaryCore'
import type { CardDocState, CardStatuses } from '@/lib/tutorDocQueueCore'
import type { Welcome } from '@/lib/paidWelcomeCore'
import type { NiMark } from '@/lib/notInterestedCore'
import { DEFAULT_SPLIT, type OnboardingSplit } from '@/lib/onboardingSettingsCore'
import { docsLocked, periodTags, type DocPeriod } from '@/lib/docPeriodCore'
import type { DropoffKey } from '@/lib/onboardingDropoffCore'
import {
  ATTEMPT_LABEL,
  docsReadyForReview,
  docsUploadedNotPaid,
  followState,
  followTag,
  KIND_LABEL,
  retryPending,
  REUPLOADED,
  PAID_UNVERIFIED,
  UPLOADED_UNPAID,
  type CallAttempt,
  type PipeKind,
  isFollowStage,
  missingDocs,
  paidNudges,
  photoMissing,
  pendingDocs,
  pipelineStage,
  pipeMessage,
  rejectedDocs,
  type DocState,
  type FollowState,
  type PipeContact,
  type PipeDocs,
  type PipeStage,
  FU_TRIED,
  FU_APPROVED_TODAY,
  approvedOnPkDay,
} from '@/lib/tutorPipelineCore'

/** What a People → Tutors card carries about the pipeline. */
export type PipeCard = {
  stage: PipeStage
  /** 'not' / 'done' for a stage that is followed up; null otherwise. */
  section: 'not' | 'done' | null
  missing: string[]
  /** PR-35 B.4: a paid tutor's items still to finish — "No photo", "No
   *  degree" — nudges, never blockers. Older stored rows have none. */
  nudges?: string[]
  /** PR-23: no profile photo on file — the small "Photo missing" tag (never a
   *  stage). Older stored rows have none until the next summary run. */
  photoMissing?: boolean
  /** Uploaded and waiting for a decision (owner, 9 Nov 2026). Older stored
   *  rows have none until the next summary run. */
  pending?: string[]
  /** profiles.profile_completion when the card was built — the status line
   *  reads it, so the line and the stage never disagree. */
  completion?: number
  /** No verified mobile number on file: bottom of the stage, never in a
   *  badge, "No mobile number — can't follow up". */
  noMobile?: boolean
  /** The current profile photo / selfie looks almost entirely black or blank
   *  (lib/photoBlankCore). A flag for staff only — nothing is rejected by it. */
  blank?: ('photo' | 'selfie' | 'cnic')[]
  rejected: { name: string; reason: string | null }[]
  /** Rejected: a WhatsApp was sent in this stage. */
  informed: boolean
  follow: (Pick<FollowState, 'sent' | 'nextNumber' | 'nextKind' | 'dueAt'> & { retryAt?: string | null }) | null
  lastContact: { at: string; kind: string; by: string | null } | null
  /** The newest call attempt ("No answer", "Wrong number") after the last
   *  follow-up of this stage (owner, 15 Nov 2026). */
  lastAttempt?: { at: string; outcome: CallAttempt; by: string | null } | null
  /** Uploaded a new document after a rejection, not yet decided (owner, 15 Nov
   *  2026): tagged "Re-uploaded", top of the stage; clears on the decision. */
  reuploaded?: boolean
  /** Approved, fee pending: when the CNIC was approved (PR-25). */
  approvedAt?: string | null
  /** When the tutor entered the current stage (approved: the approval; rejected:
   *  the first rejection; null = not known). Follow-ups count only from here
   *  (owner, 16 Nov 2026 — PR-02). Older stored rows have none until rebuilt. */
  enteredAt?: string | null
  /** Started a Verification Fee payment that never completed and has not paid
   *  since (owner, 15 Nov 2026): the "Tried to pay" chip in Approved, fee pending. */
  triedToPay?: boolean
  /** The stage's WhatsApp text (no number in it). */
  message: string | null
  notInterested: boolean
  /** The live Not interested mark — reason, note, who, when (owner, 11 Nov 2026). */
  niMark?: NiMark | null
  paused: boolean
  lastActiveAt: string | null
  oldestUploadAt: string | null
  /** Paid cards (owner, 9 Nov 2026): when the Verification Fee was paid, whether
   *  the badge is earned (fee + CNIC approved, PR-25; the status image also needs an approved photo — the
   *  selfie is optional since 12 Nov 2026), and the standing welcome. Older
   *  stored rows have none until the next run. */
  paidAt?: string | null
  badge?: boolean
  /** The optional selfie is approved: "Selfie checked ✓" (staff and the tutor
   *  only — never a public badge; owner, 12 Nov 2026). */
  selfieChecked?: boolean
  welcome?: Welcome | null
  /** A paid tutor's Premium / Featured upgrade and its end date (owner, 10 Nov
   *  2026); none = Verified. Older stored rows have none until the next run. */
  plan?: UpgradeHeld | null
  /** PR-42: the document period (tutors who signed up from 1 Jan 2027 and
   *  paid): "Documents due (N days left)" / "Paused: documents missing". */
  docPeriod?: DocPeriod | null
  /** PR-42 Part D: where an unpaid tutor stopped in onboarding (People →
   *  "Stopped at"; lib/onboardingDropoffCore). Null once paid. */
  stopStep?: DropoffKey | null
}

const NO_DOC: CardDocState = { status: 'none', reason: null, hasUpload: false }
const NO_DOC_STATUSES: CardStatuses = { cnic: NO_DOC, profilePic: NO_DOC, selfie: NO_DOC }

/** The document facts a card is built from (lib/tutorDocSummaries CardDocs). */
export type PipeDocFacts = {
  statuses: CardStatuses
  oldestUploadAt: string | null
  approvedAt?: string | null
  /** When the first still-standing rejection of the CNIC or photo was made. */
  rejectedAt?: string | null
}

/** When a tutor entered a stage (PR-02): approved → the approval; rejected →
 *  the rejection; other stages → null (every contact of the stage counts). */
export function stageEnteredAt(stage: PipeStage, d: PipeDocFacts | null | undefined): string | null {
  if (stage === 'approved') return d?.approvedAt ?? null
  if (stage === 'rejected') return d?.rejectedAt ?? null
  return null
}

/**
 * A rejected document was replaced and the new one waits for a decision (owner,
 * 15 Nov 2026). A new file after a rejection goes back to waiting and KEEPS the
 * rejection reason (lib/docUploadStatusCore), so "waiting with a reason on
 * record" is the re-upload. Any decision — approve or reject — ends it.
 */
export function reuploadedAfterRejection(statuses: CardStatuses | null | undefined): boolean {
  if (!statuses) return false
  return [statuses.cnic, statuses.profilePic, statuses.selfie].some(
    (s) => itemState(s) === 'waiting' && !s.rereview && typeof s.reason === 'string' && s.reason.trim() !== '',
  )
}

const state = (s: CardDocState | undefined): DocState => (s ? itemState(s) : 'none')

export function pipeDocsOf(d: PipeDocFacts | null | undefined): PipeDocs & { reasons: { cnic: string | null; photo: string | null; selfie: string | null } } {
  return {
    cnic: state(d?.statuses.cnic),
    photo: state(d?.statuses.profilePic),
    selfie: state(d?.statuses.selfie),
    reasons: {
      cnic: d?.statuses.cnic.reason ?? null,
      photo: d?.statuses.profilePic.reason ?? null,
      selfie: d?.statuses.selfie.reason ?? null,
    },
  }
}

const newest = (cs: PipeContact[]) => [...cs].sort((x, y) => Date.parse(y.at) - Date.parse(x.at))[0] ?? null

/** One tutor's pipeline card from its facts. Paid, Waiting and Not interested
 *  tutors carry no follow-up due (the sequence stops). */
export function pipeCardFrom(a: {
  name: string
  feePaid: boolean
  /** profiles.profile_completion. */
  completion?: number
  /** A verified mobile number on file (false = can't follow up). */
  mobileOk?: boolean
  blank?: ('photo' | 'selfie' | 'cnic')[]
  docs: PipeDocFacts | null | undefined
  contacts: PipeContact[]
  notInterested: boolean
  niMark?: NiMark | null
  paused: boolean
  lastActiveAt: string | null
  support: string | null
  nowMs: number
  paidAt?: string | null
  welcome?: Welcome | null
  plan?: UpgradeHeld | null
  /** lib/paymentAttemptsCore triedToPay. */
  triedToPay?: boolean
  /** PR-35: the Owner's Tutor onboarding settings (absent = the defaults). */
  split?: OnboardingSplit
  /** PR-35: a CNIC number is on file. */
  cnicNumber?: boolean
  /** PR-35: every Before-fee step completed (the stored flag). */
  beforeFeeDone?: boolean
  /** PR-35: completion items still to do (tutor_onboarding_state.incomplete). */
  incomplete?: string[] | null
  /** PR-42: the document period (null = none; check:onboarding requires lib/tutorPipeline to pass it). */
  docPeriod?: DocPeriod | null
  /** PR-42 Part D: lib/onboardingDropoffCore dropoffStep (unpaid only). */
  stopStep?: DropoffKey | null
}): PipeCard {
  const d = pipeDocsOf(a.docs)
  const completion = a.completion ?? 0
  const stage = pipelineStage({ ...d, feePaid: a.feePaid, completion, split: a.split, cnicNumber: a.cnicNumber })
  const missing = missingDocs({ ...d, split: a.split, cnicNumber: a.cnicNumber })
  const rejected = rejectedDocs(d, d.reasons)
  const enteredAt = stageEnteredAt(stage, a.docs)
  const follow = isFollowStage(stage) ? followState(stage, a.contacts, a.nowMs, enteredAt) : null
  const lc = newest(a.contacts)
  return {
    stage,
    section: follow ? follow.section : null,
    missing,
    nudges: a.feePaid ? paidNudges(a.incomplete) : [],
    photoMissing: photoMissing(d),
    pending: pendingDocs(d),
    completion,
    noMobile: a.mobileOk === false,
    blank: a.blank ?? [],
    rejected,
    informed: follow?.informed ?? false,
    follow: follow ? { sent: follow.sent, nextNumber: follow.nextNumber, nextKind: follow.nextKind, dueAt: follow.dueAt, retryAt: follow.retryAt ?? null } : null,
    lastContact: lc ? { at: lc.at, kind: lc.kind, by: lc.staffName } : null,
    lastAttempt: follow?.lastAttempt ?? null,
    reuploaded: reuploadedAfterRejection(a.docs?.statuses),
    approvedAt: stage === 'approved' ? (a.docs?.approvedAt ?? null) : null,
    enteredAt,
    triedToPay: stage === 'approved' && !!a.triedToPay,
    message: isFollowStage(stage) ? pipeMessage(stage, { firstName: firstNameOf(a.name), missing, rejected, supportWhatsapp: a.support }) : null,
    notInterested: a.notInterested,
    niMark: a.notInterested ? (a.niMark ?? null) : null,
    paused: a.paused,
    lastActiveAt: a.lastActiveAt,
    oldestUploadAt: a.docs?.oldestUploadAt ?? null,
    paidAt: a.feePaid ? (a.paidAt ?? null) : null,
    // PR-35: Verified = fee paid + (CNIC approved, or every Before-fee step
    // completed — the stored flag; lib/badgeRule).
    // PR-36: the badge rule itself (lib/badgeRule via adminTutorVerified).
    // PR-42: the document period too (a locked tutor shows no badge).
    badge: adminTutorVerified(a.feePaid, a.docs?.statuses ?? NO_DOC_STATUSES, !!a.beforeFeeDone, a.docPeriod ?? null),
    docPeriod: a.feePaid ? (a.docPeriod ?? null) : null,
    stopStep: a.feePaid ? null : (a.stopStep ?? null),
    selfieChecked: d.selfie === 'approved',
    welcome: a.feePaid ? (a.welcome ?? null) : null,
    plan: a.feePaid ? (a.plan ?? null) : null,
  }
}

/** The card again after its contacts changed (a follow-up logged or undone),
 *  keeping its stored stage. */
export function withContacts(p: PipeCard, contacts: PipeContact[], nowMs: number): PipeCard {
  if (!isFollowStage(p.stage)) return p
  const f = followState(p.stage, contacts, nowMs, p.enteredAt ?? (p.stage === 'approved' ? p.approvedAt : null))
  const lc = newest(contacts)
  return {
    ...p,
    section: f.section,
    informed: f.informed,
    follow: { sent: f.sent, nextNumber: f.nextNumber, nextKind: f.nextKind, dueAt: f.dueAt, retryAt: f.retryAt ?? null },
    lastContact: lc ? { at: lc.at, kind: lc.kind, by: lc.staffName } : null,
    lastAttempt: f.lastAttempt ?? null,
  }
}

/** A follow-up is due now: a followed-up stage, Not followed up, not marked
 *  Not interested. The People badge and the Overview rows count these. */
export function followUpDue(p: PipeCard): boolean {
  return isFollowStage(p.stage) && !p.notInterested && p.section === 'not'
}

/**
 * The People badge's follow-up part and the Overview "Fee pending, not followed
 * up" row: EXACTLY the "Approved, fee pending · Not followed up (due now)" chip
 * (owner, 16 Nov 2026 — PR-02: the badge and the Overview use the chips' own
 * numbers). Supersedes the 9 Nov / 15 Nov rule that left out tutors with no
 * mobile and a "No answer" retry pending — those are on the chip, so they are
 * counted; the card still says "No mobile number" / "try again <date>".
 */
export function feePendingDue(p: PipeCard, _nowMs = Date.now()): boolean {
  return p.stage === 'approved' && followUpDue(p)
}

/** Tried to pay (PR-02): Approved, fee pending, started a fee payment that never
 *  completed, AND due now — a subset of Not followed up (due now). After a
 *  follow-up they leave the chip; they return when due. The card's label shows
 *  in every view (triedToPay), the chip only while due. */
export function triedToPayDue(p: Pick<PipeCard, 'stage' | 'section' | 'triedToPay'>): boolean {
  return p.stage === 'approved' && p.section === 'not' && !!p.triedToPay
}

/** The "Approved today" label on a card (PR-07): Approved, fee pending, with
 *  the CNIC approved on today's Pakistan date (PR-25). Shown all day in every
 *  view, contacted or not. */
export function approvedTodayLabel(p: Pick<PipeCard, 'stage' | 'approvedAt'>, nowMs: number = Date.now()): boolean {
  return p.stage === 'approved' && approvedOnPkDay(p.approvedAt, nowMs)
}

/** The "Approved today" CHIP (PR-07): approved today, fee not paid, due now and
 *  never followed up in this stage — a subset of Not followed up (due now). The
 *  first follow-up takes them out at once (sent becomes 1). Not interested
 *  tutors are never in the chips. */
export function approvedTodayDue(p: Pick<PipeCard, 'stage' | 'section' | 'approvedAt' | 'follow' | 'notInterested'>, nowMs: number = Date.now()): boolean {
  return p.stage === 'approved' && p.section === 'not' && !p.notInterested && (p.follow?.sent ?? 0) === 0 && approvedOnPkDay(p.approvedAt, nowMs)
}

/** Ready for review (lib/tutorPipelineCore docsReadyForReview) from the
 *  document facts — PR-37: paid tutors only (`feePaid`). `completion` is kept
 *  for the callers; it never decides. */
export function readyForReviewFrom(docs: PipeDocFacts | null | undefined, _completion: number, split: OnboardingSplit, feePaid: boolean): boolean {
  return docsReadyForReview(pipeDocsOf(docs), split, feePaid)
}

/** The document states read back from a card (CNIC and photo exactly; the
 *  selfie only matters when it is waiting). */
export function docsFromCard(p: Pick<PipeCard, 'pending' | 'missing' | 'rejected'>): PipeDocs {
  const st = (name: string, required: boolean): DocState => {
    if ((p.pending ?? []).includes(name)) return 'waiting'
    if (required && (p.missing ?? []).includes(name)) return 'none'
    if (required && (p.rejected ?? []).some((r) => r.name === name)) return 'rejected'
    return required ? 'approved' : 'none'
  }
  return { cnic: st('CNIC', true), photo: st('Profile photo', true), selfie: st('Selfie', false) }
}

/** A card was built with the Owner's settings already applied: its CNIC reads
 *  back as 'none' only when "CNIC" is one of its Before-fee steps missing
 *  (lib/tutorPipelineCore beforeFeeDocsMissing), so read back it is judged as
 *  Before fee — the same answer the live rule gave when the card was built. */
const AS_BUILT: OnboardingSplit = { ...DEFAULT_SPLIT, cnic_photos: 'before' }

/** Counted in the People "documents waiting" badge, the Overview "Documents to
 *  approve" and the "Waiting for approval" chip — PR-37: PAID tutors only. */
export function cardReadyForReview(p: PipeCard): boolean {
  return docsReadyForReview(docsFromCard(p), AS_BUILT, p.stage === 'paid')
}

/** PR-37: the "Uploaded, not paid" chip — an unpaid tutor's upload waiting. */
export function cardUploadedNotPaid(p: PipeCard): boolean {
  return docsUploadedNotPaid(docsFromCard(p), AS_BUILT, p.stage === 'paid')
}

const BLANK_NAME = { photo: 'Profile photo', selfie: 'Selfie' } as const

/** "Photo looks blank: Selfie" — which current photo(s) staff should look at;
 *  a flagged CNIC side reads "CNIC image looks blank" (owner, 16 Nov 2026). */
export function blankLine(p: Pick<PipeCard, 'blank'>): string | null {
  const b = p.blank ?? []
  if (b.length === 0) return null
  const photos = b.filter((k): k is 'photo' | 'selfie' => k !== 'cnic')
  const parts: string[] = []
  if (photos.length) parts.push(`Photo looks blank: ${photos.map((k) => BLANK_NAME[k]).join(', ')}`)
  if (b.includes('cnic')) parts.push('CNIC image looks blank')
  return parts.join(' · ')
}

/**
 * The card's ONE status line (owner, 9 Nov 2026), built only from the card so
 * it can never disagree with the stage:
 *   missing   "Missing: CNIC, Profile photo · Profile 64%"; with an upload
 *             waiting "CNIC waiting approval · Profile photo missing · …"; all
 *             uploaded but under 80%: "… · Profile 64% (80% needed for review)"
 *   waiting   "Waiting approval: CNIC, Selfie · Profile 90%"
 *   rejected  "Rejected: CNIC (blurry) · Profile 70% · Informed: no"
 * (The selfie is optional: it is never "missing"; an uploaded one waiting for
 * review is still named.)
 *   approved  "Documents approved · fee pending · Profile 95%"
 *   paid      "Fee paid · Profile 100%" (plus anything still waiting)
 */
export function pipeStatusLine(p: PipeCard): string {
  const pct = typeof p.completion === 'number' ? `Profile ${p.completion}%` : null
  const pending = p.pending ?? []
  const parts: string[] = []
  if (p.stage === 'missing') {
    if (pending.length === 0) parts.push(`Missing: ${p.missing.length ? p.missing.join(', ') : 'documents'}`)
    else parts.push(...pending.map((n) => `${n} waiting approval`), ...p.missing.map((n) => `${n} missing`))
    if (pct) parts.push(p.missing.length === 0 && pending.length > 0 ? `${pct} (80% needed for review)` : pct)
  } else if (p.stage === 'waiting') {
    parts.push(`Waiting approval: ${pending.join(', ') || 'documents'}`)
    if (pct) parts.push(pct)
  } else if (p.stage === 'rejected') {
    parts.push(`Rejected: ${p.rejected.map((r) => (r.reason ? `${r.name} (${r.reason})` : r.name)).join(', ')}`)
    parts.push(...pending.map((n) => `${n} waiting approval`), ...p.missing.map((n) => `${n} missing`))
    if (pct) parts.push(pct)
    parts.push(`Informed: ${p.informed ? 'yes' : 'no'}`)
  } else if (p.stage === 'approved') {
    // PR-37: an unpaid upload is reviewed after payment.
    parts.push(pending.length ? `${pending.join(', ')} uploaded · reviewed after payment · fee pending` : 'Documents approved · fee pending')
    if (pct) parts.push(pct)
  } else {
    parts.push('Fee paid', ...pending.map((n) => `${n} waiting approval`))
    if (pct) parts.push(pct)
  }
  return parts.join(' · ')
}

/** "Copy profile link" and "Share on WhatsApp" only for a tutor who has paid
 *  the Verification Fee (owner, 9 Nov 2026) — an unpaid profile is not public. */
export function showProfileShare(feePaid: boolean | null | undefined): boolean {
  return feePaid === true
}

/** The line for a tutor nobody can reach. */
export const NO_MOBILE_LINE = "No mobile number — can't follow up"

/** The tags a card is stored with (admin_list_rows). `stages` and `fus` are
 *  ARRAY tags (admin_list_page matches an element) behind the stage row (with
 *  its "Re-uploaded" chip) and the follow-up chips (owner, 15 Nov 2026); `stage`
 *  and `fu` stay as they were for older readers. */
export function pipeTags(p: PipeCard, nowMs: number = Date.now()): {
  stage: PipeStage
  stages: string[]
  fu: 'not' | 'done' | 'na'
  fus: string[]
  reup: boolean
  ni: boolean
  informed: boolean
  plan: PaidPlanTag | 'na'
  stop: DropoffKey | 'na'
} {
  return {
    stage: p.stage,
    // PR-37: 'waiting' (paid, a document to review) and "Uploaded, not paid"
    // are overlays on the stage, like "Re-uploaded".
    stages: [
      p.stage,
      ...(cardReadyForReview(p) ? ['waiting'] : []),
      ...(p.reuploaded ? [REUPLOADED] : []),
      ...(paidNotVerified(p) ? [PAID_UNVERIFIED] : []),
      ...(cardUploadedNotPaid(p) ? [UPLOADED_UNPAID] : []),
      // PR-42: "Documents due" / "Paused: documents missing" (paid only).
      ...(p.stage === 'paid' ? periodTags(p.docPeriod) : []),
    ],
    fu: p.section ?? 'na',
    fus: [
      ...followTag({ section: p.section, sent: p.follow?.sent ?? 0 }),
      ...(triedToPayDue(p) ? [FU_TRIED] : []),
      ...(approvedTodayDue(p, nowMs) ? [FU_APPROVED_TODAY] : []),
    ],
    reup: !!p.reuploaded,
    ni: p.notInterested,
    informed: p.informed,
    plan: planTag(p.stage, p.plan),
    // PR-42 Part D: People → "Stopped at" (unpaid tutors only).
    stop: p.stage !== 'paid' && p.stopStep ? p.stopStep : 'na',
  }
}

/** Paid but no Verified badge (PR-23: Verified = fee + CNIC approved). */
export function paidNotVerified(p: Pick<PipeCard, 'stage' | 'badge'>): boolean {
  return p.stage === 'paid' && !p.badge
}

/** Why a paid tutor is not Verified, from the card: "CNIC rejected" /
 *  "CNIC not uploaded" / "CNIC waiting". null when Verified or not paid. */
export function paidNotVerifiedReason(p: Pick<PipeCard, 'stage' | 'badge' | 'missing' | 'rejected' | 'pending' | 'docPeriod'>): string | null {
  if (!paidNotVerified(p)) return null
  // PR-42: a tutor paused for missing documents.
  if (docsLocked(p.docPeriod)) return 'Paused: documents missing'
  if ((p.rejected ?? []).some((r) => r.name === 'CNIC')) return 'CNIC rejected'
  if ((p.rejected ?? []).some((r) => r.name === 'Profile photo')) return 'Photo rejected'
  // PR-35: the Before-fee steps (Owner's Tutor onboarding settings).
  if ((p.missing ?? []).includes('CNIC number')) return 'No CNIC number'
  if ((p.missing ?? []).includes('CNIC')) return 'CNIC not uploaded'
  if ((p.pending ?? []).includes('CNIC')) return 'CNIC waiting'
  return 'Required steps missing'
}

/** A re-upload sorts before everyone when the list is in sort-time order. */
export const REUPLOAD_SORT_AT = '1970-01-01T00:00:00.000Z'

/** The stored sort time: a re-upload first, Waiting oldest upload first,
 *  Followed up soonest due first; paused accounts have none (they sort last). */
export function pipeSortAt(p: PipeCard): string | null {
  // No mobile on file sorts last in the stage too (owner, 9 Nov 2026).
  if (p.paused || p.noMobile) return null
  if (p.reuploaded) return REUPLOAD_SORT_AT
  if (p.stage === 'waiting') return p.oldestUploadAt
  // PR-37: a paid tutor with a document to review — oldest upload first.
  if (p.stage === 'paid' && cardReadyForReview(p)) return p.oldestUploadAt
  if (p.section === 'done') return p.follow?.dueAt ?? null
  return null
}

// ------------------------------------------- compact card (15 Nov 2026) ---
//
// One meta line, one "what's missing" line where it helps, one last-outcome
// line. The stage itself is the chip the staff member picked, so the card does
// not repeat it.

const DAY_MS = 86_400_000

/** "Multan · joined 8 Nov · 94%". */
export function pipeMetaLine(a: { city: string | null; joinedAt: string | null; completion: number | null | undefined }, dayText: (iso: string) => string): string {
  const parts: string[] = []
  if (a.city?.trim()) parts.push(a.city.trim())
  if (a.joinedAt) parts.push(`joined ${dayText(a.joinedAt)}`)
  if (typeof a.completion === 'number') parts.push(`${a.completion}%`)
  return parts.join(' · ')
}

/** Whole days since an instant (0 = today). */
export function daysSince(iso: string | null | undefined, nowMs: number): number | null {
  const t = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(t)) return null
  return Math.max(0, Math.floor((nowMs - t) / DAY_MS))
}

/** "Approved 3 days ago" / "Approved today". */
export function approvedAgoLine(approvedAt: string | null | undefined, nowMs: number): string | null {
  const d = daysSince(approvedAt, nowMs)
  if (d === null) return null
  return d === 0 ? 'Approved today' : `Approved ${d} ${d === 1 ? 'day' : 'days'} ago`
}

/**
 * What the staff member needs beyond the stage chip, or null:
 *   missing   "Missing: CNIC" (and anything waiting / "80% needed for review")
 *   rejected  "Rejected: CNIC (blurry) · Informed: no"
 *   waiting   "Waiting: CNIC, Selfie"
 *   approved  "Approved 3 days ago"
 *   paid      anything still waiting
 */
export function pipeDetailLine(p: PipeCard, nowMs: number): string | null {
  const pending = p.pending ?? []
  const parts: string[] = []
  if (p.stage === 'missing') {
    if (p.missing.length) parts.push(`Missing: ${p.missing.join(', ')}`)
    if (pending.length) parts.push(`Waiting: ${pending.join(', ')}`)
    if (p.missing.length === 0 && pending.length > 0) parts.push('80% needed for review')
  } else if (p.stage === 'rejected') {
    parts.push(`Rejected: ${p.rejected.map((r) => (r.reason ? `${r.name} (${r.reason})` : r.name)).join(', ')}`)
    if (p.missing.length) parts.push(`Missing: ${p.missing.join(', ')}`)
    parts.push(`Informed: ${p.informed ? 'yes' : 'no'}`)
  } else if (p.stage === 'waiting') {
    if (pending.length) parts.push(`Waiting: ${pending.join(', ')}`)
  } else if (p.stage === 'approved') {
    // Approved today carries its own label (PR-07), so the line does not repeat it.
    const ago = approvedTodayLabel(p, nowMs) ? null : approvedAgoLine(p.approvedAt, nowMs)
    if (ago) parts.push(ago)
    // PR-37: an unpaid upload waits for the payment.
    if (pending.length) parts.push(`Uploaded: ${pending.join(', ')} (reviewed after payment)`)
  } else if (pending.length) {
    parts.push(`Waiting: ${pending.join(', ')}`)
  }
  return parts.length ? parts.join(' · ') : null
}

/**
 * The last outcome and what is next (owner, 15 Nov 2026):
 *   "11 Nov · WhatsApp by Alee · Follow-up 2 due"
 *   "15 Nov · No answer by Alee · try again 16 Nov"
 *   "Never contacted · Follow-up 1 due"
 * null outside a followed-up stage.
 */
export function lastOutcomeLine(p: PipeCard, dayText: (iso: string) => string, nowMs: number): string | null {
  const f = p.follow
  if (!f || p.notInterested) return null
  const att = p.lastAttempt ?? null
  const lc = p.lastContact
  const useAttempt = !!att && (!lc || Date.parse(att.at) >= Date.parse(lc.at))
  const last = useAttempt
    ? `${dayText(att!.at)} · ${ATTEMPT_LABEL[att!.outcome]}${att!.by ? ` by ${att!.by}` : ''}`
    : lc
      ? `${dayText(lc.at)} · ${KIND_LABEL[lc.kind as PipeKind] ?? lc.kind}${lc.by ? ` by ${lc.by}` : ''}`
      : 'Never contacted'
  let next: string
  if (p.section === 'done') next = `Follow-up ${f.nextNumber} due ${f.dueAt ? dayText(f.dueAt) : 'soon'}`
  else if (retryPending({ section: p.section, retryAt: f.retryAt ?? null }, nowMs)) next = `try again ${dayText(f.retryAt as string)}`
  else next = `Follow-up ${f.nextNumber} due`
  return `${last} · ${next}`
}

/** The chip on a re-upload. */
export const REUPLOADED_LABEL = 'Re-uploaded'
