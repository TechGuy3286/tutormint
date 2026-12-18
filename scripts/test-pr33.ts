// npm run test:pr33 — PR-33 (owner, 18 Dec 2026): the Partners' ledger closes
// years instead of a fixed 1 January 2027 lock ("Close 2026", no reopen;
// imported entries locked for good), the four December 2026 entries, "due"
// wording everywhere in the ledger, and a due / investment / total card row per
// partner on the page, the PDF and the CSV.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

import {
  CLOSE_YEAR_WARNING,
  DEFAULT_CATEGORIES,
  LEDGER_FIRST_OPEN_YEAR,
  LOCK_TEXT,
  closeYearProblem,
  dueLine,
  entryLock,
  entryProblem,
  firstOpenDay,
  ledgerCsv,
  ledgerTotals,
  nextYearToClose,
  parsePeriod,
  yearClosed,
  type EntryInput,
  type LedgerEntry,
} from '../lib/ledgerCore'
import { LEDGER_2026, checkLedger, seedEntriesFromSql } from './ledgerCheckCore'
import { OWE_WORD } from './ledgerPdfText'

const root = join(__dirname, '..')
const read = (p: string) => readFileSync(join(root, p), 'utf8')
const SQL255 = read('supabase/migrations/255_pr32_partners_ledger.sql')
const SQL256 = read('supabase/migrations/256_pr33_ledger_close_year.sql')
const imported = seedEntriesFromSql(SQL255 + SQL256)
const december = seedEntriesFromSql(SQL256)
const CATS = new Set<string>(DEFAULT_CATEGORIES)
const Y2026 = parsePeriod({ p: 'year', y: '2026' }, '2026-12-18')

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

// ------------------------------------------------------------------ Part B: the December entries and the figures

