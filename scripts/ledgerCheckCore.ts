// scripts/ledgerCheckCore.ts — the Partners' ledger check (PR-32), PURE.
//
// Shared by `npm run check:ledger` (production rows, read-only), check:counts
// (which runs the same check) and `npm run test:pr32` / `test:pr33` (the
// migrations' own imported rows, parsed from the SQL files — no database).
//
// It recomputes every total from the RAW entries with its own, deliberately
// plain arithmetic (no lib/ledgerCore helper) and fails on any difference from
// lib/ledgerCore ledgerTotals — for every month on record, every year, the
// whole span and each single day with an entry — checks that each partner's
// total is exactly due + investment, and asserts the Owner's 2026 figures
// (PR-33) over the IMPORTED entries: 2026 stays open until the Owner closes it,
// so entries added on the page later must not break the check.

import { DEFAULT_INFRA_CATEGORIES, ledgerTotals, parsePeriod, type LedgerEntry, type LedgerKind, type Party } from '../lib/ledgerCore'

/** The Owner's 2026 figures after PR-33 (the 33 PR-32 entries + 4 December
 *  entries, all imported). */
export const LEDGER_2026 = {
  entries: 37,
  spending: 283_059,
  december: 68_687,
  investment: { alee: 9_000, mohsin: 274_059 },
  share: { alee: '3.2%', mohsin: '96.8%' },
  /** Due to Alee from Mohsin: 7,000 electricity + 25,000 loan + 8,750 loan charges. */
  dueTo: { alee: 40_750, mohsin: 0 },
  total: { alee: 49_750, mohsin: 274_059 },
  transfersNet: 0,
  byCategory: [
    ['Claude', 92_400],
    ['Staff salaries', 45_000],
    ['Vercel', 33_337],
    ['Equipment', 26_500],
    ['Supabase', 26_397],
    ['Company setup', 22_200],
    ['Development', 20_000],
    ['SMS & phone', 11_225],
    ['Domain', 5_000],
    ['CapCut', 1_000],
  ] as [string, number][],
} as const

/** PR-34: Monthly infrastructure and Monthly salaries over the imported
 *  entries, with the default infrastructure ticks. avg3 = (the month + the two
 *  before, a month with no spending = 0) ÷ 3, rounded down. */
export const LEDGER_PR34 = {
  infra: {
    '2026-12': 26_687, // Claude 8,390 + Supabase 9,597 + Vercel 8,700
    '2026-11': 37_897, // Claude 14,010 + Supabase 9,800 + Vercel 13,087 + CapCut 1,000
    '2026-10': 1_225, // SMS & phone
  } as Record<string, number>,
  infraDecByCategory: [
    ['Supabase', 9_597],
    ['Vercel', 8_700],
    ['Claude', 8_390],
  ] as [string, number][],
  infraNovByCategory: [
    ['Claude', 14_010],
    ['Vercel', 13_087],
    ['Supabase', 9_800],
    ['CapCut', 1_000],
  ] as [string, number][],
  infraAvg3Dec: 21_936, // 65,809 / 3
  salaries: { '2026-12': 20_000, '2026-11': 25_000, '2026-10': 0 } as Record<string, number>,
  salariesAvg3Dec: 15_000,
} as const

/** PR-35 (Part E): a year's per-month averages divide by the months from the
 *  first month with any entry (Aug 2026), not from January. */
export const LEDGER_PR35 = {
  infraYear: 169_359,
  salariesYear: 45_000,
  avgMonths2026: 5,
  infraPerMonth2026: 33_871, // 169,359 / 5, rounded down
  salariesPerMonth2026: 9_000, // 45,000 / 5
} as const

type Plain = {
  spending: number
  byCategory: Record<string, number>
  invAlee: number
  invMohsin: number
  dueToAleeNet: number
  transfersNet: number
  business: number
  side: number
  voided: number
  infra: number
  salaries: number
}

