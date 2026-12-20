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
//   • due = personal amounts − repayments, per partner, netted to one figure,
//     cumulative to the end of the period ("Due to Alee from Mohsin"); a
//     partner's total = what is due to them + their investment (PR-33);
//   • transfers (company account ↔ a partner) count in neither investment nor
//     expenses;
//   • closed years (PR-33): a year is open until the Owner closes it ("Close
//     2026", never reopened); every year before LEDGER_FIRST_OPEN_YEAR is
//     closed. Nothing dated in a closed year is added, changed or voided, and an
//     IMPORTED entry (the Owner's history loaded by a migration) is never
//     changed or voided, whatever its year — also in the database (migration 256).

/** Every year before this one is closed by rule. */
export const LEDGER_FIRST_OPEN_YEAR = 2026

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

/** PR-34: categories that count as "Monthly infrastructure" unless the Owner
 *  changes the tick in the ledger settings (stored per category; a category
 *  never ticked or unticked by the Owner follows this list). */
export const DEFAULT_INFRA_CATEGORIES: readonly string[] = ['Claude', 'Vercel', 'Supabase', 'SMS & phone', 'Domain', 'CapCut', 'Email (Resend)']

/** PR-34: the "Monthly salaries" card reads this one category. */
export const SALARY_CATEGORY = 'Staff salaries'

/** Ticked or not: the Owner's stored choice, else the default list. */
export function countsAsInfra(name: string, stored: boolean | null | undefined): boolean {
  return stored ?? DEFAULT_INFRA_CATEGORIES.includes(name)
}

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
  /** Loaded by a migration (seed_key) — locked for good (PR-33). */
  imported: boolean
  voidedAt: string | null
  voidReason: string | null
  createdAt: string
}

export type LedgerSettings = { splitOn: boolean; aleePct: number; mohsinPct: number; deductDue: boolean }
export const DEFAULT_SETTINGS: LedgerSettings = { splitOn: false, aleePct: 50, mohsinPct: 50, deductDue: false }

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

// ------------------------------------------------------------------ closed years

export const yearOf = (day: string): number => Number(day.slice(0, 4))

/** Closed: before LEDGER_FIRST_OPEN_YEAR, or closed by the Owner. */
export function yearClosed(year: number, closedYears: readonly number[]): boolean {
  return year < LEDGER_FIRST_OPEN_YEAR || closedYears.includes(year)
}

/** The year the "Close <year>" button offers: the one after the last closed. */
export function nextYearToClose(closedYears: readonly number[]): number {
  return Math.max(LEDGER_FIRST_OPEN_YEAR - 1, ...closedYears) + 1
}

/** A year can be closed only once it has begun (and only the next in order). */
export function closeYearProblem(year: number, closedYears: readonly number[], todayDay: string): string | null {
  const next = nextYearToClose(closedYears)
  if (year !== next) return `Years close in order: the next year to close is ${next}.`
  if (yearOf(todayDay) < year) return `${year} can be closed once it has begun.`
  return null
}

export const CLOSE_YEAR_WARNING = (year: number) =>
  `After closing, no ${year} entry can be added, changed or voided. This cannot be undone.`

/** First day of the first open year (the date field's minimum). */
export function firstOpenDay(closedYears: readonly number[]): string {
  return `${nextYearToClose(closedYears)}-01-01`
}

export type LockReason = 'imported' | 'closed'

/** Why an entry can no longer be changed or voided; null when it can. */
export function entryLock(e: Pick<LedgerEntry, 'date' | 'imported'>, closedYears: readonly number[]): LockReason | null {
  if (e.imported) return 'imported'
  if (yearClosed(yearOf(e.date), closedYears)) return 'closed'
  return null
}

