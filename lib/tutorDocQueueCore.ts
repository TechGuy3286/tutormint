// lib/tutorDocQueueCore.ts
//
// ONE rule for "what is waiting" on a tutor's identity documents (owner,
// 9 Oct 2026). The review card (components/admin/TutorDocumentReview via
// lib/tutorDocuments loadDocumentStatuses) and the approval queue
// (lib/approvalQueue — Overview "Documents to approve", People "Approval
// needed", the sidebar badges) both read tutorCardStatuses(), so the queue can
// never say "Waiting: CNIC" while the card says Approved.
//
// The bug this closes: the queue read the RAW profiles.verification_state,
// while the card reads the derived CNIC status (lib/cnicStatus — approved when
// the approval marker cnic_verified_at is set AND the documents are on file).
// A tutor who re-uploaded a CNIC side after approval had verification_state
// set back to 'submitted' with cnic_verified_at kept, so the card showed
// Approved and the queue kept listing her (Esha Asghar).
//
// An item is WAITING when the card shows it Pending AND offers a decision (a
// file is on file to review) — so approving or rejecting every waiting item
// always empties the member from the queue.
//
// PURE — unit-tested by scripts/test-approvalqueue.ts.

import { deriveCnicStatus } from '@/lib/cnicStatus'
import { NAME_CHANGED_LABEL } from '@/lib/memberLocksCore'
import { fileWithoutDecision } from '@/lib/docUploadStatusCore'

export type CardDocStatus = 'none' | 'pending' | 'approved' | 'rejected'
export type CardDocState = {
  status: CardDocStatus
  reason: string | null
  hasUpload: boolean
  /** A NEW upload of an already-approved document is waiting (owner, 9 Oct
   *  2026): an unlocked CNIC/selfie re-upload, a missing CNIC side, or a
   *  profile photo changed after approval. The card shows it Pending and the
   *  queue lists it, while the approval itself — the Verified badge and
   *  indexability — stays exactly as it was. */
  rereview?: boolean
}
export type CardStatuses = { cnic: CardDocState; profilePic: CardDocState; selfie: CardDocState }

export type TutorDocFacts = {
  verification_state?: string | null
  verification_rejection_reason?: string | null
  cnic_verified_at?: string | null
  cnic_number?: string | null
  cnic_image_path?: string | null
  avatar_url?: string | null
  profile_pic_status?: string | null
  profile_pic_reason?: string | null
  selfie_status?: string | null
  selfie_reason?: string | null
  /** An active selfie document is on file. */
  hasSelfieFile: boolean
  /** An active CNIC image (front or back) is on file (owner, 10 Nov 2026). */
  hasCnicFile?: boolean
  /** tutor_profiles.video_status. */
  video_status?: string | null
  /** A CNIC upload waiting as user_documents.status='review'. */
  hasCnicReview?: boolean
  /** A selfie upload waiting as user_documents.status='review'. */
  hasSelfieReview?: boolean
  /** profiles.profile_pic_rereview_at — the photo changed after approval. */
  profile_pic_rereview_at?: string | null
  /** profiles.name_rereview_at — a tutor with an approved CNIC changed their
   *  name (owner, 4 Nov 2026): the Owner checks it against the CNIC. */
  name_rereview_at?: string | null
}

function norm(v: unknown): CardDocStatus {
  return v === 'pending' || v === 'approved' || v === 'rejected' ? v : 'none'
}
const filled = (v: unknown) => typeof v === 'string' && v.trim().length > 0

/** The three statuses exactly as the review card shows them. */
export function tutorCardStatuses(f: TutorDocFacts): CardStatuses {
  const single = deriveCnicStatus({
    verification_state: f.verification_state ?? null,
    cnic_verified_at: f.cnic_verified_at ?? null,
    cnic_number: f.cnic_number ?? null,
    cnic_image_path: f.cnic_image_path ?? null,
  })
  // A file on record with no decision is WAITING, never "Not uploaded" (owner,
  // 10 Nov 2026): some upload paths saved the file without setting a status.
  const cnicFile = !!f.hasCnicFile || filled(f.cnic_image_path)
  const cnic: CardDocStatus =
    single === 'submitted' ? 'pending' : single === 'none' && fileWithoutDecision(f.verification_state, cnicFile) ? 'pending' : single
  const picRaw = norm(f.profile_pic_status)
  // PR-23: never 'Approved' for a file that does not exist — no file → Not uploaded.
  const pic: CardDocStatus =
    picRaw === 'none' && fileWithoutDecision(f.profile_pic_status, filled(f.avatar_url)) ? 'pending' : picRaw === 'approved' && !filled(f.avatar_url) ? 'none' : picRaw
  const selfieRaw = norm(f.selfie_status)
  const selfie: CardDocStatus =
    selfieRaw === 'none' && fileWithoutDecision(f.selfie_status, f.hasSelfieFile) ? 'pending' : selfieRaw === 'approved' && !f.hasSelfieFile ? 'none' : selfieRaw
  const cnicRe = cnic === 'approved' && !!f.hasCnicReview
  const picRe = pic === 'approved' && filled(f.profile_pic_rereview_at) && filled(f.avatar_url)
  const selfieRe = selfie === 'approved' && !!f.hasSelfieReview
  return {
    // The CNIC's upload state is carried by verification_state; anything past
    // 'none' means it has been submitted.
    cnic: cnicRe
      ? { status: 'pending', reason: null, hasUpload: true, rereview: true }
      : { status: cnic, reason: f.verification_rejection_reason ?? null, hasUpload: cnic !== 'none' || cnicFile },
    profilePic: picRe
      ? { status: 'pending', reason: null, hasUpload: true, rereview: true }
      : { status: pic, reason: f.profile_pic_reason ?? null, hasUpload: filled(f.avatar_url) },
    selfie: selfieRe
      ? { status: 'pending', reason: null, hasUpload: true, rereview: true }
      : { status: selfie, reason: f.selfie_reason ?? null, hasUpload: f.hasSelfieFile },
  }
}

/** The items waiting for a staff decision, by label, in display order. */
export function tutorWaiting(f: TutorDocFacts): string[] {
  const s = tutorCardStatuses(f)
  const out: string[] = []
  if (s.cnic.status === 'pending' && s.cnic.hasUpload) out.push('CNIC')
  if (s.profilePic.status === 'pending' && s.profilePic.hasUpload) out.push('Photo')
  if (s.selfie.status === 'pending' && s.selfie.hasUpload) out.push('Selfie')
  if ((f.video_status ?? '') === 'uploaded') out.push('Video')
  if (filled(f.name_rereview_at)) out.push(NAME_CHANGED_LABEL)
  return out
}

/** The small note on a CNIC with only one side on file. Never blocks approval. */
export function cnicSideNote(hasFront: boolean, hasBack: boolean): string | null {
  if (hasFront && !hasBack) return 'Back side missing'
  if (hasBack && !hasFront) return 'Front side missing'
  return null
}
