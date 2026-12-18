import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'

import { buildLedgerReport, gateLedger } from '@/lib/ledgerReport'
import { ledgerCsv, ledgerFileName, parsePeriod } from '@/lib/ledgerCore'
import { pkDayKey } from '@/lib/datetime'

// GET /api/admin/ledger/csv?p=… — the Partners' ledger for a day, month,
// custom range or year as CSV (PR-32 Part F). STRICTLY the single Owner. The
// same columns as the page's list; voided entries in their own section.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const g = await gateLedger(await checkAdminRole(...SCREEN_ACCESS.partnersLedger), "download the Partners' ledger CSV")
  if (g.refused) return g.refused
  const sp = Object.fromEntries(new URL(request.url).searchParams)
  const period = parsePeriod(sp, pkDayKey(new Date()))
  const report = await buildLedgerReport(period)
  return new NextResponse(ledgerCsv(report.totals), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${ledgerFileName(period, 'csv')}"`,
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex',
    },
  })
}
