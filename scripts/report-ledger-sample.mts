/**
 * scripts/report-ledger-sample.mts — PR-32, PR-33, PR-34. READ-ONLY on production.
 * Reads the Partners' ledger rows and renders the PDF for a period into a
 * folder you name (never into the repo), printing the page count, the totals
 * shown (business spending, Monthly infrastructure and Monthly salaries with
 * their 3-month averages — the Owner's stored ticks — then due / investment /
 * total per partner), and
 * whether any of the PR-32 debt wording is drawn in the PDF.
 *   npx tsx --env-file=.env.local scripts/report-ledger-sample.mts <out-dir> year=2026 month=2026-12
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

const R = await import('@react-pdf/renderer')
const { buildLedgerPdf } = await import('../lib/ledgerPdfDocument.tsx')
const core = await import('../lib/ledgerCore.ts')
const { treeText, OWE_WORD } = await import('./ledgerPdfText.ts')

const [outDir, ...periods] = process.argv.slice(2)
if (!outDir) throw new Error('give an output folder')
const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } })
await c.connect()
await c.query('set default_transaction_read_only = on')
const cats = (await c.query(`select name, infrastructure from partner_ledger_categories order by sort, name`)).rows as { name: string; infrastructure: boolean | null }[]
const infraCategories = cats.filter((x) => core.countsAsInfra(x.name, x.infrastructure)).map((x) => x.name)
const rows = (await c.query(`select id, entry_date::text d, month_only, amount_pkr, kind, category, paid_by, for_party, detail, note, receipt_path, seed_key, voided_at, void_reason, created_at from partner_ledger_entries order by entry_date, created_at, seed_key nulls last, id`)).rows
await c.end()
const entries = rows.map((r: Record<string, unknown>) => ({
  id: String(r.id), date: String(r.d), monthOnly: !!r.month_only, amount: Number(r.amount_pkr), kind: r.kind, category: r.category ?? null,
  paidBy: r.paid_by, forParty: r.for_party ?? null, detail: String(r.detail), note: (r.note as string | null) ?? null, hasReceipt: !!r.receipt_path,
  imported: !!r.seed_key, voidedAt: r.voided_at ? String(r.voided_at) : null, voidReason: (r.void_reason as string | null) ?? null, createdAt: new Date(r.created_at as string).toISOString(),
}))
console.log(`entries on record: ${entries.length} (imported ${entries.filter((e: { imported: boolean }) => e.imported).length})`)
const today = new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10)
for (const p of periods) {
  const [k, v] = p.split('=')
  const period = core.parsePeriod(k === 'year' ? { p: 'year', y: v } : { p: 'month', m: v }, today)
  const t = core.ledgerTotals(entries as never, period, { infraCategories })
  const doc = buildLedgerPdf(R, { totals: t, split: null, preparedDay: today })
  const pdf = Buffer.from(await R.renderToBuffer(doc))
  const file = join(outDir, core.ledgerFileName(period, 'pdf'))
  writeFileSync(file, pdf)
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length
  const text = treeText(doc)
  const oldWords = text.filter((x) => OWE_WORD.test(x))
  console.log(`${period.label}: ${pages} page(s) · ${file}`)
  console.log(`  Monthly infrastructure ${core.rs(t.infra.total)} (${t.infra.byCategory.map((x) => `${x.category} ${core.rs(x.amount)}`).join(', ')}) · ${core.focusLines(t.infra).join(' · ')}`)
  console.log(`  Monthly salaries ${core.rs(t.salaries.total)} (${t.salaries.entries.map((x) => `${x.date} ${x.detail} ${core.rs(x.amount)}`).join(', ') || 'none'}) · ${core.focusLines(t.salaries).join(' · ')}`)
  console.log(`  business spending ${core.rs(t.spending)} · ${core.dueLine(t.due)} · transfers net ${core.rs(t.transfersNet)}`)
  for (const who of core.PARTNERS) {
    console.log(`  ${core.PARTY_SHORT[who]}: due ${core.rs(t.dueTo[who])} · investment ${core.rs(t.investment[who])} (${t.share[who]}) · total ${core.rs(t.partnerTotal[who])}`)
  }
  console.log(`  by category: ${t.byCategory.map((x) => `${x.category} ${core.rs(x.amount)} (${x.share})`).join(', ')}`)
  console.log(`  business entries ${t.business.length} · personal/transfers ${t.side.length} · voided ${t.voided.length}`)
  const want = [core.rs(t.spending), core.rs(t.infra.total), core.rs(t.salaries.total), ...core.focusLines(t.infra), ...core.focusLines(t.salaries), ...core.PARTNERS.flatMap((w) => [core.rs(t.dueTo[w]), core.rs(t.investment[w]), core.rs(t.partnerTotal[w]), `Share ${t.share[w]}`])]
  const missing = want.filter((w) => !text.includes(w))
  console.log(`  drawn in the PDF: ${missing.length ? `MISSING ${missing.join(', ')}` : 'every figure above'} · old debt wording: ${oldWords.length ? `FOUND ${JSON.stringify(oldWords)}` : 'none'}`)
}
