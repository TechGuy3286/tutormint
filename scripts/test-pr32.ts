// npm run test:pr32 — PR-32 (owner, 18 Dec 2026): the Owner-only Partners'
// ledger (entries, totals, lock, profit split, CSV), its access in the nav,
// page, routes, Audit and database, and the Tuition postings title fix.
// Updated for PR-33: 2026 is open until the Owner closes it (closed years), and
// "due" wording replaces the PR-32 wording.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

import {
  DEFAULT_CATEGORIES,
  DEFAULT_SETTINGS,
  dueLine,
  entryChanges,
  entryDateLabel,
  entryProblem,
  ledgerCsv,
  ledgerFileName,
  ledgerTotals,
  monthGroups,
  parsePeriod,
  pct,
  periodQuery,
  profitSplit,
  rs,
  settingsProblem,
  type EntryInput,
  type LedgerEntry,
} from '../lib/ledgerCore'
import { countedRevenueBetween, type FinancePayment } from '../lib/financeCore'
import { OWNER_ONLY_SCREENS, SCREEN_ACCESS, screenOpenFor, type AdminRole } from '../lib/adminAccessCore'
import { adminTrail, NAV_GROUPS } from '../lib/adminNav'
import { checkLedger, seedEntriesFromSql } from './ledgerCheckCore'

const root = join(__dirname, '..')
const read = (p: string) => readFileSync(join(root, p), 'utf8')
const SQL = read('supabase/migrations/255_pr32_partners_ledger.sql')
const seed = seedEntriesFromSql(SQL)
const CATS = new Set<string>(DEFAULT_CATEGORIES)

let n = 0
const e = (x: Partial<LedgerEntry>): LedgerEntry => ({
  id: `t${++n}`,
  date: '2027-01-05',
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
  createdAt: '2027-01-05T00:00:00Z',
  ...x,
})

// ------------------------------------------------------------------ Part E: the 2026 history

test('E: migration 255 carries 33 entries, month-only on the 1st, and gives the PR-32 2026 figures', () => {
  assert.equal(seed.length, 33)
  for (const r of seed) {
    assert.ok(r.date < '2027-01-01', r.detail)
    if (r.monthOnly) assert.match(r.date, /-01$/)
    assert.equal(entryProblem({ ...r, date: '2027-01-02' }, CATS, []), null, `shape of ${r.detail}`)
  }
  assert.equal(seed.filter((r) => r.monthOnly).length, 10)
  const chk = checkLedger(seed, '2026-12-18', { figures2026: false })
  assert.equal(chk.failed, 0, chk.lines.join('\n'))
  const y = ledgerTotals(seed, parsePeriod({ p: 'year', y: '2026' }, '2026-12-18'))
  assert.equal(y.spending, 280_259)
  assert.deepEqual(y.investment, { alee: 29_000, mohsin: 251_259 })
  assert.deepEqual(y.share, { alee: '10.3%', mohsin: '89.7%' })
  assert.equal(dueLine(y.due), 'Due to Alee from Mohsin: Rs 32,000')
  assert.equal(y.transfersNet, 0)
  assert.equal(y.byCategory.find((c) => c.category === 'CapCut')?.share, '<1%')
  // Personal amounts and transfers sit in their own section.
  assert.equal(y.side.length, 4)
  assert.ok(y.business.every((b) => ['expense', 'contribution', 'contribution_returned'].includes(b.kind)))
})

test('E: migration 255 locked 2026 and never deletes (database triggers), and is re-runnable', () => {
  assert.match(SQL, /new\.entry_date < date '2027-01-01'/)
  assert.match(SQL, /old\.entry_date < date '2027-01-01' or new\.entry_date < date '2027-01-01'/)
  assert.match(SQL, /never deleted/)
  assert.match(SQL, /on conflict \(seed_key\) do nothing/)
  assert.doesNotMatch(SQL, /\bbegin;|\bcommit;/i)
})