/** Plain, independent arithmetic over the raw entries. */
function plain(entries: LedgerEntry[], from: string, to: string, infra: readonly string[]): Plain {
  const p: Plain = { spending: 0, byCategory: {}, invAlee: 0, invMohsin: 0, dueToAleeNet: 0, transfersNet: 0, business: 0, side: 0, voided: 0, infra: 0, salaries: 0 }
  for (const e of entries) {
    const inside = e.date >= from && e.date <= to
    if (e.voidedAt) {
      if (inside) p.voided++
      continue
    }
    if (inside) {
      if (e.kind === 'expense') {
        p.spending += e.amount
        p.byCategory[e.category as string] = (p.byCategory[e.category as string] ?? 0) + e.amount
        if (infra.includes(e.category as string)) p.infra += e.amount
        if (e.category === 'Staff salaries') p.salaries += e.amount
      }
      if (e.kind === 'transfer') {
        if (e.forParty === 'company') p.transfersNet += e.amount
        if (e.paidBy === 'company') p.transfersNet -= e.amount
      }
      if (e.kind === 'expense' || e.kind === 'contribution' || e.kind === 'contribution_returned') p.business++
      else p.side++
    }
    if (e.date > to) continue
    // cumulative to the end of the period
    if ((e.kind === 'expense' || e.kind === 'contribution') && e.paidBy === 'alee') p.invAlee += e.amount
    if ((e.kind === 'expense' || e.kind === 'contribution') && e.paidBy === 'mohsin') p.invMohsin += e.amount
    if (e.kind === 'contribution_returned' && e.forParty === 'alee') p.invAlee -= e.amount
    if (e.kind === 'contribution_returned' && e.forParty === 'mohsin') p.invMohsin -= e.amount
    if (e.kind === 'personal') p.dueToAleeNet += e.paidBy === 'alee' ? e.amount : -e.amount
    if (e.kind === 'repayment') p.dueToAleeNet += e.paidBy === 'mohsin' ? -e.amount : e.amount
  }
  return p
}

/** Every period the check compares: each month on record, each year, the
 *  whole span and each day with an entry. */
function periodsFor(entries: LedgerEntry[], today: string) {
  const days = [...new Set(entries.map((e) => e.date))].sort()
  if (!days.length) return [parsePeriod({}, today)]
  const first = days[0]
  const last = days[days.length - 1] > today ? days[days.length - 1] : today
  const out = [parsePeriod({ p: 'range', from: first, to: last }, today)]
  for (const y of new Set(days.map((d) => d.slice(0, 4)))) out.push(parsePeriod({ p: 'year', y }, today))
  for (const m of new Set(days.map((d) => d.slice(0, 7)))) out.push(parsePeriod({ p: 'month', m }, today))
  for (const d of days) out.push(parsePeriod({ p: 'day', d }, today))
  return out
}

/** PR-34, plain: expenses in these categories over the three calendar months
 *  ending with `to`'s month, ÷ 3 rounded down. */
/** PR-35, recomputed independently: whole months from the later of the
 *  period's first month and the first month with any non-voided entry, to the
 *  period's last month (at least 1); the per-month average only for a period
 *  longer than one month. */
function plainPerMonth(entries: LedgerEntry[], from: string, to: string, total: number): number | null {
  const ym = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1
  if (ym(to) - ym(from) < 1) return null
  const dates = entries.filter((e) => !e.voidedAt).map((e) => e.date).sort()
  const start = dates.length ? Math.max(ym(from), ym(dates[0])) : ym(from)
  const n = Math.max(1, ym(to) - start + 1)
  return Math.floor(total / n)
}

function plainAvg3(entries: LedgerEntry[], to: string, cats: (c: string) => boolean): number {
  let [y, m] = to.slice(0, 7).split('-').map(Number)
  const months: string[] = []
  for (let i = 0; i < 3; i++) {
    months.push(`${y}-${String(m).padStart(2, '0')}`)
    m--
    if (m === 0) {
      m = 12
      y--
    }
  }
  let total = 0
  for (const e of entries) if (!e.voidedAt && e.kind === 'expense' && cats(e.category as string) && months.includes(e.date.slice(0, 7))) total += e.amount
  return Math.floor(total / 3)
}

