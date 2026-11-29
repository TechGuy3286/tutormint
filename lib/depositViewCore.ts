// lib/depositViewCore.ts — PURE (PR-23, owner 29 Nov 2026). Finance's Yes / No
// deposit view: ONE question per platform payment (fees and plans) — is the
// money in the bank?
//
//   ✅ Deposited        the payment is matched / linked to a bank credit (the
//                       existing matching — statement import, PR-03/04, one
//                       credit per payment, de-duplicated by Tran Seq No).
//   ⏳ Waiting          not matched yet, and paid after the last imported
//                       statement date or within 2 days of it — the next
//                       statement will show it.
//   ❌ Not in bank      not matched, and older than that.
//
// "Bank money with no matching payment" lists only unmatched credits; one
// marked personal (or an owner transfer / not a sale) never comes back.
// Unit-tested by scripts/test-pr23.ts.

export type DepositState = 'deposited' | 'missing' | 'waiting'
export const DEPOSIT_STATES: DepositState[] = ['deposited', 'missing', 'waiting']

export const DEPOSIT_LABEL: Record<DepositState, string> = {
  deposited: '✅ Deposited',
  missing: '❌ Not in bank',
  waiting: '⏳ Waiting for next statement',
}

/** A payment this close to (or after) the last statement date is waiting. */
export const WAITING_GRACE_DAYS = 2

const dayNum = (d: string) => Math.round(Date.parse(`${d.slice(0, 10)}T00:00:00Z`) / 86_400_000)

/** The state of one payment. `date` and `statementTo` are PKT days (YYYY-MM-DD). */
export function depositState(p: { deposited: boolean; date: string }, statementTo: string | null): DepositState {
  if (p.deposited) return 'deposited'
  if (!statementTo) return 'waiting'
  return dayNum(p.date) >= dayNum(statementTo) - WAITING_GRACE_DAYS ? 'waiting' : 'missing'
}

export function isDepositState(v: unknown): v is DepositState {
  return (DEPOSIT_STATES as unknown[]).includes(v)
}

export type DepositRow = {
  id: string
  ref: string | null
  date: string
  amount: number
  payerName: string
  memberId: string | null
  type: string
  provider: 'manual' | 'paypro' | string
  state: DepositState
}

/** "This month: N payments · N deposited · N not in bank · N waiting". */
export function monthSummary(rows: Pick<DepositRow, 'date' | 'state'>[], month: string): { payments: number } & Record<DepositState, number> {
  const out = { payments: 0, deposited: 0, missing: 0, waiting: 0 }
  for (const r of rows) {
    if (!r.date.startsWith(month)) continue
    out.payments++
    out[r.state]++
  }
  return out
}

/** A free bank credit that shows on "Bank money with no matching payment". */
export function unmatchedCreditShown(c: { state: string; isPaypro: boolean; personal?: unknown; category?: string | null; amountPkr: number }): boolean {
  if (c.state !== 'unmatched') return false
  if (c.isPaypro) return false
  if (c.personal) return false
  if (c.category === 'owner_transfer') return false
  return c.amountPkr > 0
}

/** The payments a credit may be linked to (Business): not deposited, the
 *  closest amount first, then the closest date. */
export function linkCandidates<T extends Pick<DepositRow, 'state' | 'amount' | 'date'>>(rows: T[], credit: { amountPkr: number; date: string }, max = 8): T[] {
  return rows
    .filter((r) => r.state !== 'deposited')
    .sort((a, b) => Math.abs(a.amount - credit.amountPkr) - Math.abs(b.amount - credit.amountPkr) || Math.abs(dayNum(a.date) - dayNum(credit.date)) - Math.abs(dayNum(b.date) - dayNum(credit.date)))
    .slice(0, max)
}