test('E: the month table and balances carry 2026 into 2027', () => {
  const jan = ledgerTotals([...seed, e({ date: '2027-01-03', amount: 5000, paidBy: 'mohsin', category: 'Claude' })], parsePeriod({ p: 'month', m: '2027-01' }, '2027-01-10'))
  assert.equal(jan.spending, 5000)
  assert.equal(jan.investment.mohsin, 256_259) // carried forward + this month
  assert.equal(jan.investment.alee, 29_000)
  assert.deepEqual(jan.periodInvestment, { alee: 0, mohsin: 5000 })
  assert.equal(dueLine(jan.due), 'Due to Alee from Mohsin: Rs 32,000')
  assert.equal(jan.periodDueNet, 0)
})

// ------------------------------------------------------------------ Part B: entries

test('B: entry rules — amounts positive whole rupees, closed years refused, each type its shape', () => {
  const ok: EntryInput = { date: '2027-01-02', amount: 500, kind: 'expense', category: 'Vercel', paidBy: 'company', forParty: null, detail: 'Vercel', note: null }
  assert.equal(entryProblem(ok, CATS, []), null)
  assert.equal(entryProblem({ ...ok, date: '2026-12-31' }, CATS, []), null, '2026 is open until the Owner closes it (PR-33)')
  assert.match(entryProblem({ ...ok, date: '2026-12-31' }, CATS, [2026]) ?? '', /2026 is closed/)
  assert.match(entryProblem({ ...ok, date: '2025-06-01' }, CATS, []) ?? '', /2025 is closed/)
  assert.ok(entryProblem({ ...ok, amount: 0 }, CATS, []))
  assert.ok(entryProblem({ ...ok, amount: -5 }, CATS, []))
  assert.ok(entryProblem({ ...ok, amount: 10.5 }, CATS, []))
  assert.ok(entryProblem({ ...ok, category: null }, CATS, []), 'expense needs a category')
  assert.ok(entryProblem({ ...ok, category: 'Made up' }, CATS, []))
  assert.equal(entryProblem({ ...ok, kind: 'contribution', category: null, paidBy: 'mohsin' }, CATS, []), null)
  assert.ok(entryProblem({ ...ok, kind: 'contribution', category: null, paidBy: 'company' }, CATS, []))
  assert.equal(entryProblem({ ...ok, kind: 'contribution_returned', category: null, paidBy: 'company', forParty: 'alee' }, CATS, []), null)
  assert.equal(entryProblem({ ...ok, kind: 'personal', category: null, paidBy: 'alee', forParty: 'mohsin' }, CATS, []), null)
  assert.ok(entryProblem({ ...ok, kind: 'personal', category: null, paidBy: 'alee', forParty: 'alee' }, CATS, []))
  assert.equal(entryProblem({ ...ok, kind: 'repayment', category: null, paidBy: 'mohsin', forParty: 'alee' }, CATS, []), null)
  assert.equal(entryProblem({ ...ok, kind: 'transfer', category: null, paidBy: 'alee', forParty: 'company' }, CATS, []), null)
  assert.ok(entryProblem({ ...ok, kind: 'transfer', category: null, paidBy: 'alee', forParty: 'mohsin' }, CATS, []))
  assert.deepEqual(DEFAULT_CATEGORIES, ['Claude', 'Staff salaries', 'Vercel', 'Supabase', 'Company setup', 'Development', 'SMS & phone', 'Domain', 'Equipment', 'CapCut', 'Email (Resend)', 'Other'])
  for (const c of DEFAULT_CATEGORIES) assert.ok(SQL.includes(`('${c.replace(/'/g, "''")}',`), c)
})

test('B: the Audit line carries old → new for changed fields only', () => {
  const a: EntryInput = { date: '2027-01-02', amount: 500, kind: 'expense', category: 'Vercel', paidBy: 'alee', forParty: null, detail: 'Vercel', note: null }
  assert.deepEqual(entryChanges(a, { ...a, amount: 700 }), { amount: { from: 500, to: 700 } })
  assert.deepEqual(entryChanges(a, a), {})
})

