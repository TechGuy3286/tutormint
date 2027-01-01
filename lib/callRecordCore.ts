// lib/callRecordCore.ts — PR-49 (owner, 1 Jan 2027): how a People → Tutors
// contact (Call outcome, WhatsApp, voice note, follow-up email) is recorded.
//
// The bug PR-49 fixes: the server worked the tutor's stage out again with the
// Owner's GLOBAL onboarding split, while the People card (lib/tutorPipeline)
// uses the tutor's OWN split (splitForTutor — tutors who signed up from 1 Jan
// 2027 give the CNIC after the fee). For those sign-ups the card said
// "Approved, fee pending" and the server "Documents missing", so every save was
// refused with "This tutor moved to “Documents missing”…" and nothing saved.
//
// Rules:
//   • the stage is ALWAYS read with the tutor's own split (followStageOf) —
//     the same inputs as the card;
//   • a CALL is never refused over the member's documents, stage, plan or the
//     document period: in a followed-up stage it is that stage's follow-up (at
//     the stage as it is now, even when the screen showed another one);
//     otherwise (paid, Not interested…) it is saved as a plain call.
//   • WhatsApp / voice / email keep their stage checks (the message was written
//     for a stage), now read with the right split.
//
// Pure; used by lib/tutorPipelineRecord.ts and scripts/test-pr49.ts.

import { splitForTutor, type OnboardingSplit } from './onboardingSettingsCore'
import {
  isFollowStage,
  kindAllowed,
  pipelineStage,
  STAGE_LABEL,
  type FollowStage,
  type FollowState,
  type PipeDocs,
  type PipeKind,
  type PipeStage,
} from './tutorPipelineCore'

/** The tutor's stage exactly as the People card works it out. */
export function followStageOf(a: {
  docs: PipeDocs
  feePaid: boolean
  completion: number
  /** The Owner's stored split (loadOnboardingSplit). */
  split: OnboardingSplit
  /** profiles.created_at — decides the 1 Jan 2027 group. */
  signedUpAt: string | null
  cnicNumber: boolean
}): PipeStage {
  return pipelineStage({
    ...a.docs,
    feePaid: a.feePaid,
    completion: a.completion,
    split: splitForTutor(a.split, a.signedUpAt),
    cnicNumber: a.cnicNumber,
  })
}

export type RecordPlan =
  /** The stage's follow-up (member_follow_ups with the stage's template key). */
  | { kind: 'stage'; stage: FollowStage }
  /** A call outside a followed-up stage: saved as a plain call. */
  | { kind: 'plain' }
  | { kind: 'refuse'; status: number; error: string }

export const NOT_INTERESTED_FIRST = 'This tutor is marked Not interested. Undo that first.'

export function planPipelineRecord(a: {
  kind: PipeKind
  stage: PipeStage
  notInterested: boolean
  /** The stage the screen showed (null = not checked). */
  expectStage: FollowStage | null | undefined
  /** The People card: only the due kind (a call always is). */
  strict: boolean
  nextKind: FollowState['nextKind'] | null
  nextNumber: number | null
}): RecordPlan {
  if (a.kind === 'call') {
    // A call happened: it is saved whatever the stage or documents say.
    if (!a.notInterested && isFollowStage(a.stage)) return { kind: 'stage', stage: a.stage }
    return { kind: 'plain' }
  }
  if (a.notInterested) return { kind: 'refuse', status: 409, error: NOT_INTERESTED_FIRST }
  if (!isFollowStage(a.stage)) {
    return { kind: 'refuse', status: 409, error: `This tutor is now in “${STAGE_LABEL[a.stage]}”, which has no follow-up. Refresh the page.` }
  }
  if (a.expectStage && a.expectStage !== a.stage) {
    return { kind: 'refuse', status: 409, error: `This tutor moved to “${STAGE_LABEL[a.stage]}”. Refresh the page for the right message.` }
  }
  if (a.strict && a.nextKind && !kindAllowed(a.nextKind, a.kind)) {
    const want = a.nextKind === 'whatsapp' ? 'a WhatsApp message' : a.nextKind === 'voice' ? 'a voice note' : 'a WhatsApp message or a call'
    return { kind: 'refuse', status: 409, error: `Follow-up ${a.nextNumber ?? ''} is ${want}.`.replace('  ', ' ') }
  }
  return { kind: 'stage', stage: a.stage }
}
