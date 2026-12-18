import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'

import { voidEntry } from '@/lib/ledger'
import { gateLedger } from '@/lib/ledgerReport'
import { VoidBody } from '@/lib/ledgerSchema'
import { parseBody, uuid } from '@/lib/validate'

// POST /api/admin/ledger/entries/[id]/void {reason} — void an entry (PR-32).
// Nothing is deleted: the entry stays on record, struck through, and leaves
// every total. STRICTLY the single Owner; 2026 entries are locked. Audited
// ledger.void with the reason.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await gateLedger(await checkAdminRole(...SCREEN_ACCESS.partnersLedger), "void a Partners' ledger entry")
  if (g.refused) return g.refused
  const id = uuid.safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'That entry was not found.' }, { status: 404 })
  const parsed = await parseBody(request, VoidBody)
  if (!parsed.ok) return parsed.response
  const r = await voidEntry(g.actor, id.data, parsed.data.reason)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ success: true })
}
