import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'

import { updateEntry } from '@/lib/ledger'
import { gateLedger } from '@/lib/ledgerReport'
import { EntryBody } from '@/lib/ledgerSchema'
import { parseBody, uuid } from '@/lib/validate'

// PATCH /api/admin/ledger/entries/[id] — edit an entry (PR-32). STRICTLY the
// single Owner. A 2026 (locked) or voided entry is refused here and in the
// database. Audited ledger.edit with old → new.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await gateLedger(await checkAdminRole(...SCREEN_ACCESS.partnersLedger), "edit a Partners' ledger entry")
  if (g.refused) return g.refused
  const id = uuid.safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'That entry was not found.' }, { status: 404 })
  const parsed = await parseBody(request, EntryBody)
  if (!parsed.ok) return parsed.response
  const r = await updateEntry(g.actor, id.data, parsed.data)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ success: true })
}
