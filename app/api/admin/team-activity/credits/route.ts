import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'
import { refuseUnlessOwnerTargets } from '@/lib/ownerGuard'
import { reassignCredit, saveRealisticTarget } from '@/lib/conversionCredit'
import { parseReassignReason } from '@/lib/conversionCreditCore'
import { parseTargetValue } from '@/lib/staffTargetsCore'
import { parseBody, z, uuid } from '@/lib/validate'

// Staff conversion credit (PR-28 Part C). Owner only — every other role gets
// 403 and the Owner is alerted. Every change is written to Audit.
//   POST { action: 'reassign', paymentId, staffId | null, reason }
//        moves one paid tutor's credit to another staff member (null = Organic).
//   POST { action: 'realistic', staffId, month, target }
//        the Owner's private "realistic" target (never shown to staff).

export const dynamic = 'force-dynamic'

const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('reassign'), paymentId: uuid, staffId: z.union([uuid, z.null()]), reason: z.string().max(600) }),
  z.object({
    action: z.literal('realistic'),
    staffId: uuid,
    month: z.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/),
    target: z.union([z.number(), z.string(), z.null()]),
  }),
])

export async function POST(request: Request) {
  const gate = await checkAdminRole(...SCREEN_ACCESS.tuitionPosting)
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status })
  const parsed = await parseBody(request, Body)
  if (!parsed.ok) return parsed.response
  const body = parsed.data
  const notOwner = await refuseUnlessOwnerTargets(gate.actor, body.action === 'reassign' ? 'reassign a staff conversion credit' : 'set a realistic staff target')
  if (notOwner) return notOwner

  if (body.action === 'reassign') {
    const reason = parseReassignReason(body.reason)
    if (!reason) return NextResponse.json({ error: 'Write a short reason (at least 3 characters).' }, { status: 400 })
    const r = await reassignCredit(gate.actor, body.paymentId, body.staffId, reason)
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
    return NextResponse.json({ success: true })
  }

  const v = parseTargetValue(body.target)
  if (!v.ok) return NextResponse.json({ error: 'A target must be a whole number from 0 to 10000.' }, { status: 400 })
  const r = await saveRealisticTarget(gate.actor, body.staffId, body.month, v.value)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ success: true })
}