test('B: a voided entry stays listed and leaves every total; repayments lower the amount due', () => {
  const list = [
    e({ amount: 1000, paidBy: 'alee' }),
    e({ amount: 9999, paidBy: 'alee', voidedAt: '2027-01-06T00:00:00Z', voidReason: 'typed twice' }),
    e({ kind: 'personal', category: null, paidBy: 'alee', forParty: 'mohsin', amount: 3000 }),
    e({ kind: 'repayment', category: null, paidBy: 'mohsin', forParty: 'alee', amount: 1000 }),
    e({ kind: 'transfer', category: null, paidBy: 'company', forParty: 'mohsin', amount: 400 }),
  ]
  const t = ledgerTotals(list, parsePeriod({ p: 'month', m: '2027-01' }, '2027-01-10'))
  assert.equal(t.spending, 1000)
  assert.equal(t.voided.length, 1)
  assert.equal(dueLine(t.due), 'Due to Alee from Mohsin: Rs 2,000')
  assert.equal(t.transfersNet, -400)
  assert.equal(t.investment.alee, 1000) // a transfer is never investment
  assert.equal(checkLedger(list, '2027-01-10', { figures2026: false }).failed, 0)
  const reverse = ledgerTotals([e({ kind: 'personal', category: null, paidBy: 'mohsin', forParty: 'alee', amount: 50 })], parsePeriod({}, '2027-01-10'))
  assert.equal(dueLine(reverse.due), 'Due to Mohsin from Alee: Rs 50')
  assert.equal(dueLine(ledgerTotals([], parsePeriod({}, '2027-01-10')).due), 'Nothing due')
})

// ------------------------------------------------------------------ Part C: periods and words

test('C: periods — day, month (default current), range (swapped if backwards), year; file names', () => {
  assert.deepEqual(parsePeriod({}, '2027-03-14'), { kind: 'month', from: '2027-03-01', to: '2027-03-31', label: 'March 2027', fileKey: '2027-03' })
  assert.equal(parsePeriod({ p: 'month', m: '2028-02' }, '2027-03-14').to, '2028-02-29')
  assert.equal(parsePeriod({ p: 'day', d: '2027-01-05' }, 'x').label, '5 Jan 2027')
  const r = parsePeriod({ p: 'range', from: '2027-02-10', to: '2027-01-01' }, 'x')
  assert.deepEqual([r.from, r.to], ['2027-01-01', '2027-02-10'])
  assert.equal(parsePeriod({ p: 'year', y: '2026' }, 'x').label, 'Year 2026')
  assert.equal(parsePeriod({ p: 'day', d: '2027-02-30' }, '2027-03-14').kind, 'month', 'an impossible day falls back to the month')
  for (const p of [parsePeriod({}, '2027-01-02'), parsePeriod({ p: 'year', y: '2026' }, 'x'), r, parsePeriod({ p: 'day', d: '2027-01-05' }, 'x')]) {
    assert.deepEqual(parsePeriod(Object.fromEntries(new URLSearchParams(periodQuery(p))), 'zzzz-zz-zz'), p)
  }
  assert.equal(ledgerFileName(parsePeriod({ p: 'month', m: '2027-01' }, 'x'), 'pdf'), 'TutorMint-Ledger-2027-01.pdf')
  assert.equal(ledgerFileName(parsePeriod({ p: 'year', y: '2026' }, 'x'), 'csv'), 'TutorMint-Ledger-2026.csv')
  assert.equal(rs(10000), 'Rs 10,000')
  assert.equal(rs(280259), 'Rs 280,259')
  assert.equal(pct(0.5, 100), '<1%')
  assert.equal(pct(50, 100), '50%')
  assert.equal(pct(1, 0), '—')
  assert.equal(entryDateLabel({ date: '2026-08-01', monthOnly: true }), 'Aug 2026')
  assert.equal(entryDateLabel({ date: '2026-09-08', monthOnly: false }), '8 Sep 2026')
})

