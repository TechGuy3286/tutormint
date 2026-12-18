import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'

import { createEntry } from '@/lib/ledger'
import { gateLedger } from '@/lib/ledgerReport'
import { EntryBody } from '@/lib/ledgerSchema'
import { parseBody } from '@/lib/validate'

// POST /api/admin/ledger/entries — add a Partners' ledger entry (PR-32).
// STRICTLY the single Owner (gateLedger). Dates before 1 Jan 2027 are refused
// here, in lib/ledgerCore and in the database. Audited ledger.add.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const g = await gateLedger(await checkAdminRole(...SCREEN_ACCESS.partnersLedger), "add a Partners' ledger entry")
  if (g.refused) return g.refused
  const parsed = await parseBody(request, EntryBody)
  if (!parsed.ok) return parsed.response
  const r = await createEntry(g.actor, parsed.data)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ success: true, id: r.id })
}