test('B: migration 256 adds exactly the four December 2026 entries', () => {
  assert.equal(december.length, 4)
  const [claude, returned, contribution, charges] = december
  assert.deepEqual([claude.date, claude.monthOnly, claude.kind, claude.category, claude.paidBy, claude.amount], ['2026-12-01', true, 'expense', 'Claude', 'mohsin', 2800])
  assert.deepEqual([returned.date, returned.kind, returned.paidBy, returned.forParty, returned.amount], ['2026-12-14', 'contribution_returned', 'company', 'alee', 20000])
  assert.deepEqual([contribution.date, contribution.kind, contribution.paidBy, contribution.forParty, contribution.amount], ['2026-12-14', 'contribution', 'mohsin', null, 20000])
  assert.deepEqual([charges.date, charges.kind, charges.paidBy, charges.forParty, charges.amount], ['2026-12-16', 'personal', 'alee', 'mohsin', 8750])
  assert.ok(SQL256.includes("'Rs 25,000 Easypaisa loan of 31 Oct paid off in full by Alee: Rs 33,750 including Rs 8,750 charges.'"))
  // The Rs 25,000 loan is NOT added again: it stays the one 31 Oct personal amount.
  assert.equal(imported.filter((r) => r.kind === 'personal' && r.amount === 25000).length, 1)
  for (const r of december) assert.equal(entryProblem({ ...r }, CATS, []), null, r.detail)
  // Seed keys continue after PR-32's, and every imported row is locked.
  assert.match(SQL256, /\('2026-34',[\s\S]*\('2026-35',[\s\S]*\('2026-36',[\s\S]*\('2026-37',/)
  assert.ok(imported.every((r) => r.imported && entryLock(r, []) === 'imported'))
})

test('B: the required figures after PR-33 (37 entries)', () => {
  assert.equal(imported.length, 37)
  const y = ledgerTotals(imported, Y2026)
  assert.equal(y.spending, 283_059)
  assert.equal(ledgerTotals(imported, parsePeriod({ p: 'month', m: '2026-12' }, 'x')).spending, 68_687)
  assert.equal(y.byCategory.find((c) => c.category === 'Claude')?.amount, 92_400)
  assert.deepEqual(y.investment, { alee: 9_000, mohsin: 274_059 })
  assert.deepEqual(y.share, { alee: '3.2%', mohsin: '96.8%' })
  assert.deepEqual(y.dueTo, { alee: 40_750, mohsin: 0 })
  assert.equal(dueLine(y.due), 'Due to Alee from Mohsin: Rs 40,750')
  assert.deepEqual(y.partnerTotal, { alee: 49_750, mohsin: 274_059 })
  assert.equal(y.transfersNet, 0)
  // Every other category is unchanged from PR-32.
  const pr32 = ledgerTotals(seedEntriesFromSql(SQL255), Y2026)
  for (const c of pr32.byCategory) if (c.category !== 'Claude') assert.equal(y.byCategory.find((x) => x.category === c.category)?.amount, c.amount, c.category)
  assert.deepEqual(y.byCategory.map((c) => [c.category, c.amount]), LEDGER_2026.byCategory)
  const chk = checkLedger(imported, '2026-12-18')
  assert.equal(chk.failed, 0, chk.lines.join('\n'))
})

test('B: check:ledger asserts the figures over the IMPORTED entries — a page entry does not break it', () => {
  const more = [...imported, e({ amount: 500, category: 'Vercel' })]
  const chk = checkLedger(more, '2026-12-20')
  assert.equal(chk.failed, 0, chk.lines.join('\n'))
  assert.ok(chk.lines.some((l) => l.includes('1 added on the page')))
  // …but a wrong imported figure does.
  const broken = imported.map((r, i) => (i === 0 ? { ...r, amount: r.amount + 1 } : r))
  assert.ok(checkLedger(broken, '2026-12-18').failed > 0)
})

// ------------------------------------------------------------------ Part D: due, investment, total

test('D: a repayment changes only Due; a returned contribution changes only Investment; total = due + investment', () => {
  const base = ledgerTotals(imported, Y2026)
  const repaid = ledgerTotals([...imported, e({ kind: 'repayment', category: null, paidBy: 'mohsin', forParty: 'alee', amount: 10_000 })], Y2026)
  assert.equal(repaid.dueTo.alee, base.dueTo.alee - 10_000)
  assert.deepEqual(repaid.investment, base.investment)
  const returned = ledgerTotals([...imported, e({ kind: 'contribution_returned', category: null, paidBy: 'company', forParty: 'mohsin', amount: 4_059 })], Y2026)
  assert.equal(returned.investment.mohsin, base.investment.mohsin - 4_059)
  assert.deepEqual(returned.dueTo, base.dueTo)
  for (const t of [base, repaid, returned]) for (const p of ['alee', 'mohsin'] as const) assert.equal(t.partnerTotal[p], t.dueTo[p] + t.investment[p])
  // The other way round: due to Mohsin.
  const flip = ledgerTotals([...imported, e({ kind: 'repayment', category: null, paidBy: 'mohsin', forParty: 'alee', amount: 50_750 })], Y2026)
  assert.deepEqual(flip.dueTo, { alee: 0, mohsin: 10_000 })
  assert.equal(dueLine(flip.due), 'Due to Mohsin from Alee: Rs 10,000')
})

test('D: the CSV carries the summary rows — spending, then due / investment / total per partner', () => {
  const csv = ledgerCsv(ledgerTotals(imported, Y2026)).replace(/^﻿/, '').trim().split('\r\n')
  assert.deepEqual(csv.slice(1, 8), [
    'Summary,2026-12-31,Business spending (Year 2026),,,,,283059,,,,',
    'Summary,2026-12-31,Due to Alee Sabeer,,,,,40750,Cumulative to 2026-12-31,,,',
    "Summary,2026-12-31,Alee Sabeer's investment in TutorMint,,,,,9000,Share 3.2%; cumulative to 2026-12-31,,,",
    "Summary,2026-12-31,Total of Alee Sabeer's money (due + investment),,,,,49750,Cumulative to 2026-12-31,,,",
    'Summary,2026-12-31,Due to Rai Mohsin Raza,,,,,0,Cumulative to 2026-12-31,,,',
    "Summary,2026-12-31,Rai Mohsin Raza's investment in TutorMint,,,,,274059,Share 96.8%; cumulative to 2026-12-31,,,",
    "Summary,2026-12-31,Total of Rai Mohsin Raza's money (due + investment),,,,,274059,Cumulative to 2026-12-31,,,",
  ])
  // PR-34 adds four summary rows after these (infrastructure + salaries, each with its 3-month average).
  assert.equal(csv.length, 1 + 7 + 4 + 37)
})

test('D: the page shows business spending first, then a row of three cards per partner, share under investment', () => {
  const page = read('app/admin/finance/ledger/page.tsx')
  const spending = page.indexOf('data-ledger-spending')
  const partners = page.indexOf('data-ledger-partner')
  assert.ok(spending > 0 && partners > spending)
  assert.match(page, /Due to \{PARTY_SHORT\[p\]\}/)
  assert.match(page, /\{PARTY_SHORT\[p\]\}&apos;s investment in TutorMint[\s\S]*Share \{t\.share\[p\]\}/)
  assert.match(page, /Total of \{PARTY_SHORT\[p\]\}&apos;s money \(due \+ investment\)/)
  assert.match(page, /grid grid-cols-1 gap-3 sm:grid-cols-3/)
})

// ------------------------------------------------------------------ Part A: closed years

test('A: a year is open until the Owner closes it; every year before 2026 is closed', () => {
  assert.equal(LEDGER_FIRST_OPEN_YEAR, 2026)
  assert.equal(yearClosed(2025, []), true)
  assert.equal(yearClosed(2026, []), false)
  assert.equal(yearClosed(2026, [2026]), true)
  assert.equal(yearClosed(2027, [2026]), false)
  assert.equal(nextYearToClose([]), 2026)
  assert.equal(nextYearToClose([2026]), 2027)
  assert.equal(firstOpenDay([]), '2026-01-01')
  assert.equal(firstOpenDay([2026]), '2027-01-01')
  // Close in order, once the year has begun.
  assert.equal(closeYearProblem(2026, [], '2026-12-18'), null)
  assert.match(closeYearProblem(2027, [], '2027-01-05') ?? '', /next year to close is 2026/)
  assert.match(closeYearProblem(2027, [2026], '2026-12-20') ?? '', /once it has begun/)
  assert.equal(closeYearProblem(2027, [2026], '2027-01-01'), null)
  assert.equal(CLOSE_YEAR_WARNING(2026), 'After closing, no 2026 entry can be added, changed or voided. This cannot be undone.')
})

test('A: December 2026 entries can be added, edited and voided while 2026 is open; never once it is closed', () => {
  const ok: EntryInput = { date: '2026-12-20', amount: 500, kind: 'expense', category: 'Claude', paidBy: 'mohsin', forParty: null, detail: 'x', note: null }
  assert.equal(entryProblem(ok, CATS, []), null)
  assert.match(entryProblem(ok, CATS, [2026]) ?? '', /2026 is closed/)
  assert.match(entryProblem({ ...ok, date: '2025-12-31' }, CATS, []) ?? '', /2025 is closed/)
  const added = e({})
  assert.equal(entryLock(added, []), null)
  assert.equal(entryLock(added, [2026]), 'closed')
  assert.equal(entryLock({ date: '2027-02-01', imported: true }, [2026]), 'imported', 'imported rows are locked whatever their year')
  assert.match(LOCK_TEXT.imported, /never changed or voided/)
})

test('A: lib/ledger checks the lock before every edit, void and receipt, and audits closing a year', () => {
  const io = read('lib/ledger.ts')
  assert.equal((io.match(/const lock = entryLock\(before, /g) ?? []).length, 3)
  assert.match(io, /entryProblem\(input, new Set\(categories\), closedYears\)/)
  assert.match(io, /action: 'ledger\.close_year'/)
  assert.match(io, /closeYearProblem\(year, closedYears, todayDay\)/)
  assert.match(io, /if \(closedErr\) throw/)
  assert.doesNotMatch(io, /console\.(log|info|warn|error)/)
})

test('A: the database — closed years in order, never reopened or deleted; closed years and imported rows locked', () => {
  assert.match(SQL256, /create table if not exists public\.partner_ledger_closed_years/)
  assert.match(SQL256, /raise exception 'A closed year cannot be reopened or changed\.'/)
  assert.match(SQL256, /coalesce\(max\(year\), 2025\) \+ 1/)
  assert.match(SQL256, /partner_ledger_closed_years_no_delete before delete/)
  assert.match(SQL256, /select y < 2026 or exists/)
  assert.match(SQL256, /if old\.seed_key is not null then\s+raise exception 'Imported entries are locked/)
  assert.match(SQL256, /partner_ledger_year_closed\(extract\(year from old\.entry_date\)::integer\)\s+or public\.partner_ledger_year_closed\(extract\(year from new\.entry_date\)::integer\)/)
  assert.match(SQL256, /for select to authenticated using \(public\.is_admin_with\(array\['owner'\]\)\)/)
  assert.match(SQL256, /revoke insert, update, delete, truncate on public\.partner_ledger_closed_years from anon, authenticated/)
  assert.match(SQL256, /where not exists \(select 1 from public\.partner_ledger_entries e where e\.seed_key = v\.seed_key\)/)
  assert.doesNotMatch(SQL256, /\bbegin;|\bcommit;/i)
  assert.match(read('scripts/rls-audit.ts'), /partner_ledger_closed_years:/)
})

test('A: the page always shows Add entry at the top, and Close <year> with a confirmation', () => {
  const page = read('app/admin/finance/ledger/page.tsx')
  const add = page.indexOf('<AddEntry ')
  assert.ok(add > 0 && add < page.indexOf('<PeriodPicker '), 'above the period picker, whatever period')
  assert.doesNotMatch(page, /canAdd/)
  assert.match(page, /<CloseYear year=\{toClose\} blocked=\{closeYearProblem\(toClose, closedYears, today\)\} \/>/)
  const client = read('app/admin/finance/ledger/LedgerClient.tsx')
  assert.match(client, /await confirm\(\{ title: `Close \$\{year\}\?`, body: CLOSE_YEAR_WARNING\(year\)/)
  assert.match(client, /min=\{firstOpenDay\(closedYears\)\}/)
  // No reopen: no route, no button.
  assert.doesNotMatch(client, /ledger\/reopen|>\s*Reopen/)
  assert.ok(!readdirSync(join(root, 'app/api/admin/ledger')).some((d) => /reopen/i.test(d)))
})

test('A: the close-year route is Owner only like every ledger route', () => {
  const src = read('app/api/admin/ledger/close-year/route.ts')
  assert.match(src, /await gateLedger\(await checkAdminRole\(\.\.\.SCREEN_ACCESS\.partnersLedger\), /)
  assert.match(read('scripts/test-partner-areas.ts'), /'ledger\/close-year': 'owner'/)
  assert.match(read('lib/timelineLabelsCore.ts'), /'ledger\.close_year':/)
})

// ------------------------------------------------------------------ Part C: wording

test('C: no o-w-e wording anywhere in the ledger feature (page, cards, PDF, CSV, settings, tests)', () => {
  const walk = (d: string): string[] => readdirSync(join(root, d)).flatMap((f) => (statSync(join(root, d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]))
  const files = [
    ...walk('app/admin/finance/ledger'),
    ...walk('app/api/admin/ledger'),
    ...readdirSync(join(root, 'lib')).filter((f) => /^ledger/.test(f)).map((f) => join('lib', f)),
    ...readdirSync(join(root, 'scripts')).filter((f) => /ledger/i.test(f)).map((f) => join('scripts', f)),
    'scripts/test-pr32.ts',
  ]
  assert.ok(files.length >= 15, String(files.length))
  for (const f of files) {
    const lines = read(f).split('\n')
    lines.forEach((l, i) => assert.doesNotMatch(l, OWE_WORD, `${f}:${i + 1}`))
  }
  for (const k of ['ledger.add', 'ledger.settings', 'ledger.close_year']) {
    const line = read('lib/timelineLabelsCore.ts').split('\n').find((l) => l.includes(`'${k}'`)) ?? ''
    assert.doesNotMatch(line, OWE_WORD)
  }
  const client = read('app/admin/finance/ledger/LedgerClient.tsx')
  assert.match(client, /Deduct amount due from the partner&apos;s profit share/)
  assert.match(dueLine(null), /^Nothing due$/)
  assert.match(read('app/admin/finance/ledger/page.tsx'), /dueLine\(t\.due\)/)
})
