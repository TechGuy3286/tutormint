// lib/ledgerCore.ts — Partners' ledger (PR-32), the PURE half.
//
// STRICTLY THE OWNER'S: every caller is behind requireOwnerOnly /
// refuseUnlessOwner (SCREEN_ACCESS.partnersLedger, OWNER_ONLY_SCREENS).
//
// ONE place for every ledger total — the page, the PDF, the CSV and
// `npm run check:ledger` all read ledgerTotals() / profitSplit() here. No I/O.
//
// Rules (owner, 18 Dec 2026):
//   • amounts are whole rupees, always positive; the TYPE decides the direction;
//   • a voided entry stays on record (struck through) and leaves every total;
//   • business spending = the period's expenses;
//   • a partner's investment = business expenses they paid + their
//     contributions − contributions returned to them, CUMULATIVE from the first
//     entry to the end of the chosen period; share % = their investment over
//     both partners' investment;
//   • owed = personal amounts − repayments, per partner, netted to one figure,
//     cumulative to the end of the period;
//   • transfers (company account ↔ a partner) count in neither investment nor
//     expenses;
//   • everything dated before 1 Jan 2027 is locked (also in the database).

export const LEDGER_OPEN_FROM = '2027-01-01'

export type Partner = 'alee' | 'mohsin'
export type Party = Partner | 'company'
export type LedgerKind = 'expense' | 'contribution' | 'contribution_returned' | 'personal' | 'repayment' | 'transfer'

export const PARTNERS: readonly Partner[] = ['alee', 'mohsin']
export const PARTIES: readonly Party[] = ['alee', 'mohsin', 'company']
export const LEDGER_KINDS: readonly LedgerKind[] = ['expense', 'contribution', 'contribution_returned', 'personal', 'repayment', 'transfer']

export const PARTY_NAME: Record<Party, string> = { alee: 'Alee Sabeer', mohsin: 'Rai Mohsin Raza', company: 'Company account' }
export const PARTY_SHORT: Record<Party, string> = { alee: 'Alee', mohsin: 'Mohsin', company: 'Company account' }

export const KIND_LABEL: Record<LedgerKind, string> = {
  expense: 'Business expense',
  contribution: 'Partner contribution',
  contribution_returned: 'Contribution returned',
  personal: 'Personal amount',
  repayment: 'Repayment',
  transfer: 'Transfer',
}

/** Business entries (the main list); the rest sit in their own section. */
export const BUSINESS_KINDS: ReadonlySet<LedgerKind> = new Set(['expense', 'contribution', 'contribution_returned'])

export const DEFAULT_CATEGORIES = [
  'Claude', 'Staff salaries', 'Vercel', 'Supabase', 'Company setup', 'Development',
  'SMS & phone', 'Domain', 'Equipment', 'CapCut', 'Email (Resend)', 'Other',
] as const

export const MAX_ENTRY_PKR = 100_000_000

export type LedgerEntry = {
  id: string
  /** YYYY-MM-DD (a date, no time). */
  date: string
  /** Only the month is known: the date is the 1st, shown as "Aug 2026". */
  monthOnly: boolean
  amount: number
  kind: LedgerKind
  category: string | null
  paidBy: Party
  forParty: Party | null
  detail: string
  note: string | null
  hasReceipt: boolean
  voidedAt: string | null
  voidReason: string | null
  createdAt: string
}

export type LedgerSettings = { splitOn: boolean; aleePct: number; mohsinPct: number; deductOwed: boolean }
export const DEFAULT_SETTINGS: LedgerSettings = { splitOn: false, aleePct: 50, mohsinPct: 50, deductOwed: false }

// ------------------------------------------------------------------ words

/** "Rs 10,000" — whole rupees, Western grouping. */
export function rs(n: number): string {
  const v = Math.round(n)
  return `${v < 0 ? '−' : ''}Rs ${Math.abs(v).toLocaleString('en-US')}`
}

