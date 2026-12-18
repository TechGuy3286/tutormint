/**
 * scripts/test-ledger-pdf.mts — renders the real Partners' ledger PDF (PR-32, PR-33).
 *   npm run test:ledgerpdf
 *
 * An .mts file (ES modules): @react-pdf/renderer cannot be loaded from
 * CommonJS, so this file imports react-pdf itself and hands it to
 * lib/ledgerPdfDocument.tsx (as scripts/test-cv-pdf.mts does for the CV).
 *
 * Uses the migrations' own imported rows (no database). Checks: every page is
 * A4; the year 2026 and December 2026 render with the PR-33 figures (business
 * spending, then due / investment / total per partner) and none of the PR-32
 * debt wording; a
 * long year flows onto more pages; the profit section and the voided appendix
 * render; nothing throws.
 */
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const R = await import('@react-pdf/renderer')
const { buildLedgerPdf } = await import('../lib/ledgerPdfDocument.tsx')
const { ledgerTotals, parsePeriod, profitSplit, DEFAULT_SETTINGS } = await import('../lib/ledgerCore.ts')
const { seedEntriesFromSql } = await import('./ledgerCheckCore.ts')
const { treeText, OWE_WORD } = await import('./ledgerPdfText.ts')

const seed = seedEntriesFromSql(
  readFileSync('supabase/migrations/255_pr32_partners_ledger.sql', 'utf8') + readFileSync('supabase/migrations/256_pr33_ledger_close_year.sql', 'utf8'),
)
const pages = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length
const A4 = /\/MediaBox\s*\[\s*0 0 595\.2\d* 841\.8\d*\s*\]/g

async function render(entries: typeof seed, sp: Record<string, string>, split = false) {
  const totals = ledgerTotals(entries, parsePeriod(sp, '2026-12-18'))
  const s = split ? profitSplit({ earned: 300_000, expenses: totals.spending, settings: { ...DEFAULT_SETTINGS, splitOn: true, deductDue: true }, due: totals.due }) : null
  return Buffer.from(await R.renderToBuffer(buildLedgerPdf(R, { totals, split: s, preparedDay: '2026-12-18' })))
}

test('2026 and December 2026 render as A4 pages', async () => {
  for (const sp of [{ p: 'year', y: '2026' }, { p: 'month', m: '2026-12' }]) {
    const pdf = await render(seed, sp)
    const n = pages(pdf)
    assert.ok(n >= 1, `${JSON.stringify(sp)} pages`)
    assert.equal((pdf.toString('latin1').match(A4) ?? []).length, n, 'every page A4')
  }
})

test('PR-33: the summary draws spending, then due / investment / total per partner; none of the old debt wording', async () => {
  assert.equal(seed.length, 37)
  const year = ledgerTotals(seed, parsePeriod({ p: 'year', y: '2026' }, '2026-12-18'))
  const split = profitSplit({ earned: 300_000, expenses: year.spending, settings: { ...DEFAULT_SETTINGS, splitOn: true, deductDue: true }, due: year.due })
  const text = treeText(buildLedgerPdf(R, { totals: year, split, preparedDay: '2026-12-18' }))
  for (const w of ['Rs 283,059', 'Due to Alee', 'Rs 40,750', "Alee's investment in TutorMint", 'Rs 9,000', 'Share 3.2%', "Total of Alee's money (due + investment)", 'Rs 49,750', 'Due to Mohsin', 'Rs 0', "Mohsin's investment in TutorMint", 'Rs 274,059', 'Share 96.8%', "Total of Mohsin's money (due + investment)", 'Due to Alee from Mohsin: Rs 40,750']) {
    assert.ok(text.some((x) => x.includes(w)), w)
  }
  assert.deepEqual(text.filter((x) => OWE_WORD.test(x)), [])
  const dec = treeText(buildLedgerPdf(R, { totals: ledgerTotals(seed, parsePeriod({ p: 'month', m: '2026-12' }, '2026-12-18')), split: null, preparedDay: '2026-12-18' }))
  assert.ok(dec.includes('Rs 68,687'))
  assert.deepEqual(dec.filter((x) => OWE_WORD.test(x)), [])
})

test('the profit section, the voided appendix and a long list flow onto more pages', async () => {
  const many = [...seed]
  for (let i = 0; i < 120; i++) many.push({ ...seed[i % seed.length], id: `x${i}`, date: `2027-0${1 + (i % 9)}-1${i % 9}` })
  many.push({ ...seed[0], id: 'v', date: '2027-03-03', voidedAt: '2027-03-04T00:00:00Z', voidReason: 'typed twice' })
  const pdf = await render(many, { p: 'range', from: '2026-01-01', to: '2027-12-31' }, true)
  assert.ok(pages(pdf) >= 3)
})

test('PR-34: December 2026 draws Monthly infrastructure and Monthly salaries with their 3-month averages, in the theme colours', async () => {
  const { LEDGER_THEME, LEDGER_DUE_RED } = await import('../lib/ledgerTheme.ts')
  const dec = ledgerTotals(seed, parsePeriod({ p: 'month', m: '2026-12' }, '2026-12-18'))
  const doc = buildLedgerPdf(R, { totals: dec, split: null, preparedDay: '2026-12-18' })
  const text = treeText(doc)
  for (const w of [
    'Business spending · December 2026',
    'Rs 68,687',
    'Monthly infrastructure · December 2026',
    'Rs 26,687',
    'Avg last 3 months: Rs 21,936',
    'Monthly salaries · December 2026',
    'Rs 20,000',
    'Avg last 3 months: Rs 15,000',
    'Rs 40,750',
    'Rs 49,750',
    'Rs 274,059',
  ]) {
    assert.ok(text.some((x) => x.includes(w)), w)
  }
  // Order: spending, infrastructure, salaries, then Alee's three, then Mohsin's.
  const at = (w: string) => text.findIndex((x) => x.includes(w))
  assert.ok(at('Business spending ·') < at('Monthly infrastructure ·'))
  assert.ok(at('Monthly infrastructure ·') < at('Monthly salaries ·'))
  assert.ok(at('Monthly salaries ·') < at('Due to Alee'))
  assert.ok(at('Due to Alee') < at('Due to Mohsin'))
  // The colours are the theme's literal values (the same the page's classes resolve to).
  const json = JSON.stringify(doc, (_k, v) => (typeof v === 'function' ? undefined : v))
  const styles = JSON.stringify(
    (function walk(n: unknown, out: unknown[] = []): unknown[] {
      if (!n || typeof n !== 'object') return out
      if (Array.isArray(n)) {
        for (const x of n) walk(x, out)
        return out
      }
      const el = n as { type?: unknown; props?: Record<string, unknown> }
      if (typeof el.type === 'function') return walk((el.type as (p: unknown) => unknown)(el.props ?? {}), out)
      if (el.props?.style) out.push(el.props.style)
      return walk(el.props?.children, out)
    })(doc),
  )
  assert.ok(json.length > 0)
  for (const t of Object.values(LEDGER_THEME)) assert.ok(styles.includes(t.bg), `${t.token} ground drawn`)
  assert.ok(styles.includes(LEDGER_DUE_RED), 'the Due to Alee figure (above 0) is red')
  assert.ok(styles.includes('"borderWidth":2'), 'the Total cards carry the bold border')
  const pdf = await render(seed, { p: 'month', m: '2026-12' })
  assert.ok(pages(pdf) >= 1)
})
