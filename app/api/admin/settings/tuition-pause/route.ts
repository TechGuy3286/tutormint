import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'
import { refuseUnlessOwner } from '@/lib/ownerGuard'
import { loadPauseAfterDays, previewPauseAfter, savePauseAfterDays } from '@/lib/tuitionPauseSetting'
import { PAUSE_AFTER_MAX_DAYS, PAUSE_AFTER_MIN_DAYS } from '@/lib/tuitionStatus'
import { parseBody, z } from '@/lib/validate'

// /api/admin/settings/tuition-pause (PR-31 Part A) — "Pause open tuitions
// after N days". STRICTLY the single Owner: every other role, the Project
// Managers included, gets 403 (and the Owner is told of the attempt).
//   GET ?days=N   the current number and the preview at N (nothing changes)
//   POST {days}   save; audited settings.tuition_pause_days (old → new)

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const Body = z.object({ days: z.number().int().min(PAUSE_AFTER_MIN_DAYS).max(PAUSE_AFTER_MAX_DAYS) })

async function gateOwner(what: string) {
  const gate = await checkAdminRole(...SCREEN_ACCESS.tuitionSettings)
  if (!gate.ok) return { refused: NextResponse.json({ error: gate.error }, { status: gate.status }) }
  const refused = await refuseUnlessOwner(gate.actor, what)
  if (refused) return { refused }
  return { actor: gate.actor }
}

export async function GET(request: Request) {
  const g = await gateOwner('open Settings → Tuition postings')
  if ('refused' in g && g.refused) return g.refused
  const raw = new URL(request.url).searchParams.get('days')
  const current = await loadPauseAfterDays()
  if (raw == null) return NextResponse.json({ days: current }, { headers: { 'Cache-Control': 'no-store' } })
  const n = /^\d+$/.test(raw) ? Number(raw) : NaN
  if (!Number.isInteger(n) || n < PAUSE_AFTER_MIN_DAYS || n > PAUSE_AFTER_MAX_DAYS) {
    return NextResponse.json({ error: `Enter a whole number from ${PAUSE_AFTER_MIN_DAYS} to ${PAUSE_AFTER_MAX_DAYS}.` }, { status: 400 })
  }
  return NextResponse.json({ days: current, preview: await previewPauseAfter(n) }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: Request) {
  const g = await gateOwner('change how long tuitions stay open')
  if ('refused' in g && g.refused) return g.refused
  const parsed = await parseBody(request, Body)
  if (!parsed.ok) return parsed.response
  const r = await savePauseAfterDays(g.actor!, parsed.data.days)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ success: true, from: r.from, to: r.to, preview: r.preview })
}
