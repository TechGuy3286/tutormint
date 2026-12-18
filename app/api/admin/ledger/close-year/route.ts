import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'

import { closeYear } from '@/lib/ledger'
import { gateLedger } from '@/lib/ledgerReport'
import { CloseYearBody } from '@/lib/ledgerSchema'
import { pkDayKey } from '@/lib/datetime'
import { parseBody } from '@/lib/validate'

// POST /api/admin/ledger/close-year {year} — "Close 2026" on the Partners'
// ledger (PR-33). STRICTLY the single Owner (gateLedger). Only the next year in
// order, once it has begun; it locks the whole year here, in lib/ledgerCore and
// in the database (migration 256). There is no reopen. Audited ledger.close_year.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const g = await gateLedger(await checkAdminRole(...SCREEN_ACCESS.partnersLedger), "close a year of the Partners' ledger")
  if (g.refused) return g.refused
  const parsed = await parseBody(request, CloseYearBody)
  if (!parsed.ok) return parsed.response
  const r = await closeYear(g.actor, parsed.data.year, pkDayKey(new Date()))
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ success: true })
}