test('C: month-by-month rows add up; month subtotals for the PDF', () => {
  const t = ledgerTotals(seed, parsePeriod({ p: 'year', y: '2026' }, 'x'))
  assert.equal(t.months.length, 12)
  assert.equal(t.months.reduce((s, m) => s + m.total, 0), 280_259)
  const aug = t.months.find((m) => m.month === '2026-08')
  assert.equal(aug?.total, 5000 + 13000 + 20000 + 7000 + 1500 + 70000 + 6000 + 2500)
  const g = monthGroups(t.business)
  assert.deepEqual(g.map((x) => x.month), ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12'])
})

test('C: CSV — same columns, sections, no formula injection, voided in their own section', () => {
  const t = ledgerTotals([...seed, e({ date: '2026-12-31', detail: '=HYPERLINK("x")', voidedAt: '2027-01-01T00:00:00Z', voidReason: 'wrong' })], parsePeriod({ p: 'year', y: '2026' }, 'x'))
  const csv = ledgerCsv(t)
  const lines = csv.replace(/^﻿/, '').trim().split('\r\n')
  assert.equal(lines[0], 'Section,Date,Detail,Type,Category,Paid by,For,Amount (Rs),Note,Receipt,Status,Void reason')
  assert.equal(lines.length, 1 + 7 + 4 + 33 + 1) // header, PR-33 summary rows, PR-34 infrastructure/salaries rows, entries, voided
  assert.ok(lines.some((l) => l.startsWith('Business,2026-08 (month only),Domain + hosting,Business expense,Domain,Rai Mohsin Raza,,5000')))
  assert.ok(lines.some((l) => l.startsWith('Personal & transfers,2026-09-17,Faysal Bank initial deposit,Transfer,,Alee Sabeer,Company account,15000')))
  assert.ok(lines.some((l) => l.startsWith(`Voided,2026-12-31,"'=HYPERLINK(""x"")"`)))
})

// ------------------------------------------------------------------ Part D: profit split

test('D: the split is off by default; a loss pays no share; deduct-due lowers the share of the partner it is due from', () => {
  assert.deepEqual(DEFAULT_SETTINGS, { splitOn: false, aleePct: 50, mohsinPct: 50, deductDue: false })
  assert.equal(settingsProblem({ ...DEFAULT_SETTINGS, aleePct: 60 }), 'The two shares must add up to 100.')
  assert.equal(settingsProblem({ ...DEFAULT_SETTINGS, aleePct: 60, mohsinPct: 40 }), null)
  const due = { from: 'mohsin' as const, to: 'alee' as const, amount: 32_000 }
  const loss = profitSplit({ earned: 10_000, expenses: 25_000, settings: { ...DEFAULT_SETTINGS, splitOn: true }, due })
  assert.equal(loss.loss, true)
  assert.equal(loss.profit, -15_000)
  assert.deepEqual([loss.shares.alee.share, loss.shares.mohsin.share], [0, 0])
  const win = profitSplit({ earned: 101_001, expenses: 1_000, settings: { splitOn: true, aleePct: 50, mohsinPct: 50, deductDue: true }, due })
  assert.equal(win.profit, 100_001)
  assert.equal(win.shares.alee.share + win.shares.mohsin.share, 100_001)
  assert.equal(win.shares.mohsin.dueDeducted, 32_000)
  assert.equal(win.shares.mohsin.afterDue, win.shares.mohsin.share - 32_000)
  assert.equal(win.shares.alee.dueDeducted, 0)
  const small = profitSplit({ earned: 21_000, expenses: 1_000, settings: { splitOn: true, aleePct: 50, mohsinPct: 50, deductDue: true }, due })
  assert.deepEqual([small.shares.mohsin.share, small.shares.mohsin.afterDue], [10_000, 0])
})

test('D: money earned is the Finance counted rule (approved, never refunded, by approval day in PKT)', () => {
  const p = (x: Partial<FinancePayment>): FinancePayment => ({ id: String(++n), ref: null, userId: 'u', planCode: 'verified', audience: 'tutor', amountPkr: 199, refundedAmountPkr: null, refundedAt: null, approvedAt: '2027-01-05T10:00:00Z', provider: 'manual', method: 'Bank transfer', note: null, ...x })
  const pays = [p({}), p({ refundedAt: '2027-01-06T00:00:00Z' }), p({ userId: null }), p({ approvedAt: '2027-01-31T20:00:00Z' }) /* 1 Feb PKT */]
  assert.equal(countedRevenueBetween(pays, '2027-01-01', '2027-01-31'), 199)
  assert.equal(countedRevenueBetween(pays, '2027-02-01', '2027-02-01'), 199)
  assert.match(read('lib/counts.ts'), /export async function revenueFor[\s\S]*countedRevenueBetween\(await loadFinancePayments\(\)/)
  assert.match(read('lib/ledgerReport.ts'), /revenueFor\(period\.from, period\.to\)/)
  assert.match(read('scripts/check-counts.ts'), /runLedgerCheck\(\)/)
})

// ------------------------------------------------------------------ Part A: access

const ROLES: AdminRole[] = ['partner', 'admin', 'supervisor', 'operations', 'tuitions_staff', 'backend_support']

test('A: Owner only — nav, page, every route, Audit lines and the database', () => {
  assert.ok(OWNER_ONLY_SCREENS.has('partnersLedger'))
  assert.equal(screenOpenFor('owner', 'partnersLedger', SCREEN_ACCESS.partnersLedger), true)
  for (const r of ROLES) assert.equal(screenOpenFor(r, 'partnersLedger', SCREEN_ACCESS.partnersLedger), false, r)
  const item = NAV_GROUPS.flatMap((s) => s.items).find((i) => i.href === '/admin/finance/ledger')
  assert.equal(item?.label, "Partners' ledger")
  assert.equal(item?.screen, 'partnersLedger')
  const market = NAV_GROUPS.find((s) => s.title === 'Marketplace')
  const hrefs = market?.items.map((i) => i.href) ?? []
  assert.equal(hrefs.indexOf('/admin/finance/ledger'), hrefs.indexOf('/admin/finance') + 1, 'right under Finance')

  assert.match(read('app/admin/finance/ledger/page.tsx'), /await requireOwnerOnly\(\)/)
  const walk = (d: string): string[] => readdirSync(join(root, d)).flatMap((f) => (statSync(join(root, d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]))
  const routes = walk('app/api/admin/ledger').filter((f) => /route\.tsx?$/.test(f))
  assert.ok(routes.length >= 7, String(routes.length))
  for (const r of routes) {
    const src = read(r)
    const handlers = src.match(/export async function (GET|POST|PATCH|PUT|DELETE)/g) ?? []
    const gates = src.match(/await gateLedger\(await checkAdminRole\(\.\.\.SCREEN_ACCESS\.partnersLedger\), /g) ?? []
    assert.equal(gates.length, handlers.length, `${r}: every handler calls gateLedger(checkAdminRole(partnersLedger)) first`)
  }
  assert.match(read('lib/ledgerReport.ts'), /if \(!gate\.ok\)[\s\S]*refuseUnlessOwner\(gate\.actor, what\)/)

  assert.match(read('lib/auditFeed.ts'), /if \(!ownerView\) query = query\.not\('action', 'like', `\$\{OWNER_ONLY_AUDIT_FAMILY\}\.%`\)/)
  assert.match(read('app/admin/audit/page.tsx'), /ownerView = viewer\.adminRole === 'owner'/)
  assert.match(read('app/api/admin/audit/route.ts'), /ownerView: gate\.actor\.adminRole === 'owner'/)
  assert.match(SQL, /as restrictive for select to authenticated, anon\s+using \(action not like 'ledger\.%' or public\.is_admin_with\(array\['owner'\]\)\)/)
  for (const t of ['partner_ledger_entries', 'partner_ledger_categories', 'partner_ledger_settings']) {
    assert.match(SQL, new RegExp(`alter table public\\.${t} enable row level security`))
    assert.match(SQL, new RegExp(`revoke insert, update, delete, truncate on public\\.${t} from anon, authenticated`))
    assert.match(read('scripts/rls-audit.ts'), new RegExp(`${t}:`))
  }
  assert.match(SQL, /'ledger-receipts', 'ledger-receipts', false/)
})

test('B6: never log a receipt’s contents or an account/card number', () => {
  const src = read('lib/ledger.ts')
  assert.doesNotMatch(src, /console\.(log|info|warn|error)/)
  assert.match(src, /receipt: before\.receiptPath \? 'replaced' : 'attached'/)
})

// ------------------------------------------------------------------ Part G

test('G: Settings → Tuition postings reads "Tuition postings" in the title and the breadcrumb', () => {
  const { crumbs, title } = adminTrail('/admin/settings/tuitions')
  assert.equal(title, 'Tuition postings')
  assert.deepEqual(crumbs.map((c) => c.label), ['Admin', 'Settings', 'Tuition postings'])
  assert.equal(adminTrail('/admin/finance/ledger').title, "Partners' ledger")
})
