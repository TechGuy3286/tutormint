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

import { amountCoversPrice, bankFeeLabel, bankFeeShort, namesMatch, partialLabel, sharedWords, SHORTFALL_TOLERANCE_PKR } from '@/lib/feeMatchCore'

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

// ------------------------------------------- PR-24: suggested match, short labels

/** A payment the credit could be for: an approved one with no bank credit
 *  (Link), a receipt still waiting for approval (open it on Payments), a
 *  checkout the member started but never sent a receipt for, or (by name only)
 *  the one unpaid tutor the sender's name matches — both of the last two are
 *  linked to the member, which activates the fee or plan. */
export type MatchKind = 'approved' | 'waiting' | 'started' | 'member'
export type MatchCandidate = {
  id: string
  kind: MatchKind
  payerName: string
  type: string
  amount: number
  date: string
  reference: string | null
}

export type SuggestedMatch = { candidate: MatchCandidate; score: number; why: string[] }

/** How many days apart two PKT days are. */
export const daysApart = (a: string, b: string) => Math.abs(dayNum(a) - dayNum(b))

/** The window a credit and its payment may be apart (the bank books late). */
export const SUGGEST_WINDOW_DAYS = 3

const refKey = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')

/**
 * The best payment for an unmatched bank credit, from amount (the price, up to
 * Rs 15 short or Rs 11 over), date (within 3 days), the sender's name and the
 * reference. The amount must fit; then a name match or a reference match is
 * needed, or the only fitting payment in the window. Null when nothing is
 * convincing — the Owner then chooses by hand.
 */
export function suggestMatch(credit: { amountPkr: number; date: string; sender: string | null; reference?: string | null }, candidates: MatchCandidate[]): SuggestedMatch | null {
  const fitting = candidates.filter((c) => amountCoversPrice(credit.amountPkr, c.amount, 11) && daysApart(c.date, credit.date) <= SUGGEST_WINDOW_DAYS)
  if (fitting.length === 0) return null
  const ref = refKey(credit.reference)
  const scored = fitting.map((c) => {
    const why: string[] = ['amount']
    let score = 10
    if (Math.abs(credit.amountPkr - c.amount) < 0.005) score += 2
    const gap = daysApart(c.date, credit.date)
    score += 3 - gap
    if (gap <= 1) why.push('date')
    if (credit.sender && namesMatch(credit.sender, c.payerName)) {
      score += 20
      why.push('name')
    } else {
      const shared = sharedWords(credit.sender, c.payerName)
      if (shared > 0) {
        score += 6 * shared
        why.push('part of the name')
      }
    }
    const cref = refKey(c.reference)
    if (ref.length >= 6 && cref.length >= 6 && (ref.includes(cref) || cref.includes(ref))) {
      score += 20
      why.push('reference')
    }
    if (c.kind === 'approved') score += 1
    // A name-only guess is never stronger than a real payment row.
    if (c.kind === 'member') score -= 5
    return { candidate: c, score, why }
  })
  scored.sort((a, b) => b.score - a.score || daysApart(a.candidate.date, credit.date) - daysApart(b.candidate.date, credit.date) || a.candidate.id.localeCompare(b.candidate.id))
  const best = scored[0]
  const strong = best.why.includes('name') || best.why.includes('reference') || best.why.includes('part of the name')
  if (best.candidate.kind === 'member' && !best.why.includes('name')) return null
  const alone = fitting.length === 1
  // Two equally good guesses are no suggestion at all.
  const tie = scored.length > 1 && scored[1].score === best.score
  if ((!strong && !alone) || tie) return null
  return best
}

/** "Probably: Sidra Iqbal's Verification Fee, 24 Nov 2026". */
export function suggestionLine(s: SuggestedMatch, dayLabel: (d: string) => string): string {
  const who = s.candidate.payerName.trim() || 'a member'
  const poss = /s$/i.test(who) ? `${who}’` : `${who}’s`
  const tail = s.candidate.kind === 'waiting' ? ' (receipt waiting for approval)' : s.candidate.kind === 'started' ? ' (started, no receipt sent)' : ''
  return `Probably: ${poss} ${s.candidate.type}, ${dayLabel(s.candidate.date)}${tail}`
}

/** The label of a credit below the fee: "Bank fee — Rs 11 short" (counts as
 *  paid, PR-24) or "Partial — Rs 89 short" (more than Rs 15 short). */
export function shortCreditLabel(amount: number, feePrice: number): string | null {
  if (!(feePrice > 0) || !(amount > 0) || amount >= feePrice - 0.005) return null
  const bf = bankFeeShort(amount, feePrice)
  if (bf !== null) return bankFeeLabel(bf)
  // Far below the fee (e.g. a plan's part payment, or a tiny test transfer) is still partial.
  const short = Math.round((feePrice - amount) * 100) / 100
  return short > SHORTFALL_TOLERANCE_PKR ? partialLabel(short) : null
}

/** The payments a credit may be linked to (Business): not deposited, the
 *  closest amount first, then the closest date. */
export function linkCandidates<T extends Pick<DepositRow, 'state' | 'amount' | 'date'>>(rows: T[], credit: { amountPkr: number; date: string }, max = 8): T[] {
  return rows
    .filter((r) => r.state !== 'deposited')
    .sort((a, b) => Math.abs(a.amount - credit.amountPkr) - Math.abs(b.amount - credit.amountPkr) || Math.abs(dayNum(a.date) - dayNum(credit.date)) - Math.abs(dayNum(b.date) - dayNum(credit.date)))
    .slice(0, max)
}
