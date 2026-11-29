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
import { FEE_LABEL } from '@/lib/display'
import { pkDayKey } from '@/lib/datetime'
import { depositState, linkCandidates, monthSummary, unmatchedCreditShown, type DepositRow, type DepositState } from '@/lib/depositViewCore'

export type DepositCredit = { id: string; date: string; amount: number; sender: string | null; candidates: { id: string; label: string }[] }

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
    admin.from('plans').select('code, name'),
  ])
  const live = pays.filter((p) => !p.refunded_at && !(Number(p.refunded_amount_pkr ?? 0) > 0))
  const userIds = [...new Set(live.map((p) => p.user_id as string | null).filter((v): v is string => !!v))]
  const people = await pageAllIn<{ id: string; full_name: string | null; erased_at: string | null }, string>(userIds, (part, f, t) =>
    admin.from('profiles').select('id, full_name, erased_at').in('id', part).order('id').range(f, t),
  )
  const nameBy = new Map(people.map((p) => [p.id, p.erased_at ? 'Deleted user' : formatName(p.full_name) || 'Member']))
  const planName = new Map(((plans.data ?? []) as { code: string; name: string }[]).map((p) => [p.code, p.name]))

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
        type: code === 'verified' ? FEE_LABEL : (planName.get(code) ?? code),
        provider,
        state: depositState({ deposited: isDeposited, date }, statementTo),
      }
    })
    .sort((a, b) => b.date.localeCompare(a.date))

  const month = pkDayKey(new Date()).slice(0, 7)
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
    }))

  return { statementTo, month, summary: monthSummary(rows, month), rows, unmatched }
}