export function checkLedger(
  entries: LedgerEntry[],
  today: string,
  opts: { figures2026?: boolean; infraCategories?: readonly string[] } = {},
): { lines: string[]; failed: number } {
  const infraCats = opts.infraCategories ?? DEFAULT_INFRA_CATEGORIES
  const lines: string[] = []
  let failed = 0
  let compared = 0
  for (const period of periodsFor(entries, today)) {
    const t = ledgerTotals(entries, period, { infraCategories: infraCats })
    const p = plain(entries, period.from, period.to, infraCats)
    const lib = {
      spending: t.spending,
      byCategory: Object.fromEntries(t.byCategory.map((c) => [c.category, c.amount])),
      invAlee: t.investment.alee,
      invMohsin: t.investment.mohsin,
      dueToAleeNet: t.due ? (t.due.to === 'alee' ? t.due.amount : -t.due.amount) : 0,
      transfersNet: t.transfersNet,
      business: t.business.length,
      side: t.side.length,
      voided: t.voided.length,
    }
    const monthsTotal = t.months.reduce((s, m) => s + m.total, 0)
    const monthCells = t.months.reduce((s, m) => s + Object.values(m.byCategory).reduce((a, b) => a + b, 0), 0)
    const sorted = (o: Record<string, number>) => JSON.stringify(Object.entries(o).sort())
    // PR-33: due to each partner, and each partner's total = due + investment.
    const plainDue = { alee: Math.max(0, p.dueToAleeNet), mohsin: Math.max(0, -p.dueToAleeNet) }
    const plainInv = { alee: p.invAlee, mohsin: p.invMohsin }
    const totalsOk = (['alee', 'mohsin'] as const).every(
      (x) => t.dueTo[x] === plainDue[x] && t.partnerTotal[x] === plainDue[x] + plainInv[x] && t.partnerTotal[x] === t.dueTo[x] + t.investment[x],
    )
    const same =
      totalsOk &&
      sorted(lib.byCategory) === sorted(p.byCategory) &&
      (['spending', 'invAlee', 'invMohsin', 'dueToAleeNet', 'transfersNet', 'business', 'side', 'voided'] as const).every((k) => lib[k] === p[k]) &&
      monthsTotal === p.spending &&
      monthCells === p.spending &&
      t.investmentTotal === p.invAlee + p.invMohsin &&
      // PR-34: the two focus cards and their 3-month averages.
      t.infra.total === p.infra &&
      t.salaries.total === p.salaries &&
      t.infra.byCategory.reduce((s, c) => s + c.amount, 0) === p.infra &&
      t.salaries.entries.reduce((s, e) => s + e.amount, 0) === p.salaries &&
      t.infra.avg3 === plainAvg3(entries, period.to, (c) => infraCats.includes(c)) &&
      t.salaries.avg3 === plainAvg3(entries, period.to, (c) => c === 'Staff salaries') &&
      t.infra.perMonthAvg === plainPerMonth(entries, period.from, period.to, p.infra) &&
      t.salaries.perMonthAvg === plainPerMonth(entries, period.from, period.to, p.salaries)
    compared++
    if (!same) {
      failed++
      lines.push(`✗ ${period.label}: lib ${JSON.stringify({ ...lib, dueTo: t.dueTo, total: t.partnerTotal, infra: t.infra.total, infraAvg3: t.infra.avg3, salaries: t.salaries.total, salariesAvg3: t.salaries.avg3 })} ≠ recomputed ${JSON.stringify(p)} (month table ${monthsTotal})`)
    }
  }
  lines.push(`Recomputed ${compared} periods from ${entries.length} raw entries: ${failed ? `${failed} MISMATCH` : 'every total MATCHES (each partner total = due + investment; infrastructure and salaries with their 3-month averages)'}`)

  if (opts.figures2026 === false) return { lines, failed }
  // The Owner's 2026 figures (PR-33), over the imported entries.
  const imported = entries.filter((e) => e.imported)
  const y = ledgerTotals(imported, parsePeriod({ p: 'year', y: '2026' }, today))
  const dec = ledgerTotals(imported, parsePeriod({ p: 'month', m: '2026-12' }, today))
  const c = LEDGER_2026
  const checks: [string, unknown, unknown][] = [
    ['imported entries', imported.length, c.entries],
    ['Business spending', y.spending, c.spending],
    ['December 2026 spending', dec.spending, c.december],
    ['Alee investment', y.investment.alee, c.investment.alee],
    ['Mohsin investment', y.investment.mohsin, c.investment.mohsin],
    ['Alee share', y.share.alee, c.share.alee],
    ['Mohsin share', y.share.mohsin, c.share.mohsin],
    ['Due to Alee from Mohsin', y.dueTo.alee, c.dueTo.alee],
    ['Due to Mohsin from Alee', y.dueTo.mohsin, c.dueTo.mohsin],
    ['Alee total (due + investment)', y.partnerTotal.alee, c.total.alee],
    ['Mohsin total (due + investment)', y.partnerTotal.mohsin, c.total.mohsin],
    ['Transfers net', y.transfersNet, c.transfersNet],
    ['By category', JSON.stringify(y.byCategory.map((r) => [r.category, r.amount])), JSON.stringify(c.byCategory)],
  ]
  // PR-34 (Part E): Monthly infrastructure and Monthly salaries over the
  // imported entries with the default ticks — the Owner's later ticks or page
  // entries never break these.
  const r = LEDGER_PR34
  const mon = (m: string) => ledgerTotals(imported, parsePeriod({ p: 'month', m }, today))
  const [oct, nov] = [mon('2026-10'), mon('2026-11')]
  checks.push(
    ['Monthly infrastructure December 2026', dec.infra.total, r.infra['2026-12']],
    ['Monthly infrastructure November 2026', nov.infra.total, r.infra['2026-11']],
    ['Monthly infrastructure October 2026', oct.infra.total, r.infra['2026-10']],
    ['Infrastructure December by category', JSON.stringify(dec.infra.byCategory.map((x) => [x.category, x.amount])), JSON.stringify(r.infraDecByCategory)],
    ['Infrastructure November by category', JSON.stringify(nov.infra.byCategory.map((x) => [x.category, x.amount])), JSON.stringify(r.infraNovByCategory)],
    ['Infrastructure avg last 3 months (Dec)', dec.infra.avg3, r.infraAvg3Dec],
    ['Monthly salaries December 2026', dec.salaries.total, r.salaries['2026-12']],
    ['Monthly salaries November 2026', nov.salaries.total, r.salaries['2026-11']],
    ['Monthly salaries October 2026', oct.salaries.total, r.salaries['2026-10']],
    ['Salaries avg last 3 months (Dec)', dec.salaries.avg3, r.salariesAvg3Dec],
    ['December spending = infrastructure + salaries + Equipment 22,000', dec.spending, dec.infra.total + dec.salaries.total + 22_000],
    // PR-35: the year's per-month averages, from the first month with an entry.
    ['Infrastructure total 2026', y.infra.total, LEDGER_PR35.infraYear],
    ['Salaries total 2026', y.salaries.total, LEDGER_PR35.salariesYear],
    ['Months the 2026 averages divide by (Aug–Dec)', y.infra.avgMonths, LEDGER_PR35.avgMonths2026],
    ['Infrastructure per month 2026', y.infra.perMonthAvg, LEDGER_PR35.infraPerMonth2026],
    ['Salaries per month 2026', y.salaries.perMonthAvg, LEDGER_PR35.salariesPerMonth2026],
  )
  for (const [name, got, want] of checks) {
    const ok = got === want
    if (!ok) failed++
    lines.push(`${ok ? '✓' : '✗'} 2026 ${name}: ${typeof got === 'string' && got.startsWith('[') ? (ok ? 'as expected' : got) : String(got)}${ok ? '' : ` (expected ${String(want)})`}`)
  }
  // Every entry on record (entries added on the page count here, not above).
  const all = ledgerTotals(entries, parsePeriod({ p: 'year', y: '2026' }, today), { infraCategories: infraCats })
  const added = entries.filter((e) => !e.imported && e.date.startsWith('2026-')).length
  lines.push(
    `  2026 with every entry on record (${added} added on the page): spending ${all.spending} · Alee ${all.investment.alee} (${all.share.alee}) due ${all.dueTo.alee} total ${all.partnerTotal.alee} · Mohsin ${all.investment.mohsin} (${all.share.mohsin}) due ${all.dueTo.mohsin} total ${all.partnerTotal.mohsin}`,
  )
  const decAll = ledgerTotals(entries, parsePeriod({ p: 'month', m: '2026-12' }, today), { infraCategories: infraCats })
  lines.push(
    `  December 2026 with every entry and the stored ticks (${infraCats.join(', ')}): infrastructure ${decAll.infra.total} (avg 3 months ${decAll.infra.avg3}) · salaries ${decAll.salaries.total} (avg 3 months ${decAll.salaries.avg3})`,
  )
  return { lines, failed }
}

