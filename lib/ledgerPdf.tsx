import 'server-only'

import * as ReactPdf from '@react-pdf/renderer'

import { buildLedgerPdf, type LedgerPdfArgs } from '@/lib/ledgerPdfDocument'

// The Partners' ledger PDF (PR-32) — hands the real react-pdf module to
// lib/ledgerPdfDocument.tsx and renders it. Owner-only callers.

export async function renderLedgerPdf(args: LedgerPdfArgs): Promise<Buffer> {
  return ReactPdf.renderToBuffer(buildLedgerPdf(ReactPdf, args))
}
