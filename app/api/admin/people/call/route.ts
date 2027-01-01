import { NextResponse } from 'next/server'

import { checkAdminRole, roleMayWrite, SCREEN_ACCESS } from '@/lib/adminAuth'
import { refuseEraseRequestedContact } from '@/lib/eraseRequestedGuard'
import { refuseErasedMember } from '@/lib/erasedGuard'
import { refuseSupervisorMember } from '@/lib/supervisorScope'
import { undoTutorFollowUp } from '@/lib/followUps'
import { createAdminClient } from '@/lib/supabase/admin'
import { refreshPipelineRow } from '@/lib/tutorPipeline'
import { movedJson } from '@/lib/pipelineRowUpdateCore'
import { memberRole, recordMemberCall } from '@/lib/memberCall'
import { CALL_OUTCOMES, REMARKS_MAX } from '@/lib/callRemarksCore'
import { FOLLOW_STAGES } from '@/lib/tutorPipelineCore'
import { parseBody, uuid, z } from '@/lib/validate'

// POST /api/admin/people/call — PR-51 Part A (owner, 1 Jan 2027). The Call
// pop-up's answer, for EVERY member staff can follow up (People cards, the
// member page, Overview cards):
//
//   { action: 'record', memberId, outcome: 'yes' | 'no_answer' | 'wrong_number', remarks?, stage? }
//       tutor  → lib/memberCall (the PR-49 call rules: never refused over the
//                stage, documents, plan or document period);
//       parent → a parent follow-up ("Yes") or a parent call attempt.
//       Remarks: optional, ≤ 300, never a phone / CNIC / email (refused with
//       the one plain message); stored on the row, never in Audit.
//   { action: 'undo', id }
//       the same 10-second Undo as before — only the sender, only just after.
//
// Who: a tutor's call → the follow-up list's access (SCREEN_ACCESS
// .unpaidSignups); a parent's → SCREEN_ACCESS.signups. Read-only roles are
// refused by checkAdminRole. A Manager only their own cities; an erase-requested
// member only by the Owner; an erased member never.

export const dynamic = 'force-dynamic'

const Body = z.union([
  z.object({
    action: z.literal('record'),
    memberId: uuid,
    outcome: z.enum(CALL_OUTCOMES),
    // The words are checked by lib/callRemarksCore (plain message); this only
    // stops an absurd body.
    remarks: z.string().max(REMARKS_MAX * 4).nullish(),
    stage: z.enum(FOLLOW_STAGES).nullish(),
  }),
  z.object({ action: z.literal('undo'), id: uuid }),
])

const accessFor = (role: string | null) => (role === 'tutor' ? SCREEN_ACCESS.unpaidSignups : SCREEN_ACCESS.signups)

export async function POST(request: Request) {
  const gate = await checkAdminRole(...new Set([...SCREEN_ACCESS.unpaidSignups, ...SCREEN_ACCESS.signups]))
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status })
  const parsed = await parseBody(request, Body)
  if (!parsed.ok) return parsed.response
  const b = parsed.data

  if (b.action === 'undo') {
    const admin = createAdminClient()
    const { data: row } = admin ? await admin.from('member_follow_ups').select('member_id').eq('id', b.id).maybeSingle() : { data: null }
    if (!row) return NextResponse.json({ error: 'That follow-up was not found.' }, { status: 404 })
    const role = await memberRole(row.member_id as string)
    if (!roleMayWrite(gate.actor.adminRole, accessFor(role))) return NextResponse.json({ error: 'You do not have access to that list.' }, { status: 403 })
    const res = await undoTutorFollowUp(b.id, gate.actor)
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status })
    const moved = role === 'tutor' ? await refreshPipelineRow(row.member_id as string) : null
    return NextResponse.json({ success: true, ...movedJson(moved) })
  }

  const role = await memberRole(b.memberId)
  if (role !== 'tutor' && role !== 'parent' && role !== 'academy') return NextResponse.json({ error: 'That member was not found.' }, { status: 404 })
  if (!roleMayWrite(gate.actor.adminRole, accessFor(role))) return NextResponse.json({ error: 'You do not have access to that list.' }, { status: 403 })
  const erased = await refuseErasedMember(b.memberId)
  if (erased) return erased
  const scope = await refuseSupervisorMember(gate.actor, b.memberId)
  if (scope) return scope
  const erase = await refuseEraseRequestedContact(gate.actor, b.memberId)
  if (erase) return erase

  const res = await recordMemberCall({ memberId: b.memberId, outcome: b.outcome, remarks: b.remarks ?? null, actor: gate.actor, expectStage: b.stage ?? null, role })
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status })
  return NextResponse.json({
    success: true,
    role: res.role,
    id: res.id,
    number: res.number,
    suggestNotInterested: res.suggestNotInterested,
    ...movedJson(res.moved),
  })
}
