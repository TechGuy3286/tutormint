/**
 * scripts/report-ledger-sample.mts — PR-32, READ-ONLY on production. Reads the
 * Partners' ledger rows and renders the PDF for a period into a folder you
 * name (never into the repo), printing the page count and the totals shown.
 *   npx tsx --env-file=.env.local scripts/report-ledger-sample.mts <out-dir> year=2026 month=2026-12
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

const R = await import('@react-pdf/renderer')
const { buildLedgerPdf } = await import('../lib/ledgerPdfDocument.tsx')
const core = await import('../lib/ledgerCore.ts')

const [outDir, ...periods] = process.argv.slice(2)
if (!outDir) throw new Error('give an output folder')
const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } })
await c.connect()
await c.query('set default_transaction_read_only = on')
const rows = (await c.query(`select id, entry_date::text d, month_only, amount_pkr, kind, category, paid_by, for_party, detail, note, receipt_path, voided_at, void_reason, created_at from partner_ledger_entries order by entry_date, created_at, seed_key nulls last, id`)).rows
await c.end()
const entries = rows.map((r: Record<string, unknown>) => ({
  id: String(r.id), date: String(r.d), monthOnly: !!r.month_only, amount: Number(r.amount_pkr), kind: r.kind, category: r.category ?? null,
  paidBy: r.paid_by, forParty: r.for_party ?? null, detail: String(r.detail), note: (r.note as string | null) ?? null, hasReceipt: !!r.receipt_path,
  voidedAt: r.voided_at ? String(r.voided_at) : null, voidReason: (r.void_reason as string | null) ?? null, createdAt: new Date(r.created_at as string).toISOString(),
}))
const today = new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10)
for (const p of periods) {
  const [k, v] = p.split('=')
  const period = core.parsePeriod(k === 'year' ? { p: 'year', y: v } : { p: 'month', m: v }, today)
  const t = core.ledgerTotals(entries as never, period)
  const pdf = Buffer.from(await R.renderToBuffer(buildLedgerPdf(R, { totals: t, split: null, preparedDay: today })))
  const file = join(outDir, core.ledgerFileName(period, 'pdf'))
  writeFileSync(file, pdf)
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length
  console.log(`${period.label}: ${pages} page(s) · ${file}`)
  console.log(`  spending ${core.rs(t.spending)} · Alee ${core.rs(t.investment.alee)} (${t.share.alee}) · Mohsin ${core.rs(t.investment.mohsin)} (${t.share.mohsin}) · ${core.owedLine(t.owed)} · transfers net ${core.rs(t.transfersNet)}`)
  console.log(`  by category: ${t.byCategory.map((x) => `${x.category} ${core.rs(x.amount)} (${x.share})`).join(', ')}`)
  console.log(`  business entries ${t.business.length} · personal/transfers ${t.side.length} · voided ${t.voided.length}`)
}
