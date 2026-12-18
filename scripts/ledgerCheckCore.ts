// scripts/ledgerCheckCore.ts — the Partners' ledger check (PR-32), PURE.
//
// Shared by `npm run check:ledger` (production rows, read-only), check:counts
// (which runs the same check) and `npm run test:pr32` (the migration's own
// 2026 rows, parsed from the SQL file — no database).
//
// It recomputes every total from the RAW entries with its own, deliberately
// plain arithmetic (no lib/ledgerCore helper) and fails on any difference from
// lib/ledgerCore ledgerTotals — for every month on record, every year, the
// whole span and each single day with an entry — and asserts the Owner's 2026
// closing figures.

import { ledgerTotals, parsePeriod, type LedgerEntry, type LedgerKind, type Party } from '../lib/ledgerCore'

/** The Owner's 2026 closing figures (PR-32 Part E). */
export const CLOSING_2026 = {
  spending: 280_259,
  investment: { alee: 29_000, mohsin: 251_259 },
  share: { alee: '10.3%', mohsin: '89.7%' },
  owed: { debtor: 'mohsin', creditor: 'alee', amount: 32_000 },
  transfersNet: 0,
  byCategory: [
    ['Claude', 89_600],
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
  entries: 33,
} as const

type Plain = {
  spending: number
  byCategory: Record<string, number>
  invAlee: number
  invMohsin: number
  owedMohsinToAlee: number
  transfersNet: number
  business: number
  side: number
  voided: number
}

/** Plain, independent arithmetic over the raw entries. */
function plain(entries: LedgerEntry[], from: string, to: string): Plain {
  const p: Plain = { spending: 0, byCategory: {}, invAlee: 0, invMohsin: 0, owedMohsinToAlee: 0, transfersNet: 0, business: 0, side: 0, voided: 0 }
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
    if (e.kind === 'personal') p.owedMohsinToAlee += e.paidBy === 'alee' ? e.amount : -e.amount
    if (e.kind === 'repayment') p.owedMohsinToAlee += e.paidBy === 'mohsin' ? -e.amount : e.amount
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

export function checkLedger(entries: LedgerEntry[], today: string, opts: { closing2026?: boolean } = {}): { lines: string[]; failed: number } {
  const lines: string[] = []
  let failed = 0
  let compared = 0
  for (const period of periodsFor(entries, today)) {
    const t = ledgerTotals(entries, period)
    const p = plain(entries, period.from, period.to)
    const lib = {
      spending: t.spending,
      byCategory: Object.fromEntries(t.byCategory.map((c) => [c.category, c.amount])),
      invAlee: t.investment.alee,
      invMohsin: t.investment.mohsin,
      owedMohsinToAlee: t.owed ? (t.owed.debtor === 'mohsin' ? t.owed.amount : -t.owed.amount) : 0,
      transfersNet: t.transfersNet,
      business: t.business.length,
      side: t.side.length,
      voided: t.voided.length,
    }
    const monthsTotal = t.months.reduce((s, m) => s + m.total, 0)
    const monthCells = t.months.reduce((s, m) => s + Object.values(m.byCategory).reduce((a, b) => a + b, 0), 0)
    const sorted = (o: Record<string, number>) => JSON.stringify(Object.entries(o).sort())
    const same =
      sorted(lib.byCategory) === sorted(p.byCategory) &&
      (['spending', 'invAlee', 'invMohsin', 'owedMohsinToAlee', 'transfersNet', 'business', 'side', 'voided'] as const).every((k) => lib[k] === p[k]) &&
      monthsTotal === p.spending &&
      monthCells === p.spending &&
      t.investmentTotal === p.invAlee + p.invMohsin
    compared++
    if (!same) {
      failed++
      lines.push(`✗ ${period.label}: lib ${JSON.stringify(lib)} ≠ recomputed ${JSON.stringify(p)} (month table ${monthsTotal})`)
    }
  }
  lines.push(`Recomputed ${compared} periods from ${entries.length} raw entries: ${failed ? `${failed} MISMATCH` : 'every total MATCHES'}`)

  if (opts.closing2026 === false) return { lines, failed }
  // The 2026 closing figures (the Owner's numbers).
  const y = ledgerTotals(entries, parsePeriod({ p: 'year', y: '2026' }, today))
  const c = CLOSING_2026
  const n2026 = entries.filter((e) => e.date < '2027-01-01').length
  const checks: [string, unknown, unknown][] = [
    ['2026 entries', n2026, c.entries],
    ['Business spending', y.spending, c.spending],
    ['Alee investment', y.investment.alee, c.investment.alee],
    ['Mohsin investment', y.investment.mohsin, c.investment.mohsin],
    ['Alee share', y.share.alee, c.share.alee],
    ['Mohsin share', y.share.mohsin, c.share.mohsin],
    ['Owed', y.owed ? `${y.owed.debtor}→${y.owed.creditor} ${y.owed.amount}` : 'none', `${c.owed.debtor}→${c.owed.creditor} ${c.owed.amount}`],
    ['Transfers net', y.transfersNet, c.transfersNet],
    ['By category', JSON.stringify(y.byCategory.map((r) => [r.category, r.amount])), JSON.stringify(c.byCategory)],
  ]
  for (const [name, got, want] of checks) {
    const ok = got === want
    if (!ok) failed++
    lines.push(`${ok ? '✓' : '✗'} 2026 ${name}: ${typeof got === 'string' && got.startsWith('[') ? (ok ? 'as expected' : got) : String(got)}${ok ? '' : ` (expected ${String(want)})`}`)
  }
  return { lines, failed }
}

// ------------------------------------------------------------------ the migration's rows

const KINDS = new Set<LedgerKind>(['expense', 'contribution', 'contribution_returned', 'personal', 'repayment', 'transfer'])

/** The 2026 rows exactly as migration 255 inserts them (no database). */
export function seedEntriesFromSql(sql: string): LedgerEntry[] {
  // (seed_key, date, month_only, kind, category|null, paid_by, for_party|null, amount, 'detail'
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
      voidedAt: null,
      voidReason: null,
      createdAt: '2026-12-18T00:00:00Z',
    })
  }
  return out
}
