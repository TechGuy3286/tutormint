import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'
import { refuseUnlessOwner } from '@/lib/ownerGuard'
import { extendTuitionPause } from '@/lib/tuitionPauseSetting'
import { parseBody, z } from '@/lib/validate'

// POST /api/admin/jobs/extend-pause (PR-31 Part A) — the Owner's "Extend by 7
// days" on ONE open tuition. Owner only: every other role (Project Managers
// included) gets 403 and the Owner is told of the attempt. Audited
// (job.pause_extend: which tuition, new pause date).

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const Body = z.object({ jobId: z.guid() })

export async function POST(request: Request) {
  // Signed in, staff, two-factor passed; then the Owner and nobody else.
  const gate = await checkAdminRole(...SCREEN_ACCESS.tuitionSettings)
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status })
  const actor = gate.actor
  const refused = await refuseUnlessOwner(actor, 'extend a tuition’s pause date')
  if (refused) return refused
  const parsed = await parseBody(request, Body)
  if (!parsed.ok) return parsed.response
  const r = await extendTuitionPause(actor, parsed.data.jobId)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ success: true, pauseAt: r.pauseAt, extendDays: r.extendDays })
}
