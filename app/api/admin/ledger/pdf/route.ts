import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'

import { buildLedgerReport, gateLedger } from '@/lib/ledgerReport'
import { ledgerFileName, parsePeriod } from '@/lib/ledgerCore'
import { renderLedgerPdf } from '@/lib/ledgerPdf'
import { pkDayKey } from '@/lib/datetime'

// GET /api/admin/ledger/pdf?p=… — the Partners' ledger for a day, month,
// custom range or year as an A4 PDF (PR-32 Part F). STRICTLY the single Owner.
// Generated on the server; never cached; never stored.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request: Request) {
  const g = await gateLedger(await checkAdminRole(...SCREEN_ACCESS.partnersLedger), "download the Partners' ledger PDF")
  if (g.refused) return g.refused
  const today = pkDayKey(new Date())
  const period = parsePeriod(Object.fromEntries(new URL(request.url).searchParams), today)
  const report = await buildLedgerReport(period)
  const pdf = await renderLedgerPdf({ totals: report.totals, split: report.split, preparedDay: today })
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${ledgerFileName(period, 'pdf')}"`,
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex',
    },
  })
}
