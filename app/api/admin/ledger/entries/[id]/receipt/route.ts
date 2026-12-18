import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'

import { attachReceipt, readReceipt } from '@/lib/ledger'
import { gateLedger } from '@/lib/ledgerReport'
import { uuid } from '@/lib/validate'

// /api/admin/ledger/entries/[id]/receipt (PR-32) — STRICTLY the single Owner.
//   GET   the receipt (private bucket 'ledger-receipts', no-store, never cached)
//   POST  multipart 'file': attach / replace (image or PDF, ≤ 4 MB). The old
//         file is kept. Audited ledger.receipt — never the file's contents.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await gateLedger(await checkAdminRole(...SCREEN_ACCESS.partnersLedger), "open a Partners' ledger receipt")
  if (g.refused) return g.refused
  const id = uuid.safeParse((await params).id)
  const file = id.success ? await readReceipt(id.data) : null
  if (!file) return NextResponse.json({ error: 'No receipt on this entry.' }, { status: 404 })
  return new NextResponse(file.body, {
    headers: {
      'Content-Type': file.type,
      'Cache-Control': 'private, no-store',
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex',
    },
  })
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await gateLedger(await checkAdminRole(...SCREEN_ACCESS.partnersLedger), "attach a Partners' ledger receipt")
  if (g.refused) return g.refused
  const id = uuid.safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'That entry was not found.' }, { status: 404 })
  let file: unknown = null
  try {
    file = (await request.formData()).get('file')
  } catch {
    file = null
  }
  if (!(file instanceof File)) return NextResponse.json({ error: 'Choose a photo or PDF of the receipt.' }, { status: 400 })
  const r = await attachReceipt(g.actor, id.data, file)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ success: true })
}
