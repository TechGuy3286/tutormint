import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'

import { addCategory, setCategoryInfra } from '@/lib/ledger'
import { gateLedger } from '@/lib/ledgerReport'
import { CategoryBody, CategoryInfraBody } from '@/lib/ledgerSchema'
import { parseBody } from '@/lib/validate'

// POST  /api/admin/ledger/categories {name} — the Owner adds an expense
//       category (PR-32). Audited ledger.category_add.
// PATCH /api/admin/ledger/categories {name, infrastructure} — the Owner ticks
//       or unticks "Counts as infrastructure" (PR-34). Audited
//       ledger.category_infrastructure.
// STRICTLY the single Owner.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const g = await gateLedger(await checkAdminRole(...SCREEN_ACCESS.partnersLedger), "add a Partners' ledger category")
  if (g.refused) return g.refused
  const parsed = await parseBody(request, CategoryBody)
  if (!parsed.ok) return parsed.response
  const r = await addCategory(g.actor, parsed.data.name)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ success: true })
}

export async function PATCH(request: Request) {
  const g = await gateLedger(await checkAdminRole(...SCREEN_ACCESS.partnersLedger), "change a Partners' ledger infrastructure category")
  if (g.refused) return g.refused
  const parsed = await parseBody(request, CategoryInfraBody)
  if (!parsed.ok) return parsed.response
  const r = await setCategoryInfra(g.actor, parsed.data.name, parsed.data.infrastructure)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ success: true })
}
