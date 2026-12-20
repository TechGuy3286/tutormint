// npm run test:pr34 — PR-34 (owner, 18 Dec 2026): the Partners' ledger gets a
// "Monthly infrastructure" card (categories ticked "Counts as infrastructure"),
// a "Monthly salaries" card, each with "Avg last 3 months", a tap-to-open
// breakdown, and colour-coded summary cards (one ledger theme for the page and
// the PDF); the CSV summary adds four rows. Owner only, as before.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  DEFAULT_CATEGORIES,
  DEFAULT_INFRA_CATEGORIES,
  SALARY_CATEGORY,
  avg3Line,
  countsAsInfra,
  focusLines,
  focusTitle,
  ledgerCsv,
  ledgerTotals,
  parsePeriod,
  shiftMonth,
  type LedgerEntry,
} from '../lib/ledgerCore'
import { LEDGER_DUE_RED, LEDGER_THEME } from '../lib/ledgerTheme'
import { LEDGER_2026, LEDGER_PR34, checkLedger, seedEntriesFromSql } from './ledgerCheckCore'

const root = join(__dirname, '..')
const read = (p: string) => readFileSync(join(root, p), 'utf8')
const imported = seedEntriesFromSql(read('supabase/migrations/255_pr32_partners_ledger.sql') + read('supabase/migrations/256_pr33_ledger_close_year.sql'))
const month = (m: string, cats?: string[]) => ledgerTotals(imported, parsePeriod({ p: 'month', m }, '2026-12-18'), cats ? { infraCategories: cats } : {})

let n = 0
const e = (x: Partial<LedgerEntry>): LedgerEntry => ({
  id: `t${++n}`,
  date: '2026-12-20',
  monthOnly: false,
  amount: 1000,
  kind: 'expense',
  category: 'Other',
  paidBy: 'alee',
  forParty: null,
  detail: 'x',
  note: null,
  hasReceipt: false,
  imported: false,
  voidedAt: null,
  voidReason: null,
  createdAt: '2026-12-20T00:00:00Z',
  ...x,
})

// ------------------------------------------------------------------ Part A: the setting

test('A: "Counts as infrastructure" defaults — seven ticked, five not; a stored tick wins', () => {
  assert.deepEqual([...DEFAULT_INFRA_CATEGORIES].sort(), ['CapCut', 'Claude', 'Domain', 'Email (Resend)', 'SMS & phone', 'Supabase', 'Vercel'])
  const notTicked = DEFAULT_CATEGORIES.filter((c) => !countsAsInfra(c, null))
  assert.deepEqual([...notTicked].sort(), ['Company setup', 'Development', 'Equipment', 'Other', 'Staff salaries'])
  assert.equal(countsAsInfra('Claude', false), false)
  assert.equal(countsAsInfra('Equipment', true), true)
  assert.equal(countsAsInfra('A new category', null), false, 'a category the Owner adds starts unticked')
})

test('A: migration 257 is schema only — a nullable column, no row written, no begin/commit', () => {
  const sql = read('supabase/migrations/257_pr34_ledger_infrastructure.sql')
  const code = sql.replace(/--.*$/gm, '')
  assert.match(code, /add column if not exists infrastructure boolean;/)
  assert.doesNotMatch(code, /\b(insert|update|delete)\b/i, 'no data change')
  for (const col of code.match(/add column if not exists [^;]+;/g) ?? []) {
    assert.doesNotMatch(col, /\bnot null\b|\bdefault\b/i, `NULL = the code default; nothing written to rows: ${col}`)
  }
  assert.doesNotMatch(code, /\bbegin\b|\bcommit\b/i)
})

