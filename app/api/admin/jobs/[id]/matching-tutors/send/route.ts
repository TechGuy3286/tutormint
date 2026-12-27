import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'
import { refuseEraseRequestedContact } from '@/lib/eraseRequestedGuard'
import { sendMatchingTutor } from '@/lib/matchingTutors'
import { uuid } from '@/lib/validate'

// POST /api/admin/jobs/[id]/matching-tutors/send  { tutorId } → { waHref, sent }
// (PR-37, owner 27 Dec 2026)
//
// "WhatsApp tutor" in the Matching tutors box: re-checks that the tutor still
// matches this open tuition, records the WhatsApp follow-up (Team activity by
// the usual rule; the member timeline "Sent a matching tuition on WhatsApp
// (TM-…)"), the shared "Sent ✓ by …" row and the audit line, and returns the
// WhatsApp address with the ready message. Same roles as the box; 403 else.

export const dynamic = 'force-dynamic'

const PRIVATE = { 'Cache-Control': 'private, no-store' }
const BAD = 'Something in that request was missing. Reload the page and try again.'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await checkAdminRole(...SCREEN_ACCESS.matchingTutors)
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status, headers: PRIVATE })
  const { id } = await params
  if (!/^[0-9a-zA-Z-]{1,64}$/.test(id)) return NextResponse.json({ error: BAD }, { status: 400, headers: PRIVATE })
  const body = (await request.json().catch(() => null)) as { tutorId?: unknown } | null
  const tutor = uuid.safeParse(body?.tutorId)
  if (!tutor.success) return NextResponse.json({ error: BAD }, { status: 400, headers: PRIVATE })
  const erase = await refuseEraseRequestedContact(gate.actor, tutor.data)
  if (erase) return erase
  const r = await sendMatchingTutor(id, tutor.data, gate.actor)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers: PRIVATE })
  return NextResponse.json({ waHref: r.waHref, sent: r.sent }, { headers: PRIVATE })
}
