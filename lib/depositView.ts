import 'server-only'

// lib/depositView.ts — PR-23 (owner, 29 Nov 2026): the I/O of Finance's Yes / No
// deposit view (rules: lib/depositViewCore). Owner + view-only Partner (the
// Finance page's own access); every action stays the Owner's. Reads the
// existing matching (lib/feeMatch board, settlement links) — nothing is
// re-imported, re-matched or changed here.

import { createAdminClient } from '@/lib/supabase/admin'
import { pageAll, pageAllIn } from '@/lib/pageAll'
import { loadFeeBoard } from '@/lib/feeMatch'
import { formatName } from '@/lib/formatName'
import { namesMatch } from '@/lib/feeMatchCore'
import { FEE_LABEL } from '@/lib/display'
import { pkDayKey } from '@/lib/datetime'
import { depositState, linkCandidates, monthSummary, shortCreditLabel, suggestMatch, unmatchedCreditShown, type DepositRow, type DepositState, type MatchCandidate, type MatchKind } from '@/lib/depositViewCore'

export type DepositCredit = {
  id: string
  date: string
  amount: number
  sender: string | null
  candidates: { id: string; label: string }[]
  /** PR-24: the best match — Link it in one tap (approved) or open Payments (waiting). */
  suggestion: { paymentId: string; kind: MatchKind; payerName: string; type: string; date: string; memberId: string | null; why: string[] } | null
  /** For the member link (LinkBankCredit). */
  time: string | null
  reference: string | null
  /** PR-24: "Bank fee — Rs 11 short" (counts as paid) or "Partial — Rs 89 short". */
  shortLabel: string | null
}

export type DepositView = {
  statementTo: string | null
  month: string
  summary: { payments: number } & Record<DepositState, number>
  rows: DepositRow[]
  unmatched: DepositCredit[]
}

