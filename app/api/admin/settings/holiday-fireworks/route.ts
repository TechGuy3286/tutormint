import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'
import { refuseUnlessOwner } from '@/lib/ownerGuard'
import { loadFireworksOn, saveFireworks } from '@/lib/holidayFireworksSetting'
import { parseBody, z } from '@/lib/validate'

// /api/admin/settings/holiday-fireworks (PR-50) — the Owner's "Holiday
// fireworks" On / Off. STRICTLY the single Owner (the same gate as Settings →
// Tuition postings, where the switch sits): everyone else gets 403 and the
// Owner is told of the attempt. Audited settings.holiday_fireworks (from → to).

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const Body = z.object({ on: z.boolean() })

async function gateOwner(what: string) {
  const gate = await checkAdminRole(...SCREEN_ACCESS.tuitionSettings)
  if (!gate.ok) return { refused: NextResponse.json({ error: gate.error }, { status: gate.status }) }
  const refused = await refuseUnlessOwner(gate.actor, what)
  if (refused) return { refused }
  return { actor: gate.actor }
}

export async function GET() {
  const g = await gateOwner('open Settings → Seasonal')
  if ('refused' in g && g.refused) return g.refused
  return NextResponse.json({ on: await loadFireworksOn() }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: Request) {
  const g = await gateOwner('switch the holiday fireworks')
  if ('refused' in g && g.refused) return g.refused
  const parsed = await parseBody(request, Body)
  if (!parsed.ok) return parsed.response
  const r = await saveFireworks(g.actor!, parsed.data.on)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ success: true, from: r.from, to: r.to })
}
