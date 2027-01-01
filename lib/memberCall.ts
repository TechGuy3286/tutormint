// lib/memberCall.ts — PR-51 Part A (owner, 1 Jan 2027): ONE writer for the
// Call pop-up's outcome, for every member staff can follow up.
//
//   tutor  · Yes, talked  → a call follow-up by the PR-49 rules (never refused
//                           over stage, documents, plan or document period): in a
//                           followed-up stage it is that stage's follow-up (the
//                           next follow-up date follows), otherwise — paid, Not
//                           interested — a plain call. Counts in Team activity
//                           and the conversion credit like every real follow-up.
//          · No answer / Wrong number → an attempt (tutor_contact_logs), as before.
//   parent · Yes, talked  → a parent follow-up (member_follow_ups source
//                           'parents', channel call) — the Parents board's 3-day
//                           wait and 3-message count read it.
//          · No answer / Wrong number → an attempt (parent_call_attempts), never
//                           a follow-up.
//
// Optional remarks (≤ 300, no phone / CNIC / email — lib/callRemarksCore) are
// stored on the row only; the audit line says only THAT there are remarks.
// Service role; the route checks the access list for the member's role first.

import 'server-only'

import type { AdminActor } from '@/lib/adminAuth'
import { logAdminAction } from '@/lib/auditLog'
import { recordFollowUp } from '@/lib/followUps'
import { createAdminClient } from '@/lib/supabase/admin'
import { recordCallAttempt, recordPipelineFollowUp } from '@/lib/tutorPipelineRecord'
import type { PipelineRowUpdate } from '@/lib/tutorPipeline'
import { planCallSave, remarksProblem, storedRemarks, type CallOutcome } from '@/lib/callRemarksCore'
import type { FollowStage } from '@/lib/tutorPipelineCore'

const BUSY = 'This is not working right now. Please try again in a few minutes.'

export type MemberCallResult =
  | {
      ok: true
      role: 'tutor' | 'parent'
      /** The follow-up row ("Yes, talked") — what the 10-second Undo takes back. */
      id: string | null
      /** The follow-up number in a tutor's followed-up stage; null otherwise. */
      number: number | null
      moved: PipelineRowUpdate | null
      suggestNotInterested: boolean
    }
  | { ok: false; status: number; error: string }

/** The member's role, or null (not found). */
export async function memberRole(memberId: string): Promise<string | null> {
  const admin = createAdminClient()
  if (!admin) return null
  const { data } = await admin.from('profiles').select('role').eq('id', memberId).maybeSingle()
  return (data?.role as string | null) ?? null
}

export async function recordMemberCall(a: {
  memberId: string
  outcome: CallOutcome
  remarks: string | null | undefined
  actor: AdminActor
  /** A tutor card's stage (a call is never refused over it — PR-49). */
  expectStage?: FollowStage | null
  /** The member's role when the caller already read it. */
  role?: string | null
}): Promise<MemberCallResult> {
  const problem = remarksProblem(a.remarks)
  if (problem) return { ok: false, status: 400, error: problem }
  const remarks = storedRemarks(a.remarks)
  const role = a.role !== undefined ? a.role : await memberRole(a.memberId)
  const plan = planCallSave(role, a.outcome)
  if (plan.who === 'refuse') return { ok: false, status: plan.status, error: plan.error }

  if (plan.who === 'tutor') {
    if (plan.as === 'follow_up') {
      const r = await recordPipelineFollowUp({ memberId: a.memberId, kind: 'call', actor: a.actor, expectStage: a.expectStage ?? null, strict: false, remarks })
      if (!r.ok) return r
      return { ok: true, role: 'tutor', id: r.id, number: r.number, moved: r.moved, suggestNotInterested: false }
    }
    const r = await recordCallAttempt(a.memberId, a.outcome as 'no_answer' | 'wrong_number', a.actor, remarks)
    if (!r.ok) return r
    return { ok: true, role: 'tutor', id: null, number: null, moved: r.moved, suggestNotInterested: a.outcome === 'wrong_number' }
  }

  // A parent.
  if (plan.as === 'follow_up') {
    const r = await recordFollowUp({ memberId: a.memberId, channel: 'call', templateKey: null, source: 'parents', actor: a.actor, remarks })
    if (!r.ok) return r
    return { ok: true, role: 'parent', id: r.id, number: null, moved: null, suggestNotInterested: false }
  }
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: BUSY }
  const { data: row, error } = await admin
    .from('parent_call_attempts')
    .insert({ member_id: a.memberId, outcome: a.outcome, remarks, staff_id: a.actor.id })
    .select('id')
    .single()
  if (error || !row) return { ok: false, status: 500, error: 'That did not save. Please try again.' }
  await logAdminAction({
    actorId: a.actor.id,
    actorRole: a.actor.adminRole,
    actorEmail: a.actor.email ?? null,
    action: 'member.call_attempt',
    targetType: 'profile',
    targetId: a.memberId,
    detail: { outcome: a.outcome, attemptId: row.id as string, ...(remarks ? { remarks: true } : {}) },
  })
  return { ok: true, role: 'parent', id: null, number: null, moved: null, suggestNotInterested: false }
}
