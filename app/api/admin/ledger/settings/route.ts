import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'

import { saveSettings } from '@/lib/ledger'
import { gateLedger } from '@/lib/ledgerReport'
import { SettingsBody } from '@/lib/ledgerSchema'
import { parseBody } from '@/lib/validate'

// POST /api/admin/ledger/settings — the profit-split setting (PR-32 Part D):
// "Split profit after expenses" (off), Alee % / Mohsin % (50 / 50, total 100),
// "Deduct amounts owed from the partner's profit share" (off). STRICTLY the
// single Owner. Audited ledger.settings (old → new).

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const g = await gateLedger(await checkAdminRole(...SCREEN_ACCESS.partnersLedger), "change the Partners' ledger profit split")
  if (g.refused) return g.refused
  const parsed = await parseBody(request, SettingsBody)
  if (!parsed.ok) return parsed.response
  const r = await saveSettings(g.actor, parsed.data)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ success: true })
}
