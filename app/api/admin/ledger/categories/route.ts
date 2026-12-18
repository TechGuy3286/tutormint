import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'

import { addCategory } from '@/lib/ledger'
import { gateLedger } from '@/lib/ledgerReport'
import { CategoryBody } from '@/lib/ledgerSchema'
import { parseBody } from '@/lib/validate'

// POST /api/admin/ledger/categories {name} — the Owner adds an expense
// category (PR-32). STRICTLY the single Owner. Audited ledger.category_add.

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