test('A: the tick saves through the Owner-gated route and is audited', () => {
  const route = read('app/api/admin/ledger/categories/route.ts')
  assert.match(route, /export async function PATCH[\s\S]*await gateLedger\(await checkAdminRole\(\.\.\.SCREEN_ACCESS\.partnersLedger\), [\s\S]*setCategoryInfra/)
  const lib = read('lib/ledger.ts')
  assert.match(lib, /action: 'ledger\.category_infrastructure'[\s\S]*changes: \{ infrastructure: \{ from: row\.infrastructure, to: on \} \}/)
  assert.match(read('lib/timelineLabelsCore.ts'), /'ledger\.category_infrastructure':/)
  const client = read('app/admin/finance/ledger/LedgerClient.tsx')
  assert.match(client, /Counts as infrastructure/)
  assert.match(client, /method: 'PATCH'/)
  assert.match(read('app/admin/finance/ledger/page.tsx'), /<InfraCategories rows=\{categoryRows\} \/>/)
})

// ------------------------------------------------------------------ Part E: the figures

test('E: Monthly infrastructure — Dec 26,687 · Nov 37,897 · Oct 1,225 · avg 21,936', () => {
  const [dec, nov, oct] = [month('2026-12'), month('2026-11'), month('2026-10')]
  assert.equal(dec.infra.total, 26_687)
  assert.deepEqual(dec.infra.byCategory.map((c) => [c.category, c.amount]), LEDGER_PR34.infraDecByCategory)
  assert.equal(nov.infra.total, 37_897)
  assert.deepEqual(nov.infra.byCategory.map((c) => [c.category, c.amount]), LEDGER_PR34.infraNovByCategory)
  assert.equal(oct.infra.total, 1_225)
  assert.deepEqual(oct.infra.byCategory.map((c) => [c.category, c.amount]), [['SMS & phone', 1_225]])
  assert.equal(dec.infra.avg3, 21_936, '65,809 / 3 rounded down')
  assert.deepEqual(dec.infra.avg3Months, ['2026-10', '2026-11', '2026-12'])
  assert.equal(avg3Line(dec.infra), 'Avg last 3 months: Rs 21,936')
})

test('E: Monthly salaries — Dec 20,000 · Nov 25,000 · Oct 0 · avg 15,000; the breakdown lists the entries', () => {
  const [dec, nov, oct] = [month('2026-12'), month('2026-11'), month('2026-10')]
  assert.equal(dec.salaries.total, 20_000)
  assert.equal(nov.salaries.total, 25_000)
  assert.equal(oct.salaries.total, 0)
  assert.equal(dec.salaries.avg3, 15_000)
  assert.deepEqual(dec.salaries.entries.map((x) => [x.date, x.detail, x.amount]), [['2026-12-08', 'Zubia salary', 20_000]])
  assert.deepEqual(nov.salaries.entries.map((x) => [x.date, x.detail, x.amount]), [['2026-11-02', 'Khizra salary', 25_000]])
  assert.ok(dec.salaries.entries.every((x) => x.category === SALARY_CATEGORY))
})

test('E: every PR-33 figure stays the same, and check:ledger passes with the PR-34 figures', () => {
  const y = ledgerTotals(imported, parsePeriod({ p: 'year', y: '2026' }, '2026-12-18'))
  assert.equal(y.spending, LEDGER_2026.spending)
  assert.equal(month('2026-12').spending, LEDGER_2026.december)
  assert.deepEqual(y.investment, LEDGER_2026.investment)
  assert.deepEqual(y.dueTo, LEDGER_2026.dueTo)
  assert.deepEqual(y.partnerTotal, LEDGER_2026.total)
  const chk = checkLedger(imported, '2026-12-18')
  assert.equal(chk.failed, 0, chk.lines.join('\n'))
  assert.ok(chk.lines.some((l) => l.startsWith('✓ 2026 Infrastructure avg last 3 months (Dec)')))
  assert.ok(chk.lines.some((l) => l.startsWith('✓ 2026 Salaries avg last 3 months (Dec)')))
  // A wrong figure fails the check (here: one salary moved out of the category).
  const broken = imported.map((r) => (r.detail === 'Zubia salary' ? { ...r, category: 'Other' } : r))
  assert.ok(checkLedger(broken, '2026-12-18').failed > 0)
})

test('E: the Owner\'s ticks change only the infrastructure card, and check:ledger follows the stored ticks', () => {
  const withEquipment = month('2026-12', [...DEFAULT_INFRA_CATEGORIES, 'Equipment'])
  assert.equal(withEquipment.infra.total, 26_687 + 22_000)
  assert.equal(withEquipment.spending, 68_687)
  assert.equal(withEquipment.salaries.total, 20_000)
  const noClaude = month('2026-12', DEFAULT_INFRA_CATEGORIES.filter((c) => c !== 'Claude'))
  assert.equal(noClaude.infra.total, 26_687 - 8_390)
  const chk = checkLedger(imported, '2026-12-18', { infraCategories: ['Equipment'] })
  assert.equal(chk.failed, 0, 'the required figures stay on the default ticks; every period is recomputed with the stored ones')
})

test('B/E: voided entries and other kinds never count; months with no spending count as 0', () => {
  const more = [...imported, e({ category: 'Vercel', amount: 999, voidedAt: '2026-12-21T00:00:00Z', voidReason: 'typed twice' }), e({ kind: 'contribution', category: null, amount: 5000 })]
  const dec = ledgerTotals(more, parsePeriod({ p: 'month', m: '2026-12' }, 'x'))
  assert.equal(dec.infra.total, 26_687)
  // January 2027: nothing yet → 0, and the average reaches back to Nov + Dec.
  const jan = ledgerTotals(imported, parsePeriod({ p: 'month', m: '2027-01' }, 'x'))
  assert.equal(jan.infra.total, 0)
  assert.equal(jan.infra.avg3, Math.floor((37_897 + 26_687) / 3))
  assert.equal(jan.salaries.avg3, 15_000)
  assert.equal(shiftMonth('2026-01', -2), '2025-11')
  assert.equal(shiftMonth('2026-12', 1), '2027-01')
})

test('A2: a longer period shows the total and the per-month average; a month shows the month in the title', () => {
  const dec = month('2026-12')
  assert.equal(focusTitle('Monthly infrastructure', dec.period), 'Monthly infrastructure · December 2026')
  assert.equal(dec.infra.perMonthAvg, null)
  assert.deepEqual(focusLines(dec.infra), ['Avg last 3 months: Rs 21,936'])
  const q4 = ledgerTotals(imported, parsePeriod({ p: 'range', from: '2026-10-01', to: '2026-12-31' }, 'x'))
  assert.equal(q4.infra.total, 65_809)
  assert.equal(q4.infra.months, 3)
  assert.equal(q4.infra.perMonthAvg, 21_936)
  assert.deepEqual(focusLines(q4.infra), ['Rs 21,936 a month on average (3 months)', 'Avg last 3 months: Rs 21,936'])
  const y = ledgerTotals(imported, parsePeriod({ p: 'year', y: '2026' }, 'x'))
  assert.equal(focusTitle('Monthly salaries', y.period), 'Monthly salaries · Year 2026')
  assert.equal(y.salaries.total, 45_000)
  // PR-35: from the first month with an entry (Aug 2026), not from January.
  assert.equal(y.salaries.perMonthAvg, 9_000)
  assert.equal(y.infra.perMonthAvg, 33_871)
})

// ------------------------------------------------------------------ Part C: order and colours

test('C: page order — spending, infrastructure, salaries; then Alee; then Mohsin; stacked on a phone', () => {
  const page = read('app/admin/finance/ledger/page.tsx')
  const i = (s: string) => page.indexOf(s)
  assert.ok(i('data-ledger-spending') > 0)
  assert.ok(i('data-ledger-spending') < i('testId="infra"') && i('testId="infra"') < i('testId="salaries"') && i('testId="salaries"') < i('data-ledger-partner'))
  assert.match(page, /data-ledger-row="business"/)
  assert.match(page, /grid grid-cols-1 gap-3 sm:grid-cols-3" data-ledger-row="business"/)
  // Partners come in PARTNERS order: Alee, then Mohsin.
  assert.match(read('lib/ledgerCore.ts'), /export const PARTNERS: readonly Partner\[\] = \['alee', 'mohsin'\]/)
  // min-w-0 on every card so a long figure never pushes the grid sideways.
  assert.match(page, /const tile = 'min-w-0 /)
})

test('C: one ledger theme — the page and the PDF read it; red Due above 0; bold Total borders', () => {
  assert.deepEqual(Object.keys(LEDGER_THEME), ['spending', 'infra', 'salaries', 'alee', 'mohsin'])
  assert.deepEqual(
    Object.values(LEDGER_THEME).map((t) => t.token),
    ['navy', 'violet', 'gold', 'sky', 'green'],
    'light navy, purple, amber, blue, green',
  )
  assert.equal(LEDGER_DUE_RED, '#C20202')
  const page = read('app/admin/finance/ledger/page.tsx')
  assert.match(page, /t\.dueTo\[p\] > 0 \? LEDGER_DUE_RED_CLASS : tone\.inkClass/)
  assert.match(page, /border-2 \$\{tone\.cardClass\} \$\{tone\.totalBorderClass\}/)
  assert.doesNotMatch(page, /#[0-9a-fA-F]{6}\b/, 'no raw hex on the page')
  const pdf = read('lib/ledgerPdfDocument.tsx')
  assert.match(pdf, /from "@\/lib\/ledgerTheme"/)
  assert.match(pdf, /red=\{t\.dueTo\[p\] > 0\}/)
  assert.match(pdf, /tone=\{p\}\s+total/)
  assert.match(pdf, /tone="infra"/)
  assert.match(pdf, /tone="salaries"/)
  assert.match(read('scripts/contrast-check.ts'), /LEDGER_THEME/)
})

test('C: tapping a card opens its breakdown (portalled dialog)', () => {
  const client = read('app/admin/finance/ledger/LedgerClient.tsx')
  assert.match(client, /export function FocusCard/)
  assert.match(client, /createPortal\([\s\S]*role="dialog"[\s\S]*document\.body/)
  const page = read('app/admin/finance/ledger/page.tsx')
  assert.match(page, /cols: \['Category', 'Amount', 'Share'\]/)
  assert.match(page, /cols: \['Date', 'Staff \/ detail', 'Amount'\]/)
})

// ------------------------------------------------------------------ Part D: CSV

test('D: the CSV summary adds infrastructure total + 3-month average and salaries total + 3-month average', () => {
  const csv = ledgerCsv(month('2026-12')).replace(/^﻿/, '').trim().split('\r\n')
  const rows = csv.slice(8, 12)
  assert.match(rows[0], /^Summary,2026-12-31,Infrastructure total \(December 2026\),,,,,26687,"?Categories: Claude, /)
  assert.equal(rows[1], 'Summary,2026-12-31,"Infrastructure average, last 3 months",,,,,21936,Oct 2026 – Dec 2026; a month with no spending counts as 0; rounded down,,,')
  assert.equal(rows[2], 'Summary,2026-12-31,Salaries total (December 2026),,,,,20000,Category: Staff salaries,,,')
  assert.equal(rows[3], 'Summary,2026-12-31,"Salaries average, last 3 months",,,,,15000,Oct 2026 – Dec 2026; a month with no spending counts as 0; rounded down,,,')
})

// ------------------------------------------------------------------ Owner only

test('Owner only: the page and every ledger route keep the PR-32 gate', () => {
  assert.match(read('app/admin/finance/ledger/page.tsx'), /await requireOwnerOnly\(\)/)
  for (const r of ['categories', 'pdf', 'csv']) {
    const src = read(`app/api/admin/ledger/${r}/route.ts`)
    const handlers = src.match(/export async function (GET|POST|PATCH|PUT|DELETE)/g) ?? []
    const gates = src.match(/await gateLedger\(await checkAdminRole\(\.\.\.SCREEN_ACCESS\.partnersLedger\), /g) ?? []
    assert.equal(gates.length, handlers.length, r)
  }
})
