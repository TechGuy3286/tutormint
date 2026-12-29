import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'
import { refuseUnlessOwner } from '@/lib/ownerGuard'
import { loadDocsDueDays, saveDocsDueDays } from '@/lib/docPeriod'
import { MAX_DOCS_DUE_DAYS, MIN_DOCS_DUE_DAYS } from '@/lib/docPeriodCore'
import { parseBody, z } from '@/lib/validate'

// /api/admin/settings/docs-due (PR-42) — "Documents due within ___ days"
// (default 15) on Settings → Tutor onboarding. STRICTLY the single Owner (the
// same gate as that page; the database refuses anyone else's write — migration
// 262). Audited settings.docs_due_days (from → to). A change applies to fees
// paid from then on: a due date is fixed when the fee is paid, and nobody can
// extend or reset one (the table's trigger refuses it).

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const Body = z.object({ days: z.number().int().min(MIN_DOCS_DUE_DAYS).max(MAX_DOCS_DUE_DAYS) })

async function gateOwner(what: string) {
  const gate = await checkAdminRole(...SCREEN_ACCESS.onboardingSettings)
  if (!gate.ok) return { refused: NextResponse.json({ error: gate.error }, { status: gate.status }) }
  const refused = await refuseUnlessOwner(gate.actor, what)
  if (refused) return { refused }
  return { actor: gate.actor }
}

export async function GET() {
  const g = await gateOwner('open Settings → Tutor onboarding')
  if ('refused' in g && g.refused) return g.refused
  return NextResponse.json({ days: await loadDocsDueDays() }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: Request) {
  const g = await gateOwner('change "Documents due within" days')
  if ('refused' in g && g.refused) return g.refused
  const parsed = await parseBody(request, Body)
  if (!parsed.ok) return parsed.response
  const r = await saveDocsDueDays(g.actor!, parsed.data.days)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ success: true, from: r.from, to: r.to })
}
