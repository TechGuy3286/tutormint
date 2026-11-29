'use client'

// Finance → the Yes / No deposit view (PR-23, owner 29 Nov 2026). One line per
// platform payment: ✅ Deposited · ❌ Not in bank · ⏳ Waiting for next
// statement (rules: lib/depositViewCore). Tapping a number on the top line
// filters the list. Below it, "Bank money with no matching payment" — each
// credit is Business (link it to a payment) or Personal (ignored for good).
// Actions are the Owner's; the Partner sees the same page without buttons.

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'

import { adminFetch } from '@/components/admin/adminFetch'
import { useCanApprove } from '@/components/admin/ReadOnly'
import { useConfirm } from '@/components/ui/ConfirmDialog'
import { useToast } from '@/components/ui/Toast'
import { DEPOSIT_LABEL, type DepositRow, type DepositState } from '@/lib/depositViewCore'
import type { DepositCredit, DepositView } from '@/lib/depositView'
import LinkBankCredit from '@/components/admin/LinkBankCredit'

const PAGE = 50

function day(d: string | null): string {
  if (!d) return '—'
  return new Date(`${d.slice(0, 10)}T12:00:00+05:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' })
}
const rs = (n: number) => `Rs ${n.toLocaleString('en-PK', { maximumFractionDigits: 2 })}`

const TONE: Record<DepositState, string> = {
  deposited: 'bg-tm-tint-green text-tm-green-deep',
  missing: 'bg-tm-tint-red text-tm-red',
  waiting: 'bg-tm-tint-gold text-tm-gold-ink',
}

export default function DepositBoard({ view }: { view: DepositView }) {
  const owner = useCanApprove()
  const router = useRouter()
  const toast = useToast()
  const confirm = useConfirm()
  const [state, setState] = useState<DepositState | 'all'>('all')
  const [monthOnly, setMonthOnly] = useState(true)
  const [shown, setShown] = useState(PAGE)
  const [busy, setBusy] = useState(false)
  const [pick, setPick] = useState<Record<string, string>>({})
  // PR-24: "Choose another" opens the full list for that credit.
  const [choosing, setChoosing] = useState<Record<string, boolean>>({})
  // A started checkout or a name match: link the money to the member (activates).
  const [linking, setLinking] = useState<Record<string, boolean>>({})
  const creditFor = (c: DepositCredit) => ({ id: c.id, date: c.date, time: c.time, amountPkr: c.amount, reference: c.reference, senderName: c.sender, replacesReceipts: [] as string[] })

  const rows = useMemo(
    () => view.rows.filter((r) => (!monthOnly || r.date.startsWith(view.month)) && (state === 'all' || r.state === state)),
    [view.rows, view.month, monthOnly, state],
  )
  const choose = (s: DepositState | 'all') => {
    setMonthOnly(true)
    setState(s)
    setShown(PAGE)
  }

  async function business(creditId: string, chosen?: string) {
    const paymentId = chosen ?? pick[creditId]
    if (!paymentId) return void toast.error('Choose the payment this money is for.')
    setBusy(true)
    const { ok, data } = await adminFetch<{ error?: string }>('/api/admin/payments/settlement/links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transferId: creditId, action: 'link', receipts: [paymentId] }),
    })
    setBusy(false)
    if (!ok) return void toast.error(data?.error ?? 'That did not save. Please try again.')
    toast.success('Linked to the payment. It now shows as deposited.')
    router.refresh()
  }

  async function personal(creditId: string) {
    const yes = await confirm({
      title: 'Mark as personal?',
      body: 'This bank money is not a TutorMint sale. It leaves this list and every money total, and does not come back.',
      confirmLabel: 'Personal',
      cancelLabel: 'Cancel',
    })
    if (!yes) return
    setBusy(true)
    const { ok, data } = await adminFetch<{ error?: string }>('/api/admin/payments/settlement/personal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'mark', transferId: creditId, note: 'Not business (personal) — marked on the deposit view' }),
    })
    setBusy(false)
    if (!ok) return void toast.error(data?.error ?? 'That did not save. Please try again.')
    toast.success('Marked as personal.')
    router.refresh()
  }

  const s = view.summary
  const num = (k: DepositState | 'all', n: number, label: string) => (
    <button
      type="button"
      onClick={() => choose(k)}
      aria-pressed={monthOnly && state === k}
      data-deposit-filter={k}
      className={`inline-flex min-h-[44px] items-center rounded-full px-3 text-xs font-bold ${monthOnly && state === k ? 'bg-tm-navy text-white' : 'border border-gray-200 bg-white text-slate-700'}`}
    >
      {n} {label}
    </button>
  )

  return (
    <section className="space-y-4 rounded-2xl border border-gray-200 bg-white p-4 sm:p-5" data-deposit-view="">
      <header className="space-y-2">
        <h2 className="text-sm font-black text-tm-navy">Is the money in the bank?</h2>
        <p className="text-xs font-bold text-slate-700" data-statement-to="">
          Bank statement imported up to: {view.statementTo ? day(view.statementTo) : 'no statement imported yet'}{' '}
          <Link href="/admin/finance/statement" className="ms-1 text-tm-navy underline">
            Import a statement
          </Link>
        </p>
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
          <span className="font-bold">This month:</span>
          {num('all', s.payments, s.payments === 1 ? 'payment' : 'payments')}
          {num('deposited', s.deposited, 'deposited')}
          {num('missing', s.missing, 'not in bank')}
          {num('waiting', s.waiting, 'waiting')}
          <button
            type="button"
            onClick={() => {
              setMonthOnly((v) => !v)
              setShown(PAGE)
            }}
            className="inline-flex min-h-[44px] items-center rounded-full border border-gray-200 bg-white px-3 text-xs font-bold text-tm-navy"
          >
            {monthOnly ? 'Show all months' : 'This month only'}
          </button>
        </div>
      </header>

      {rows.length === 0 ? (
        <p className="rounded-xl bg-tm-bg p-3 text-xs text-gray-600">No payments here. Choose another number above, or show all months.</p>
      ) : (
        <ul className="divide-y divide-gray-100" data-deposit-rows="">
          {rows.slice(0, shown).map((r: DepositRow) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs" data-deposit-state={r.state}>
              <span className="min-w-0">
                <span className="block font-bold text-tm-navy">
                  {r.memberId && r.payerName !== 'Deleted user' ? (
                    <Link href={`/admin/users/${r.memberId}`} className="hover:underline">
                      {r.payerName}
                    </Link>
                  ) : (
                    r.payerName
                  )}
                </span>
                <span className="block text-gray-600">
                  {rs(r.amount)} · {r.type} · {day(r.date)}
                  {r.provider === 'paypro' ? ' · PayPro (closed)' : ''}
                </span>
              </span>
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${TONE[r.state]}`}>{DEPOSIT_LABEL[r.state]}</span>
            </li>
          ))}
        </ul>
      )}
      {rows.length > shown && (
        <button type="button" onClick={() => setShown((n) => n + PAGE)} className="min-h-[44px] w-full rounded-xl border border-gray-200 bg-white text-xs font-bold text-tm-navy">
          Load more ({rows.length - shown} more)
        </button>
      )}

      <div className="space-y-2 border-t border-gray-100 pt-3" data-unmatched-credits="">
        <h3 className="text-xs font-black text-tm-navy">Bank money with no matching payment ({view.unmatched.length})</h3>
        {view.unmatched.length === 0 ? (
          <p className="text-[11px] text-gray-600">Every bank credit is matched, or marked personal. Import the next statement to check new money.</p>
        ) : (
          <ul className="space-y-2">
            {view.unmatched.map((c) => (
              <li key={c.id} className="space-y-2 rounded-xl border border-gray-200 p-3 text-xs">
                <p className="font-bold text-slate-700">
                  +{rs(c.amount)} · {day(c.date)}
                  {c.sender ? ` · ${c.sender}` : ''}
                  {c.shortLabel && (
                    <span
                      data-short-label=""
                      className={`ms-2 rounded-full px-2 py-0.5 text-[11px] font-bold ${c.shortLabel.startsWith('Bank fee') ? 'bg-tm-tint-green text-tm-green-deep' : 'bg-tm-tint-gold text-tm-gold-ink'}`}
                    >
                      {c.shortLabel}
                    </span>
                  )}
                </p>
                {c.suggestion && (
                  <p className="text-slate-700" data-suggestion={c.suggestion.kind}>
                    Probably:{' '}
                    {c.suggestion.memberId ? (
                      <Link href={`/admin/users/${c.suggestion.memberId}`} className="font-bold text-tm-navy hover:underline">
                        {c.suggestion.payerName}
                      </Link>
                    ) : (
                      <span className="font-bold">{c.suggestion.payerName}</span>
                    )}
                    ’s {c.suggestion.type}, {day(c.suggestion.date)}
                    {c.suggestion.kind === 'waiting' ? ' — receipt waiting for approval' : ''}
                    <span className="text-gray-600"> · matched on {c.suggestion.why.join(', ')}</span>
                  </p>
                )}
                {owner && c.suggestion && !choosing[c.id] && (
                  <div className="flex flex-wrap items-center gap-2">
                    {c.suggestion.kind === 'started' || c.suggestion.kind === 'member' ? (
                      <button type="button" onClick={() => setLinking((x) => ({ ...x, [c.id]: true }))} className="min-h-[44px] rounded-lg bg-tm-navy px-3 text-[11px] font-bold text-white">
                        Link
                      </button>
                    ) : c.suggestion.kind === 'approved' ? (
                      <button type="button" disabled={busy} onClick={() => void business(c.id, c.suggestion!.paymentId)} className="min-h-[44px] rounded-lg bg-tm-navy px-3 text-[11px] font-bold text-white disabled:opacity-50">
                        Link
                      </button>
                    ) : (
                      <Link href="/admin/payments?filter=unpaid&u=waiting" className="inline-flex min-h-[44px] items-center rounded-lg bg-tm-navy px-3 text-[11px] font-bold text-white">
                        Open the receipt
                      </Link>
                    )}
                    <button type="button" onClick={() => setChoosing((x) => ({ ...x, [c.id]: true }))} className="min-h-[44px] rounded-lg border border-gray-200 bg-white px-3 text-[11px] font-bold text-tm-navy">
                      Choose another
                    </button>
                    <button type="button" disabled={busy} onClick={() => void personal(c.id)} className="min-h-[44px] rounded-lg border border-gray-200 bg-white px-3 text-[11px] font-bold text-slate-700 disabled:opacity-50">
                      Personal
                    </button>
                  </div>
                )}
                {owner && c.suggestion && c.suggestion.memberId && linking[c.id] && (
                  <LinkBankCredit credit={creditFor(c)} initialMember={{ id: c.suggestion.memberId, name: c.suggestion.payerName }} onCancel={() => setLinking((x) => ({ ...x, [c.id]: false }))} />
                )}
                {owner && !c.suggestion && (
                  <p className="text-[11px] text-gray-600" data-no-suggestion="">
                    No likely payment: the amount, date and sender name match no open payment. Find the member below, or mark it Personal if it is not a sale.
                  </p>
                )}
                {owner && (!c.suggestion || choosing[c.id]) && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {/* PR-24: never an empty "Choose the payment…" list. */}
                      {c.candidates.length > 0 && (
                        <>
                          <label className="sr-only" htmlFor={`dep-${c.id}`}>
                            The payment this money is for
                          </label>
                          <select
                            id={`dep-${c.id}`}
                            value={pick[c.id] ?? ''}
                            onChange={(e) => setPick((p) => ({ ...p, [c.id]: e.target.value }))}
                            className="min-h-[44px] min-w-0 max-w-full flex-1 rounded-lg border border-gray-200 bg-white px-2 text-[11px]"
                          >
                            <option value="">An approved payment with no bank money yet…</option>
                            {c.candidates.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                          <button type="button" disabled={busy || !pick[c.id]} onClick={() => void business(c.id)} className="min-h-[44px] rounded-lg bg-tm-navy px-3 text-[11px] font-bold text-white disabled:opacity-50">
                            Link
                          </button>
                        </>
                      )}
                      <button type="button" disabled={busy} onClick={() => void personal(c.id)} className="min-h-[44px] rounded-lg border border-gray-200 bg-white px-3 text-[11px] font-bold text-slate-700 disabled:opacity-50">
                        Personal
                      </button>
                    </div>
                    {/* Or find the member: links the money and activates what it paid for. */}
                    <LinkBankCredit credit={creditFor(c)} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}

