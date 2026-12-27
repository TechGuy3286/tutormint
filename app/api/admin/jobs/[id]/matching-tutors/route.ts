import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'
import { loadMatchingTutors } from '@/lib/matchingTutors'

// GET /api/admin/jobs/[id]/matching-tutors (PR-37, owner 27 Dec 2026)
//
// The "Matching tutors" box of an open tuition's admin page, loaded on its own
// so the page never waits for it. Owner, Project Manager, Backend Support,
// Manager and Tuitions staff (SCREEN_ACCESS.matchingTutors); everyone else 403,
// a signed-out visitor 401. Masked numbers only, no amounts.

export const dynamic = 'force-dynamic'

const PRIVATE = { 'Cache-Control': 'private, no-store' }

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await checkAdminRole(...SCREEN_ACCESS.matchingTutors)
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status, headers: PRIVATE })
  const { id } = await params
  if (!/^[0-9a-zA-Z-]{1,64}$/.test(id)) return NextResponse.json({ error: 'That tuition was not found.' }, { status: 404, headers: PRIVATE })
  try {
    const box = await loadMatchingTutors(id)
    if (!box) return NextResponse.json({ error: 'That tuition was not found.' }, { status: 404, headers: PRIVATE })
    return NextResponse.json(box, { headers: PRIVATE })
  } catch {
    return NextResponse.json({ error: 'The matching tutors could not be loaded. Please try again.' }, { status: 500, headers: PRIVATE })
  }
}