// ------------------------------------------------------------------ the migration's rows

const KINDS = new Set<LedgerKind>(['expense', 'contribution', 'contribution_returned', 'personal', 'repayment', 'transfer'])

/** The imported rows exactly as a migration inserts them (no database) —
 *  migration 255 (33 rows) and 256 (the 4 December rows). */
export function seedEntriesFromSql(sql: string): LedgerEntry[] {
  // (seed_key, date, month_only, kind, category|null, paid_by, for_party|null, amount, 'detail', 'note'|null
  const re =
    /\('(2026-\d{2})',\s*date '(\d{4}-\d{2}-\d{2})',\s*(true|false),\s*'([a-z_]+)',\s*(?:'([^']+)'|null),\s*'([a-z]+)',\s*(?:'([a-z]+)'|null),\s*(\d+),\s*'((?:[^']|'')*)'/g
  const out: LedgerEntry[] = []
  for (const m of sql.matchAll(re)) {
    const [, key, date, mo, kind, cat, by, forP, amt, detail] = m
    const g = { key, date, mo, kind, cat, by, for: forP, amt, detail } as Record<string, string | undefined>
    if (!KINDS.has(g.kind as LedgerKind)) throw new Error(`unknown kind ${g.kind}`)
    out.push({
      id: g.key as string,
      date: g.date as string,
      monthOnly: g.mo === 'true',
      amount: Number(g.amt),
      kind: g.kind as LedgerKind,
      category: g.cat ?? null,
      paidBy: g.by as Party,
      forParty: (g.for as Party | undefined) ?? null,
      detail: (g.detail as string).replace(/''/g, "'"),
      note: null,
      hasReceipt: false,
      imported: true,
      voidedAt: null,
      voidReason: null,
      createdAt: '2026-12-18T00:00:00Z',
    })
  }
  return out
}