export async function loadDepositView(): Promise<DepositView | null> {
  const admin = createAdminClient()
  if (!admin) return null
  const [board, pays, links, imports, lastRow, plans] = await Promise.all([
    loadFeeBoard().catch(() => null),
    pageAll<Record<string, unknown>>((f, t) =>
      admin
        .from('payments')
        .select('id, provider, provider_ref, plan_code, amount_pkr, created_at, reviewed_at, user_id, refunded_at, refunded_amount_pkr')
        .eq('status', 'approved')
        .order('id')
        .range(f, t),
    ),
    pageAll<{ target: string | null }>((f, t) => admin.from('settlement_links').select('target').eq('kind', 'receipt').is('removed_at', null).order('id').range(f, t)),
    admin.from('bank_statement_imports').select('period_to').order('period_to', { ascending: false, nullsFirst: false }).limit(1),
    admin.from('bank_statement_rows').select('tran_date').order('tran_date', { ascending: false }).limit(1),
    admin.from('plans').select('code, name, price_pkr'),
  ])
  // PR-24: receipts still waiting for approval — a bank credit can be theirs.
  const waitingPays = await pageAll<Record<string, unknown>>((f, t) =>
    admin.from('payments').select('id, plan_code, amount_pkr, created_at, user_id, reference, provider, screenshot_path').eq('status', 'pending').eq('provider', 'manual').order('id').range(f, t),
  )
  const live = pays.filter((p) => !p.refunded_at && !(Number(p.refunded_amount_pkr ?? 0) > 0))
  const userIds = [...new Set([...live, ...waitingPays].map((p) => p.user_id as string | null).filter((v): v is string => !!v))]
  const people = await pageAllIn<{ id: string; full_name: string | null; erased_at: string | null }, string>(userIds, (part, f, t) =>
    admin.from('profiles').select('id, full_name, erased_at').in('id', part).order('id').range(f, t),
  )
  const nameBy = new Map(people.map((p) => [p.id, p.erased_at ? 'Deleted user' : formatName(p.full_name) || 'Member']))
  const planName = new Map(((plans.data ?? []) as { code: string; name: string }[]).map((p) => [p.code, p.name]))
  const feePrice = Number(((plans.data ?? []) as { code: string; price_pkr: number | null }[]).find((p) => p.code === 'verified')?.price_pkr) || 199
  const typeOf = (code: string) => (code === 'verified' ? FEE_LABEL : (planName.get(code) ?? code))

  // Deposited = matched / linked to a bank credit by the existing matching.
  const deposited = new Set<string>()
  for (const l of links) if (l.target) deposited.add(l.target)
  for (const r of board?.receipts ?? []) if (r.state === 'matched') deposited.add(r.id)
  const payproMatched = new Set((board?.orders ?? []).filter((o) => o.state === 'matched').map((o) => o.orderNumber))

  const fileTo = ((imports.data ?? [])[0] as { period_to?: string | null } | undefined)?.period_to ?? null
  const rowTo = ((lastRow.data ?? [])[0] as { tran_date?: string | null } | undefined)?.tran_date ?? null
  const statementTo = [fileTo, rowTo].filter((v): v is string => !!v).map((v) => String(v).slice(0, 10)).sort().pop() ?? null

  const rows: DepositRow[] = live
    .map((p) => {
      const provider = String(p.provider ?? '')
      const isDeposited = deposited.has(p.id as string) || (provider === 'paypro' && payproMatched.has(String(p.provider_ref ?? '')))
      // The day the member paid (the receipt was sent); the approval day when unknown.
      const date = pkDayKey(new Date(String(p.created_at ?? p.reviewed_at)))
      const code = String(p.plan_code ?? '')
      return {
        id: p.id as string,
        ref: (p.provider_ref as string | null) ?? null,
        date,
        amount: Number(p.amount_pkr) || 0,
        payerName: p.user_id ? (nameBy.get(p.user_id as string) ?? 'Member') : 'No account',
        memberId: (p.user_id as string | null) ?? null,
        type: typeOf(code),
        provider,
        state: depositState({ deposited: isDeposited, date }, statementTo),
      }
    })
    .sort((a, b) => b.date.localeCompare(a.date))

  const month = pkDayKey(new Date()).slice(0, 7)
  const refBy = new Map(live.map((p) => [p.id as string, (p.provider_ref as string | null) ?? null]))
  const pool: (MatchCandidate & { memberId: string | null })[] = [
    ...rows
      .filter((r) => r.provider === 'manual' && r.state !== 'deposited')
      .map((r) => ({ id: r.id, kind: 'approved' as const, payerName: r.payerName, type: r.type, amount: r.amount, date: r.date, reference: refBy.get(r.id) ?? null, memberId: r.memberId })),
    ...waitingPays.map((p) => ({
      id: p.id as string,
      kind: (p.screenshot_path ? 'waiting' : 'started') as MatchKind,
      payerName: p.user_id ? (nameBy.get(p.user_id as string) ?? 'Member') : 'No account',
      type: typeOf(String(p.plan_code ?? '')),
      amount: Number(p.amount_pkr) || 0,
      date: pkDayKey(new Date(String(p.created_at))),
      reference: (p.reference as string | null) ?? null,
      memberId: (p.user_id as string | null) ?? null,
    })),
  ].filter((c) => c.payerName !== 'Deleted user')
  // By name only: tutors who have not paid the fee (one sender name → one tutor).
  const unpaid = await pageAll<{ id: string; full_name: string | null }>((f, t) =>
    admin.from('tutor_profiles').select('id, full_name').is('verified_fee_paid_at', null).order('id').range(f, t),
  )
  const unmatched: DepositCredit[] = (board?.credits ?? [])
    .filter((c) => unmatchedCreditShown({ state: c.state, isPaypro: c.isPaypro, personal: c.personal, category: c.category ?? null, amountPkr: c.amountPkr }))
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((c) => ({
      id: c.id,
      date: c.date,
      amount: c.amountPkr,
      sender: c.senderName,
      // Business links a bank-transfer payment (PayPro has ended).
      candidates: linkCandidates(rows.filter((r) => r.provider === 'manual'), { amountPkr: c.amountPkr, date: c.date }).map((r) => ({ id: r.id, label: `${r.payerName} · ${r.type} · Rs ${r.amount.toLocaleString('en-PK')} · ${r.date}` })),
      suggestion: (() => {
        const named = unpaid.filter((u) => namesMatch(c.senderName, u.full_name))
        const byName: (MatchCandidate & { memberId: string | null })[] =
          named.length === 1 && !pool.some((x) => x.memberId === named[0].id)
            ? [{ id: named[0].id, kind: 'member', payerName: formatName(named[0].full_name) || 'Tutor', type: FEE_LABEL, amount: feePrice, date: c.date, reference: null, memberId: named[0].id }]
            : []
        const s = suggestMatch({ amountPkr: c.amountPkr, date: c.date, sender: c.senderName, reference: c.reference }, [...pool, ...byName])
        if (!s) return null
        const cand = s.candidate as MatchCandidate & { memberId: string | null }
        return { paymentId: cand.id, kind: cand.kind, payerName: cand.payerName, type: cand.type, date: cand.date, memberId: cand.memberId, why: s.why }
      })(),
      shortLabel: shortCreditLabel(c.amountPkr, feePrice),
      time: c.time ?? null,
      reference: c.reference ?? null,
    }))

  return { statementTo, month, summary: monthSummary(rows, month), rows, unmatched }
}