export const LOCK_TEXT: Record<LockReason, string> = {
  imported: 'Imported entries are locked. They can be viewed and downloaded, never changed or voided.',
  closed: 'Entries dated in a closed year are locked. They can be viewed and downloaded, never changed or voided.',
}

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
export function entryProblem(e: EntryInput, categories: ReadonlySet<string>, closedYears: readonly number[]): string | null {
  if (!validDay(e.date)) return 'Choose a date.'
  if (yearClosed(yearOf(e.date), closedYears)) {
    return `${yearOf(e.date)} is closed: no entry dated in it can be added or changed. Choose a date from ${dayLabel(firstOpenDay(closedYears))}.`
  }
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

/** YYYY-MM moved by n months (n may be negative). */
export function shiftMonth(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number)
  const i = y * 12 + (m - 1) + n
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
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

/** Due, netted: > 0 due to Alee from Mohsin, < 0 due to Mohsin from Alee. */
export function dueNet(entries: LedgerEntry[]): number {
  let n = 0
  for (const e of entries) {
    if (e.kind === 'personal') n += e.paidBy === 'alee' ? e.amount : -e.amount // paid for the other: now due from the other
    else if (e.kind === 'repayment') n += e.paidBy === 'mohsin' ? -e.amount : e.amount // a repayment reduces what is due from the payer
  }
  return n
}

/** from = the partner the amount is due from, to = the partner it is due to. */
export type Due = { from: Partner; to: Partner; amount: number } | null

export function dueOf(net: number): Due {
  if (net > 0) return { from: 'mohsin', to: 'alee', amount: net }
  if (net < 0) return { from: 'alee', to: 'mohsin', amount: -net }
  return null
}

/** "Due to Alee from Mohsin: Rs 40,750" · "Nothing due". */
export function dueLine(d: Due): string {
  return d ? `Due to ${PARTY_SHORT[d.to]} from ${PARTY_SHORT[d.from]}: ${rs(d.amount)}` : 'Nothing due'
}

/** What is due to each partner (0 for the side that has nothing due to it). */
export function dueTo(d: Due): Record<Partner, number> {
  return { alee: d && d.to === 'alee' ? d.amount : 0, mohsin: d && d.to === 'mohsin' ? d.amount : 0 }
}

/** Transfers, net: money into the company account − money out of it. */
export function transfersNet(entries: LedgerEntry[]): number {
  return entries.filter((e) => e.kind === 'transfer').reduce((s, e) => s + (e.forParty === 'company' ? e.amount : e.paidBy === 'company' ? -e.amount : 0), 0)
}

export type CategoryRow = { category: string; amount: number; share: string }
export type MonthRow = { month: string; byCategory: Record<string, number>; total: number }

/** PR-34: a "Monthly infrastructure" / "Monthly salaries" figure. */
export type FocusFigure = {
  /** The period's business expenses in the card's categories. */
  total: number
  /** Calendar months the period touches (1 for a day or a month). */
  months: number
  /** PR-35: the months the per-month average divides by — from the later of
   *  the period's first month and the first month with ANY ledger entry (any
   *  kind, not voided) to the period's last month; at least 1. 2026 = Aug–Dec
   *  = 5; a year with entries from January = 12. */
  avgMonths: number
  /** More than one month: total ÷ avgMonths, rounded down; else null. */
  perMonthAvg: number | null
  /** The period's last month and the two before it, months with no spending
   *  counted as 0: (sum) ÷ 3, rounded down to whole rupees. */
  avg3: number
  /** The three months avg3 covers, oldest first (YYYY-MM). */
  avg3Months: [string, string, string]
  /** The period's amounts by category, biggest first (the breakdown). */
  byCategory: CategoryRow[]
  /** The period's entries in the card's categories, by date (the breakdown). */
  entries: LedgerEntry[]
}

/** The card's title: "Monthly infrastructure · December 2026" for a month,
 *  else the period's own label. */
export function focusTitle(name: string, period: LedgerPeriod): string {
  return `${name} · ${period.label}`
}

/** "Avg last 3 months: Rs 21,936" */
export const avg3Line = (f: FocusFigure) => `Avg last 3 months: ${rs(f.avg3)}`

/** The small lines under a focus card's figure (page and PDF): for a period
 *  longer than a month the per-month average first, then the 3-month line. */
export function focusLines(f: FocusFigure): string[] {
  return [...(f.perMonthAvg !== null ? [`${rs(f.perMonthAvg)} a month on average (${f.avgMonths} month${f.avgMonths === 1 ? '' : 's'})`] : []), avg3Line(f)]
}

/** "Oct 2026 – Dec 2026" — the three months the average covers. */
export const avg3Span = (f: FocusFigure) => `${monthLabel(f.avg3Months[0], false)} – ${monthLabel(f.avg3Months[2], false)}`

/** PR-35: the months a per-month average divides by — counted from the first
 *  month that has any entry (not from January), never before the period. */
export function averageMonths(live: readonly LedgerEntry[], period: LedgerPeriod): number {
  const first = live.reduce<string | null>((m, e) => (m === null || e.date < m ? e.date : m), null)
  const from = first && first.slice(0, 7) + '-01' > period.from ? first.slice(0, 7) + '-01' : period.from
  if (from > period.to) return 1
  return Math.max(1, monthsIn(from, period.to).length)
}

function focusFigure(live: LedgerEntry[], period: LedgerPeriod, inCard: (category: string) => boolean): FocusFigure {
  const mine = live.filter((e) => e.kind === 'expense' && inCard(e.category as string))
  const entries = mine.filter((e) => e.date >= period.from && e.date <= period.to).sort(byDate)
  const total = sum(entries)
  const months = monthsIn(period.from, period.to).length
  const avgMonths = averageMonths(live, period)
  const last = period.to.slice(0, 7)
  const avg3Months: [string, string, string] = [shiftMonth(last, -2), shiftMonth(last, -1), last]
  const avgSum = sum(mine.filter((e) => avg3Months.includes(e.date.slice(0, 7))))
  const catMap = new Map<string, number>()
  for (const e of entries) catMap.set(e.category as string, (catMap.get(e.category as string) ?? 0) + e.amount)
  return {
    total,
    months,
    avgMonths,
    perMonthAvg: months > 1 ? Math.floor(total / avgMonths) : null,
    avg3: Math.floor(avgSum / 3),
    avg3Months,
    byCategory: [...catMap.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([category, amount]) => ({ category, amount, share: pct(amount, total) })),
    entries,
  }
}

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
  due: Due
  /** Cumulative: what is due to each partner (personal amounts − repayments, netted). */
  dueTo: Record<Partner, number>
  /** Cumulative: due to the partner + their investment (PR-33 "Total of …'s money"). */
  partnerTotal: Record<Partner, number>
  /** Due change inside the period (> 0 towards "Due to Alee from Mohsin"). */
  periodDueNet: number
  transfersNet: number
  /** One row per month of the period. */
  months: MonthRow[]
  /** The categories in the month table, biggest first. */
  monthCategories: string[]
  /** PR-34: expenses in the categories ticked "Counts as infrastructure". */
  infra: FocusFigure
  /** PR-34: expenses in Staff salaries. */
  salaries: FocusFigure
  /** The categories counted as infrastructure for this report. */
  infraCategories: string[]
  business: LedgerEntry[]
  side: LedgerEntry[]
  voided: LedgerEntry[]
}

