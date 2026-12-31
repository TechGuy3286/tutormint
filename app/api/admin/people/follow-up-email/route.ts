import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'
import { roleSatisfies } from '@/lib/adminAccessCore'
import { refuseEraseRequestedContact } from '@/lib/eraseRequestedGuard'
import { sendFollowUpEmail } from '@/lib/followUpEmail'
import { movedJson } from '@/lib/pipelineRowUpdateCore'
import { createAdminClient } from '@/lib/supabase/admin'
import { refuseSupervisorMember } from '@/lib/supervisorScope'
import { parseBody, uuid, z } from '@/lib/validate'

// POST /api/admin/people/follow-up-email (PR-48 Part B) — the "Email" button on a
// People card for a tutor or parent with no WhatsApp number or verified mobile.
//
//   { memberId }  the server sends "Finish your TutorMint sign-up" through
//       Resend (lib/followUpEmail) and records it as a follow-up by the same
//       rules as a WhatsApp one. At most one every 3 days per member; at the
//       daily email limit nothing is sent ("Email limit reached for today. Try
//       tomorrow.", 429). The address never leaves the server.
//
// Who: tutors — the follow-up list's access (SCREEN_ACCESS.unpaidSignups);
// parents — the parent follow-ups' access (SCREEN_ACCESS.signups). View-only
// roles are refused by checkAdminRole; a Manager only for their own members;
// staff (not the Owner) never contact an erase-requested member.

export const dynamic = 'force-dynamic'

const Body = z.object({ memberId: uuid })

export async function POST(request: Request) {
  const gate = await checkAdminRole(...SCREEN_ACCESS.unpaidSignups, ...SCREEN_ACCESS.signups)
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status })
  const parsed = await parseBody(request, Body)
  if (!parsed.ok) return parsed.response
  const { memberId } = parsed.data

  const admin = createAdminClient()
  if (!admin) return NextResponse.json({ error: 'This is not working right now. Please try again in a few minutes.' }, { status: 503 })
  const { data: prof } = await admin.from('profiles').select('role').eq('id', memberId).maybeSingle()
  const allowed = prof?.role === 'parent' ? SCREEN_ACCESS.signups : SCREEN_ACCESS.unpaidSignups
  if (!roleSatisfies(gate.actor.adminRole, allowed)) return NextResponse.json({ error: 'You do not have access to this.' }, { status: 403 })

  const scope = await refuseSupervisorMember(gate.actor, memberId)
  if (scope) return scope
  const erase = await refuseEraseRequestedContact(gate.actor, memberId)
  if (erase) return erase

  const res = await sendFollowUpEmail(memberId, gate.actor)
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status })
  return NextResponse.json({ success: true, id: res.id, at: res.at, ...movedJson(res.moved) })
}