/** "10.3%", "50%", "<1%" (above 0, below 1), "—" when there is no whole. */
export function pct(part: number, whole: number): string {
  if (!(whole > 0)) return '—'
  const v = (part / whole) * 100
  if (v > 0 && v < 1) return '<1%'
  return `${v.toFixed(1).replace(/\.0$/, '')}%`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** "8 Sep 2026", or "Aug 2026" for a month-only entry. */
export function entryDateLabel(e: Pick<LedgerEntry, 'date' | 'monthOnly'>): string {
  const [y, m, d] = e.date.split('-').map(Number)
  return e.monthOnly ? `${MONTHS[m - 1]} ${y}` : `${d} ${MONTHS[m - 1]} ${y}`
}

export function dayLabel(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return `${d} ${MONTHS[m - 1]} ${y}`
}

export function monthLabel(ym: string, long = true): string {
  const [y, m] = ym.split('-').map(Number)
  return `${(long ? MONTHS_LONG : MONTHS)[m - 1]} ${y}`
}

/** Who/what an entry is between, in words: "Alee for Mohsin", "Company account → Alee". */
export function partiesLine(e: Pick<LedgerEntry, 'kind' | 'paidBy' | 'forParty'>): string {
  const by = PARTY_SHORT[e.paidBy]
  const to = e.forParty ? PARTY_SHORT[e.forParty] : ''
  switch (e.kind) {
    case 'personal':
      return `${by} paid for ${to}`
    case 'repayment':
      return `${by} repaid ${to}`
    case 'transfer':
      return `${by} → ${to}`
    case 'contribution_returned':
      return `Returned to ${to}`
    default:
      return by
  }
}

export const isLocked = (date: string): boolean => date < LEDGER_OPEN_FROM

// ------------------------------------------------------------------ validation

export type EntryInput = {
  date: string
  amount: number
  kind: LedgerKind
  category: string | null
  paidBy: Party
  forParty: Party | null
  detail: string
  note: string | null
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

export function validDay(s: string): boolean {
  if (!ISO_DAY.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/** Why an entry cannot be saved, in plain words; null when it is fine. The
 *  database checks the same shape (partner_ledger_kind_shape) and the lock. */
export function entryProblem(e: EntryInput, categories: ReadonlySet<string>): string | null {
  if (!validDay(e.date)) return 'Choose a date.'
  if (isLocked(e.date)) return 'Entries before 1 January 2027 are locked. New entries start on 1 January 2027.'
  if (!Number.isInteger(e.amount) || e.amount <= 0) return 'Enter the amount in whole rupees, more than 0.'
  if (e.amount > MAX_ENTRY_PKR) return 'That amount is too large. Check the number.'
  if (!LEDGER_KINDS.includes(e.kind)) return 'Choose the type of entry.'
  if (!PARTIES.includes(e.paidBy)) return 'Choose who paid.'
  const detail = e.detail.trim()
  if (detail.length < 1) return 'Write what the entry is for.'
  if (detail.length > 200) return 'Keep the detail under 200 characters.'
  if (e.note && e.note.length > 600) return 'Keep the note under 600 characters.'
  const isPartner = (p: Party | null): p is Partner => p === 'alee' || p === 'mohsin'
  switch (e.kind) {
    case 'expense':
      if (!e.category || !categories.has(e.category)) return 'Choose a category for a business expense.'
      if (e.forParty) return 'A business expense is not for a partner.'
      return null
    case 'contribution':
      if (!isPartner(e.paidBy)) return 'A contribution is paid by a partner.'
      if (e.category || e.forParty) return 'A contribution has no category or other partner.'
      return null
    case 'contribution_returned':
      if (e.paidBy !== 'company') return 'A returned contribution is paid from the company account.'
      if (!isPartner(e.forParty)) return 'Choose the partner the contribution was returned to.'
      if (e.category) return 'A returned contribution has no category.'
      return null
    case 'personal':
    case 'repayment':
      if (!isPartner(e.paidBy) || !isPartner(e.forParty) || e.paidBy === e.forParty) {
        return e.kind === 'personal' ? 'A personal amount is paid by one partner for the other.' : 'A repayment is paid by one partner to the other.'
      }
      if (e.category) return 'This type has no category.'
      return null
    case 'transfer':
      if (!e.forParty || e.forParty === e.paidBy || (e.paidBy !== 'company' && e.forParty !== 'company')) {
        return 'A transfer moves money between the company account and a partner.'
      }
      if (e.category) return 'A transfer has no category.'
      return null
  }
}

/** Old → new for the Audit line: only the fields that changed, never a receipt. */
export function entryChanges(before: EntryInput, after: EntryInput): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {}
  for (const k of ['date', 'amount', 'kind', 'category', 'paidBy', 'forParty', 'detail', 'note'] as const) {
    const a = before[k] ?? null
    const b = after[k] ?? null
    if (a !== b) out[k] = { from: a, to: b }
  }
  return out
}

// ------------------------------------------------------------------ periods

export type PeriodKind = 'day' | 'month' | 'range' | 'year'
export type LedgerPeriod = { kind: PeriodKind; from: string; to: string; label: string; fileKey: string }

function lastDayOfMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}

/** The chosen period from the address (?p=day&d= · ?p=month&m= · ?p=year&y= ·
 *  ?p=range&from=&to=). Anything unreadable is the current month (default). */
export function parsePeriod(
  sp: { p?: string; d?: string; m?: string; y?: string; from?: string; to?: string },
  todayDay: string,
): LedgerPeriod {
  const p = sp.p ?? 'month'
  if (p === 'day' && sp.d && validDay(sp.d)) return { kind: 'day', from: sp.d, to: sp.d, label: dayLabel(sp.d), fileKey: sp.d }
  if (p === 'year' && sp.y && /^\d{4}$/.test(sp.y)) {
    return { kind: 'year', from: `${sp.y}-01-01`, to: `${sp.y}-12-31`, label: `Year ${sp.y}`, fileKey: sp.y }
  }
  if (p === 'range' && sp.from && sp.to && validDay(sp.from) && validDay(sp.to)) {
    let [from, to] = [sp.from, sp.to]
    if (from > to) [from, to] = [to, from]
    return { kind: 'range', from, to, label: `${dayLabel(from)} – ${dayLabel(to)}`, fileKey: `${from}_to_${to}` }
  }
  const ym = sp.m && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.m) ? sp.m : todayDay.slice(0, 7)
  return { kind: 'month', from: `${ym}-01`, to: lastDayOfMonth(ym), label: monthLabel(ym), fileKey: ym }
}

/** The address query for a period (the page, the PDF and the CSV links). */
export function periodQuery(p: LedgerPeriod): string {
  const q = new URLSearchParams()
  q.set('p', p.kind)
  if (p.kind === 'day') q.set('d', p.from)
  else if (p.kind === 'month') q.set('m', p.from.slice(0, 7))
  else if (p.kind === 'year') q.set('y', p.from.slice(0, 4))
  else {
    q.set('from', p.from)
    q.set('to', p.to)
  }
  return q.toString()
}

export function ledgerFileName(p: LedgerPeriod, ext: 'pdf' | 'csv'): string {
  return `TutorMint-Ledger-${p.fileKey}.${ext}`
}

/** Every YYYY-MM from `from`'s month to `to`'s month. */
export function monthsIn(from: string, to: string): string[] {
  const out: string[] = []
  let [y, m] = from.slice(0, 7).split('-').map(Number)
  const [ty, tm] = to.slice(0, 7).split('-').map(Number)
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`)
    m++
    if (m > 12) {
      m = 1
      y++
    }
  }
  return out
}

// ------------------------------------------------------------------ totals

const sum = (xs: LedgerEntry[]) => xs.reduce((s, e) => s + e.amount, 0)
const live = (xs: LedgerEntry[]) => xs.filter((e) => !e.voidedAt)
// Same day: the order they were entered in (a stable sort keeps the load
// order — lib/ledger reads by date, entry time, then the 2026 history's own order).
const byDate = (a: LedgerEntry, b: LedgerEntry) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)

/** A partner's investment over these (live) entries. */
export function investmentOf(entries: LedgerEntry[], p: Partner): number {
  return (
    sum(entries.filter((e) => e.kind === 'expense' && e.paidBy === p)) +
    sum(entries.filter((e) => e.kind === 'contribution' && e.paidBy === p)) -
    sum(entries.filter((e) => e.kind === 'contribution_returned' && e.forParty === p))
  )
}

/** Owed, netted: > 0 Mohsin owes Alee, < 0 Alee owes Mohsin. */
export function owedNet(entries: LedgerEntry[]): number {
  let n = 0
  for (const e of entries) {
    if (e.kind === 'personal') n += e.paidBy === 'alee' ? e.amount : -e.amount // paid for the other: the other owes
    else if (e.kind === 'repayment') n += e.paidBy === 'mohsin' ? -e.amount : e.amount // repaying lowers what the payer owes
  }
  return n
}

export type Owed = { debtor: Partner; creditor: Partner; amount: number } | null

export function owedOf(net: number): Owed {
  if (net > 0) return { debtor: 'mohsin', creditor: 'alee', amount: net }
  if (net < 0) return { debtor: 'alee', creditor: 'mohsin', amount: -net }
  return null
}

export function owedLine(o: Owed): string {
  return o ? `${PARTY_SHORT[o.debtor]} owes ${PARTY_SHORT[o.creditor]} ${rs(o.amount)}` : 'Nothing owed'
}

/** Transfers, net: money into the company account − money out of it. */
export function transfersNet(entries: LedgerEntry[]): number {
  return entries.filter((e) => e.kind === 'transfer').reduce((s, e) => s + (e.forParty === 'company' ? e.amount : e.paidBy === 'company' ? -e.amount : 0), 0)
}

export type CategoryRow = { category: string; amount: number; share: string }
export type MonthRow = { month: string; byCategory: Record<string, number>; total: number }

export type LedgerTotals = {
  period: LedgerPeriod
  /** The period's business spending (expenses). */
  spending: number
  byCategory: CategoryRow[]
  /** Cumulative to the end of the period. */
  investment: Record<Partner, number>
  investmentTotal: number
  share: Record<Partner, string>
  /** Investment added inside the period. */
  periodInvestment: Record<Partner, number>
  owed: Owed
  /** Owed change inside the period (> 0 towards "Mohsin owes Alee"). */
  periodOwedNet: number
  transfersNet: number
  /** One row per month of the period. */
  months: MonthRow[]
  /** The categories in the month table, biggest first. */
  monthCategories: string[]
  business: LedgerEntry[]
  side: LedgerEntry[]
  voided: LedgerEntry[]
}

export function ledgerTotals(entries: LedgerEntry[], period: LedgerPeriod): LedgerTotals {
  const all = live(entries)
  const inP = all.filter((e) => e.date >= period.from && e.date <= period.to).sort(byDate)
  const upTo = all.filter((e) => e.date <= period.to)
  const expenses = inP.filter((e) => e.kind === 'expense')
  const spending = sum(expenses)

  const catMap = new Map<string, number>()
  for (const e of expenses) catMap.set(e.category as string, (catMap.get(e.category as string) ?? 0) + e.amount)
  const byCategory = [...catMap.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([category, amount]) => ({ category, amount, share: pct(amount, spending) }))

  const investment = { alee: investmentOf(upTo, 'alee'), mohsin: investmentOf(upTo, 'mohsin') }
  const investmentTotal = investment.alee + investment.mohsin

  const months = monthsIn(period.from, period.to).map((month) => {
    const rows = expenses.filter((e) => e.date.slice(0, 7) === month)
    const byCat: Record<string, number> = {}
    for (const e of rows) byCat[e.category as string] = (byCat[e.category as string] ?? 0) + e.amount
    return { month, byCategory: byCat, total: sum(rows) }
  })

  return {
    period,
    spending,
    byCategory,
    investment,
    investmentTotal,
    share: { alee: pct(investment.alee, investmentTotal), mohsin: pct(investment.mohsin, investmentTotal) },
    periodInvestment: { alee: investmentOf(inP, 'alee'), mohsin: investmentOf(inP, 'mohsin') },
    owed: owedOf(owedNet(upTo)),
    periodOwedNet: owedNet(inP),
    transfersNet: transfersNet(inP),
    months,
    monthCategories: byCategory.map((c) => c.category),
    business: inP.filter((e) => BUSINESS_KINDS.has(e.kind)),
    side: inP.filter((e) => !BUSINESS_KINDS.has(e.kind)),
    voided: entries.filter((e) => e.voidedAt && e.date >= period.from && e.date <= period.to).sort(byDate),
  }
}

/** Month subtotals of a date-sorted list (the PDF, when the period covers several months). */
export function monthGroups(list: LedgerEntry[]): { month: string; entries: LedgerEntry[]; total: number }[] {
  const out: { month: string; entries: LedgerEntry[]; total: number }[] = []
  for (const e of list) {
    const m = e.date.slice(0, 7)
    let g = out[out.length - 1]
    if (!g || g.month !== m) out.push((g = { month: m, entries: [], total: 0 }))
    g.entries.push(e)
    g.total += e.amount
  }
  return out
}

// ------------------------------------------------------------------ profit split

export type PartnerShare = { share: number; owedDeducted: number; afterOwed: number }
export type ProfitSplit = {
  earned: number
  expenses: number
  /** earned − expenses; negative = a loss. */
  profit: number
  loss: boolean
  pct: Record<Partner, number>
  /** 0 each on a loss — no share is paid out from a loss. */
  shares: Record<Partner, PartnerShare>
  deductOwed: boolean
}

/** The profit-split section (shown only when the Owner's switch is on). The
 *  money earned comes from lib/counts revenueFor (the Finance counted rule). */
export function profitSplit(input: { earned: number; expenses: number; settings: LedgerSettings; owed: Owed }): ProfitSplit {
  const profit = input.earned - input.expenses
  const loss = profit < 0
  const pctOf = { alee: input.settings.aleePct, mohsin: input.settings.mohsinPct }
  const base = { alee: loss ? 0 : Math.round((profit * pctOf.alee) / 100), mohsin: 0 }
  base.mohsin = loss ? 0 : profit - base.alee // the two shares always add up to the profit
  const shares = {} as Record<Partner, PartnerShare>
  for (const p of PARTNERS) {
    const owes = input.settings.deductOwed && input.owed && input.owed.debtor === p ? input.owed.amount : 0
    const ded = Math.min(base[p], owes)
    shares[p] = { share: base[p], owedDeducted: ded, afterOwed: base[p] - ded }
  }
  return { earned: input.earned, expenses: input.expenses, profit, loss, pct: pctOf, shares, deductOwed: input.settings.deductOwed }
}

export function settingsProblem(s: LedgerSettings): string | null {
  for (const v of [s.aleePct, s.mohsinPct]) if (!Number.isInteger(v) || v < 0 || v > 100) return 'Each share is a whole number from 0 to 100.'
  if (s.aleePct + s.mohsinPct !== 100) return 'The two shares must add up to 100.'
  return null
}

// ------------------------------------------------------------------ CSV

const CSV_HEAD = ['Section', 'Date', 'Detail', 'Type', 'Category', 'Paid by', 'For', 'Amount (Rs)', 'Note', 'Receipt', 'Status', 'Void reason']

function cell(v: string | number): string {
  let s = String(v)
  // Spreadsheet formula injection: a text cell never starts with = + - @.
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** The period's entries as CSV — the same columns as the page's list. */
export function ledgerCsv(t: LedgerTotals): string {
  const row = (section: string, e: LedgerEntry) => [
    section,
    e.monthOnly ? `${e.date.slice(0, 7)} (month only)` : e.date,
    e.detail,
    KIND_LABEL[e.kind],
    e.category ?? '',
    PARTY_NAME[e.paidBy],
    e.forParty ? PARTY_NAME[e.forParty] : '',
    e.amount,
    e.note ?? '',
    e.hasReceipt ? 'Yes' : '',
    e.voidedAt ? 'Voided' : 'Counted',
    e.voidReason ?? '',
  ]
  const lines = [CSV_HEAD, ...t.business.map((e) => row('Business', e)), ...t.side.map((e) => row('Personal & transfers', e)), ...t.voided.map((e) => row('Voided', e))]
  return '﻿' + lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n'
}