export type TotalsOptions = {
  /** The ticked categories (lib/ledger loadLedger); default DEFAULT_INFRA_CATEGORIES. */
  infraCategories?: readonly string[]
}

export function ledgerTotals(entries: LedgerEntry[], period: LedgerPeriod, opts: TotalsOptions = {}): LedgerTotals {
  const infraSet = new Set(opts.infraCategories ?? DEFAULT_INFRA_CATEGORIES)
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
  const due = dueOf(dueNet(upTo))
  const dueToP = dueTo(due)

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
    due,
    dueTo: dueToP,
    partnerTotal: { alee: dueToP.alee + investment.alee, mohsin: dueToP.mohsin + investment.mohsin },
    periodDueNet: dueNet(inP),
    transfersNet: transfersNet(inP),
    months,
    monthCategories: byCategory.map((c) => c.category),
    infra: focusFigure(all, period, (c) => infraSet.has(c)),
    salaries: focusFigure(all, period, (c) => c === SALARY_CATEGORY),
    infraCategories: [...infraSet],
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

export type PartnerShare = { share: number; dueDeducted: number; afterDue: number }
export type ProfitSplit = {
  earned: number
  expenses: number
  /** earned − expenses; negative = a loss. */
  profit: number
  loss: boolean
  pct: Record<Partner, number>
  /** 0 each on a loss — no share is paid out from a loss. */
  shares: Record<Partner, PartnerShare>
  deductDue: boolean
}

/** The profit-split section (shown only when the Owner's switch is on). The
 *  money earned comes from lib/counts revenueFor (the Finance counted rule). */
export function profitSplit(input: { earned: number; expenses: number; settings: LedgerSettings; due: Due }): ProfitSplit {
  const profit = input.earned - input.expenses
  const loss = profit < 0
  const pctOf = { alee: input.settings.aleePct, mohsin: input.settings.mohsinPct }
  const base = { alee: loss ? 0 : Math.round((profit * pctOf.alee) / 100), mohsin: 0 }
  base.mohsin = loss ? 0 : profit - base.alee // the two shares always add up to the profit
  const shares = {} as Record<Partner, PartnerShare>
  for (const p of PARTNERS) {
    const dueFromP = input.settings.deductDue && input.due && input.due.from === p ? input.due.amount : 0
    const ded = Math.min(base[p], dueFromP)
    shares[p] = { share: base[p], dueDeducted: ded, afterDue: base[p] - ded }
  }
  return { earned: input.earned, expenses: input.expenses, profit, loss, pct: pctOf, shares, deductDue: input.settings.deductDue }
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
  const sumRow = (detail: string, amount: number, note = '') => ['Summary', t.period.to, detail, '', '', '', '', amount, note, '', '', '']
  const summary = [
    sumRow(`Business spending (${t.period.label})`, t.spending),
    ...PARTNERS.flatMap((p) => [
      sumRow(`Due to ${PARTY_NAME[p]}`, t.dueTo[p], `Cumulative to ${t.period.to}`),
      sumRow(`${PARTY_NAME[p]}'s investment in TutorMint`, t.investment[p], `Share ${t.share[p]}; cumulative to ${t.period.to}`),
      sumRow(`Total of ${PARTY_NAME[p]}'s money (due + investment)`, t.partnerTotal[p], `Cumulative to ${t.period.to}`),
    ]),
    // PR-34: Monthly infrastructure and Monthly salaries, each with its 3-month average.
    sumRow(
      `Infrastructure total (${t.period.label})`,
      t.infra.total,
      `Categories: ${t.infraCategories.join(', ')}${t.infra.perMonthAvg !== null ? `; ${t.infra.perMonthAvg} a month on average over ${t.infra.avgMonths} months` : ''}`,
    ),
    sumRow('Infrastructure average, last 3 months', t.infra.avg3, `${avg3Span(t.infra)}; a month with no spending counts as 0; rounded down`),
    sumRow(
      `Salaries total (${t.period.label})`,
      t.salaries.total,
      `Category: ${SALARY_CATEGORY}${t.salaries.perMonthAvg !== null ? `; ${t.salaries.perMonthAvg} a month on average over ${t.salaries.avgMonths} months` : ''}`,
    ),
    sumRow('Salaries average, last 3 months', t.salaries.avg3, `${avg3Span(t.salaries)}; a month with no spending counts as 0; rounded down`),
  ]
  const lines = [CSV_HEAD, ...summary, ...t.business.map((e) => row('Business', e)), ...t.side.map((e) => row('Personal & transfers', e)), ...t.voided.map((e) => row('Voided', e))]
  return '﻿' + lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n'
}
