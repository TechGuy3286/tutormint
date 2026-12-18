'use client'

// Partners' ledger (PR-32) — the browser half: the period picker, Add / Edit
// entry, Void (with a reason), receipt upload, the profit-split setting,
// "Add a category" and (PR-33) "Close <year>". STRICTLY the single Owner: the page is never served to
// anyone else, and every route refuses anyone else (403) as well.
//
// The rules are lib/ledgerCore's (entryProblem, settingsProblem) — the same
// ones the server applies before the database checks them again.

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { ChevronRight, FileText, Lock, Pencil, Plus, Upload, X, XCircle } from 'lucide-react'

import { LEDGER_MUTED_CLASS, LEDGER_THEME, type LedgerTone } from '@/lib/ledgerTheme'

import { adminFetch } from '@/components/admin/adminFetch'
import { useToast } from '@/components/ui/Toast'
import { useConfirm } from '@/components/ui/ConfirmDialog'
import { RECEIPT_ACCEPT } from '@/lib/payments/receiptCore'
import {
  CLOSE_YEAR_WARNING,
  KIND_LABEL,
  LEDGER_KINDS,
  PARTY_NAME,
  entryProblem,
  firstOpenDay,
  periodQuery,
  settingsProblem,
  type EntryInput,
  type LedgerEntry,
  type LedgerKind,
  type LedgerPeriod,
  type LedgerSettings,
  type Party,
  type PeriodKind,
} from '@/lib/ledgerCore'

const input = 'min-h-[44px] w-full rounded-xl border border-gray-200 bg-white px-3 text-xs text-slate-700'
const label = 'space-y-1 text-[11px] font-bold text-gray-600'
const btn = 'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-bold'

// ------------------------------------------------------------------ period

export function PeriodPicker({ period, today, firstDay }: { period: LedgerPeriod; today: string; firstDay: string | null }) {
  const router = useRouter()
  const [kind, setKind] = useState<PeriodKind>(period.kind)
  const [from, setFrom] = useState(period.from)
  const [to, setTo] = useState(period.to)
  const firstYear = Number((firstDay ?? today).slice(0, 4))
  const years: string[] = []
  for (let y = Number(today.slice(0, 4)) + 1; y >= firstYear; y--) years.push(String(y))

  const go = (p: LedgerPeriod) => router.push(`/admin/finance/ledger?${periodQuery(p)}`)
  const mk = (k: PeriodKind, f: string, t: string): LedgerPeriod => ({ kind: k, from: f, to: t, label: '', fileKey: '' })
  const lastDay = (ym: string) => {
    const [y, m] = ym.split('-').map(Number)
    return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
  }

  const changeKind = (k: PeriodKind) => {
    setKind(k)
    if (k === 'day') go(mk('day', today, today))
    else if (k === 'month') go(mk('month', `${today.slice(0, 7)}-01`, lastDay(today.slice(0, 7))))
    else if (k === 'year') go(mk('year', `${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`))
  }

  return (
    <div className="flex flex-wrap items-end gap-2 rounded-2xl border border-gray-200 bg-white p-3" data-ledger-period="">
      <label className={label}>
        <span>Period</span>
        <select className={input} value={kind} onChange={(e) => changeKind(e.target.value as PeriodKind)}>
          <option value="day">One day</option>
          <option value="month">One month</option>
          <option value="range">Custom dates</option>
          <option value="year">Whole year</option>
        </select>
      </label>
      {kind === 'day' && (
        <label className={label}>
          <span>Day</span>
          <input type="date" className={input} value={period.kind === 'day' ? period.from : today} onChange={(e) => e.target.value && go(mk('day', e.target.value, e.target.value))} />
        </label>
      )}
      {kind === 'month' && (
        <label className={label}>
          <span>Month</span>
          <input
            type="month"
            className={input}
            value={period.kind === 'month' ? period.from.slice(0, 7) : today.slice(0, 7)}
            onChange={(e) => e.target.value && go(mk('month', `${e.target.value}-01`, lastDay(e.target.value)))}
          />
        </label>
      )}
      {kind === 'year' && (
        <label className={label}>
          <span>Year</span>
          <select className={input} value={period.kind === 'year' ? period.from.slice(0, 4) : today.slice(0, 4)} onChange={(e) => go(mk('year', `${e.target.value}-01-01`, `${e.target.value}-12-31`))}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
      )}
      {kind === 'range' && (
        <>
          <label className={label}>
            <span>From</span>
            <input
              type="date"
              className={input}
              value={from}
              onChange={(e) => {
                setFrom(e.target.value)
                if (e.target.value && to) go(mk('range', e.target.value, to))
              }}
            />
          </label>
          <label className={label}>
            <span>To</span>
            <input
              type="date"
              className={input}
              value={to}
              onChange={(e) => {
                setTo(e.target.value)
                if (e.target.value && from) go(mk('range', from, e.target.value))
              }}
            />
          </label>
        </>
      )}
      <p className="pb-3 text-xs font-bold text-tm-navy">{period.label}</p>
    </div>
  )
}

// ------------------------------------------------------------------ entry form

const PAID_BY: Record<LedgerKind, Party[]> = {
  expense: ['alee', 'mohsin', 'company'],
  contribution: ['alee', 'mohsin'],
  contribution_returned: ['company'],
  personal: ['alee', 'mohsin'],
  repayment: ['alee', 'mohsin'],
  transfer: ['alee', 'mohsin', 'company'],
}

const FOR_LABEL: Partial<Record<LedgerKind, string>> = {
  contribution_returned: 'Returned to',
  personal: 'Paid for (the amount is now due from them)',
  repayment: 'Repaid to',
  transfer: 'To',
}

/** The "for" options a kind allows, given who paid. */
function forOptions(kind: LedgerKind, paidBy: Party): Party[] {
  if (kind === 'contribution_returned') return ['alee', 'mohsin']
  if (kind === 'personal' || kind === 'repayment') return paidBy === 'alee' ? ['mohsin'] : ['alee']
  if (kind === 'transfer') return paidBy === 'company' ? ['alee', 'mohsin'] : ['company']
  return []
}

function shape(kind: LedgerKind, paidBy: Party, forParty: Party | null): { paidBy: Party; forParty: Party | null } {
  const pb = PAID_BY[kind].includes(paidBy) ? paidBy : PAID_BY[kind][0]
  const opts = forOptions(kind, pb)
  return { paidBy: pb, forParty: opts.length === 0 ? null : forParty && opts.includes(forParty) ? forParty : opts[0] }
}

function EntryForm({ initial, categories, closedYears, onDone, id }: { initial: EntryInput; categories: string[]; closedYears: number[]; onDone: () => void; id?: string }) {
  const router = useRouter()
  const toast = useToast()
  const [v, setV] = useState<EntryInput>(initial)
  const [amount, setAmount] = useState(initial.amount ? String(initial.amount) : '')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const entry: EntryInput = { ...v, amount: /^\d+$/.test(amount.replace(/,/g, '')) ? Number(amount.replace(/,/g, '')) : NaN }
  const problem = entryProblem(entry, new Set(categories), closedYears)

  const setKind = (kind: LedgerKind) => setV((x) => ({ ...x, kind, category: kind === 'expense' ? x.category : null, ...shape(kind, x.paidBy, x.forParty) }))
  const setPaidBy = (paidBy: Party) => setV((x) => ({ ...x, ...shape(x.kind, paidBy, x.forParty) }))

  const save = async () => {
    if (problem) {
      setError(problem)
      return
    }
    setBusy(true)
    setError(null)
    const { ok, data } = await adminFetch<{ error?: string; id?: string }>(id ? `/api/admin/ledger/entries/${id}` : '/api/admin/ledger/entries', {
      method: id ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...entry, note: entry.note?.trim() ? entry.note : null }),
    })
    if (!ok) {
      setBusy(false)
      setError(data?.error ?? 'That did not save. Please try again.')
      return
    }
    const entryId = id ?? data?.id
    if (file && entryId) {
      const fd = new FormData()
      fd.set('file', file)
      const up = await adminFetch<{ error?: string }>(`/api/admin/ledger/entries/${entryId}/receipt`, { method: 'POST', body: fd })
      if (!up.ok) toast.error(up.data?.error ?? 'The entry saved, but the receipt did not upload. Try again from the entry.')
    }
    setBusy(false)
    toast.success(id ? 'Entry updated.' : 'Entry added.')
    onDone()
    router.refresh()
  }

  const forOpts = forOptions(v.kind, v.paidBy)
  return (
    <div className="grid grid-cols-1 gap-3 rounded-xl border border-gray-200 bg-tm-bg p-3 sm:grid-cols-2" data-ledger-form="">
      <label className={label}>
        <span>Date</span>
        <input type="date" min={firstOpenDay(closedYears)} className={input} value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} />
      </label>
      <label className={label}>
        <span>Amount (Rs, whole rupees)</span>
        <input inputMode="numeric" className={input} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="e.g. 5000" />
      </label>
      <label className={label}>
        <span>Type</span>
        <select className={input} value={v.kind} onChange={(e) => setKind(e.target.value as LedgerKind)}>
          {LEDGER_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </label>
      {v.kind === 'expense' ? (
        <label className={label}>
          <span>Category</span>
          <select className={input} value={v.category ?? ''} onChange={(e) => setV({ ...v, category: e.target.value || null })}>
            <option value="">Choose…</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <div className="hidden sm:block" />
      )}
      <label className={label}>
        <span>{v.kind === 'transfer' ? 'From' : 'Paid by'}</span>
        <select className={input} value={v.paidBy} onChange={(e) => setPaidBy(e.target.value as Party)}>
          {PAID_BY[v.kind].map((p) => (
            <option key={p} value={p}>
              {PARTY_NAME[p]}
            </option>
          ))}
        </select>
      </label>
      {forOpts.length > 0 ? (
        <label className={label}>
          <span>{FOR_LABEL[v.kind] ?? 'For'}</span>
          <select className={input} value={v.forParty ?? ''} onChange={(e) => setV({ ...v, forParty: e.target.value as Party })}>
            {forOpts.map((p) => (
              <option key={p} value={p}>
                {PARTY_NAME[p]}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <div className="hidden sm:block" />
      )}
      <label className={`${label} sm:col-span-2`}>
        <span>Detail</span>
        <input className={input} maxLength={200} value={v.detail} onChange={(e) => setV({ ...v, detail: e.target.value })} placeholder="What it was for" />
      </label>
      <label className={`${label} sm:col-span-2`}>
        <span>Note (optional)</span>
        <input className={input} maxLength={600} value={v.note ?? ''} onChange={(e) => setV({ ...v, note: e.target.value })} />
      </label>
      <label className={`${label} sm:col-span-2`}>
        <span>Receipt (optional, image or PDF, up to 4 MB — only you can open it)</span>
        <input type="file" accept={RECEIPT_ACCEPT} className="text-xs text-slate-700" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      {error && <p className="text-xs font-bold text-tm-red sm:col-span-2">{error}</p>}
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <button type="button" disabled={busy} onClick={() => void save()} className={`${btn} bg-tm-navy text-white disabled:opacity-60`}>
          {busy ? 'Saving…' : id ? 'Save changes' : 'Add entry'}
        </button>
        <button type="button" disabled={busy} onClick={onDone} className={`${btn} border border-gray-200 bg-white text-slate-700`}>
          Cancel
        </button>
      </div>
    </div>
  )
}

/** Always shown at the top of the page (PR-33); the date field refuses closed years. */
export function AddEntry({ categories, closedYears, defaultDay }: { categories: string[]; closedYears: number[]; defaultDay: string }) {
  const [open, setOpen] = useState(false)
  if (!open) {
    return (
      <div data-ledger-add="">
        <button type="button" onClick={() => setOpen(true)} className={`${btn} bg-tm-navy text-white`}>
          <Plus aria-hidden size={14} /> Add entry
        </button>
      </div>
    )
  }
  const blank: EntryInput = { date: defaultDay, amount: 0, kind: 'expense', category: null, paidBy: 'alee', forParty: null, detail: '', note: null }
  return (
    <div className="w-full" data-ledger-add="">
      <EntryForm initial={blank} categories={categories} closedYears={closedYears} onDone={() => setOpen(false)} />
    </div>
  )
}

/** "Close <year>" (PR-33): asks first, then locks the whole year for good. No reopen. */
export function CloseYear({ year, blocked }: { year: number; blocked: string | null }) {
  const router = useRouter()
  const toast = useToast()
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const run = async () => {
    const yes = await confirm({ title: `Close ${year}?`, body: CLOSE_YEAR_WARNING(year), confirmLabel: `Close ${year}` })
    if (!yes) return
    setBusy(true)
    const { ok, data } = await adminFetch<{ error?: string }>('/api/admin/ledger/close-year', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ year }),
    })
    setBusy(false)
    if (!ok) return toast.error(data?.error ?? 'That did not save. Please try again.')
    toast.success(`${year} is closed.`)
    router.refresh()
  }
  return (
    <div className="space-y-1" data-ledger-close-year={year}>
      <button type="button" disabled={busy || !!blocked} onClick={() => void run()} className={`${btn} border border-tm-red bg-white text-tm-red disabled:opacity-60`}>
        <Lock aria-hidden size={14} /> {busy ? 'Closing…' : `Close ${year}`}
      </button>
      {blocked && <p className="text-[11px] text-gray-600">{blocked}</p>}
    </div>
  )
}

// ------------------------------------------------------------------ row actions

export function EntryActions({ entry, categories, closedYears }: { entry: LedgerEntry; categories: string[]; closedYears: number[] }) {
  const router = useRouter()
  const toast = useToast()
  const [mode, setMode] = useState<'none' | 'edit' | 'void'>('none')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  const uploadReceipt = async (file: File | null) => {
    if (!file) return
    setBusy(true)
    const fd = new FormData()
    fd.set('file', file)
    const { ok, data } = await adminFetch<{ error?: string }>(`/api/admin/ledger/entries/${entry.id}/receipt`, { method: 'POST', body: fd })
    setBusy(false)
    if (!ok) return toast.error(data?.error ?? 'The receipt did not upload. Please try again.')
    toast.success('Receipt attached.')
    router.refresh()
  }

  const doVoid = async () => {
    setBusy(true)
    const { ok, data } = await adminFetch<{ error?: string }>(`/api/admin/ledger/entries/${entry.id}/void`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    })
    setBusy(false)
    if (!ok) return toast.error(data?.error ?? 'That did not save. Please try again.')
    toast.success('Entry voided. It stays on record and leaves every total.')
    setMode('none')
    router.refresh()
  }

  if (entry.voidedAt) return <span className="text-[11px] text-gray-600">Voided</span>

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex items-center gap-1">
        {entry.hasReceipt && (
          <a href={`/api/admin/ledger/entries/${entry.id}/receipt`} target="_blank" rel="noopener" aria-label="Open receipt" className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center text-tm-navy">
            <FileText aria-hidden size={14} />
          </a>
        )}
        <label className="inline-flex min-h-[40px] min-w-[40px] cursor-pointer items-center justify-center text-slate-700" aria-label={entry.hasReceipt ? 'Replace receipt' : 'Attach receipt'}>
          <Upload aria-hidden size={14} />
          <input type="file" accept={RECEIPT_ACCEPT} className="sr-only" disabled={busy} onChange={(e) => void uploadReceipt(e.target.files?.[0] ?? null)} />
        </label>
        <button type="button" onClick={() => setMode(mode === 'edit' ? 'none' : 'edit')} aria-label="Edit entry" className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center text-slate-700">
          <Pencil aria-hidden size={14} />
        </button>
        <button type="button" onClick={() => setMode(mode === 'void' ? 'none' : 'void')} aria-label="Void entry" className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center text-tm-red">
          <XCircle aria-hidden size={14} />
        </button>
      </div>
      {mode === 'void' && (
        <div className="flex w-64 flex-col gap-2">
          <input className={input} value={reason} maxLength={600} onChange={(e) => setReason(e.target.value)} placeholder="Why is it wrong? (required)" aria-label="Reason for voiding" />
          <button type="button" disabled={busy || reason.trim().length < 3} onClick={() => void doVoid()} className={`${btn} bg-tm-red text-white disabled:opacity-60`}>
            {busy ? 'Voiding…' : 'Void entry'}
          </button>
        </div>
      )}
      {mode === 'edit' && (
        <div className="w-[min(36rem,80vw)] text-left">
          <EntryForm
            id={entry.id}
            categories={categories}
            closedYears={closedYears}
            initial={{ date: entry.date, amount: entry.amount, kind: entry.kind, category: entry.category, paidBy: entry.paidBy, forParty: entry.forParty, detail: entry.detail, note: entry.note }}
            onDone={() => setMode('none')}
          />
        </div>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ summary cards (PR-34)

export type Breakdown = {
  heading: string
  note: string
  cols: string[]
  /** Column indexes aligned right (amounts). */
  right: number[]
  rows: string[][]
  foot: string[] | null
  empty: string
}

/** "Monthly infrastructure" / "Monthly salaries": a tinted summary card the
 *  Owner taps to open the period's breakdown (portalled to <body>). */
export function FocusCard({
  tone,
  title,
  value,
  lines,
  breakdown,
  testId,
}: {
  tone: LedgerTone
  title: string
  value: string
  lines: string[]
  breakdown: Breakdown
  testId: string
}) {
  const [open, setOpen] = useState(false)
  const theme = LEDGER_THEME[tone]
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className={`block w-full min-w-0 space-y-1 rounded-2xl p-4 text-left sm:p-5 ${theme.cardClass}`}
        data-ledger-focus={testId}
      >
        <span className={`block text-[11px] font-bold ${LEDGER_MUTED_CLASS}`}>{title}</span>
        <span className={`block text-xl font-black ${theme.inkClass}`} data-ledger-focus-value={testId}>
          {value}
        </span>
        {lines.map((l) => (
          <span key={l} className={`block text-[11px] ${LEDGER_MUTED_CLASS}`}>
            {l}
          </span>
        ))}
        <span className={`inline-flex items-center gap-1 pt-1 text-[11px] font-bold ${theme.inkClass}`}>
          See breakdown <ChevronRight aria-hidden size={12} />
        </span>
      </button>
      {open &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center" onClick={() => setOpen(false)}>
            <div
              role="dialog"
              aria-modal="true"
              aria-label={breakdown.heading}
              className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-4 sm:p-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-black text-tm-navy">{breakdown.heading}</h2>
                  <p className="text-[11px] text-slate-700">{breakdown.note}</p>
                </div>
                <button type="button" onClick={() => setOpen(false)} className={`${btn} shrink-0 border border-gray-200 bg-white text-slate-700`} aria-label="Close">
                  <X aria-hidden size={16} />
                </button>
              </div>
              {breakdown.rows.length === 0 ? (
                <p className="mt-3 text-xs text-slate-700">{breakdown.empty}</p>
              ) : (
                <table className="mt-3 w-full border-collapse">
                  <thead>
                    <tr className="border-b border-gray-200">
                      {breakdown.cols.map((c, i) => (
                        <th key={c} className={`p-2 text-[11px] font-bold text-gray-600 ${breakdown.right.includes(i) ? 'text-right' : 'text-left'}`}>
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {breakdown.rows.map((r, j) => (
                      <tr key={j} className="border-b border-gray-100 align-top even:bg-tm-bg">
                        {r.map((cellText, i) => (
                          <td key={i} className={`p-2 text-xs text-slate-700 ${breakdown.right.includes(i) ? 'whitespace-nowrap text-right font-bold' : ''}`}>
                            {cellText}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  {breakdown.foot && (
                    <tfoot>
                      <tr className="border-t-2 border-tm-navy">
                        {breakdown.foot.map((cellText, i) => (
                          <td key={i} className={`p-2 text-xs font-black text-tm-navy ${breakdown.right.includes(i) ? 'whitespace-nowrap text-right' : ''}`}>
                            {cellText}
                          </td>
                        ))}
                      </tr>
                    </tfoot>
                  )}
                </table>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}

/** "Counts as infrastructure" — one tick per expense category (PR-34). Each
 *  change saves at once and is audited (ledger.category_infrastructure). */
export function InfraCategories({ rows }: { rows: { name: string; infrastructure: boolean }[] }) {
  const router = useRouter()
  const toast = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const toggle = async (name: string, on: boolean) => {
    setBusy(name)
    const { ok, data } = await adminFetch<{ error?: string }>('/api/admin/ledger/categories', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, infrastructure: on }),
    })
    setBusy(null)
    if (!ok) return toast.error(data?.error ?? 'That did not save. Please try again.')
    toast.success(on ? `${name} now counts as infrastructure.` : `${name} no longer counts as infrastructure.`)
    router.refresh()
  }
  return (
    <div className="space-y-2 border-t border-gray-100 pt-3" data-ledger-infra-settings="">
      <p className="text-xs font-bold text-slate-700">Counts as infrastructure</p>
      <p className="text-[11px] text-gray-600">Ticked categories make up the Monthly infrastructure card.</p>
      <ul className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        {rows.map((c) => (
          <li key={c.name}>
            <label className="flex min-h-[44px] items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                className="h-5 w-5"
                checked={c.infrastructure}
                disabled={busy !== null}
                onChange={(e) => void toggle(c.name, e.target.checked)}
              />
              {c.name}
            </label>
          </li>
        ))}
      </ul>
    </div>
  )
}

// ------------------------------------------------------------------ settings

export function SplitSettings({ initial }: { initial: LedgerSettings }) {
  const router = useRouter()
  const toast = useToast()
  const [s, setS] = useState(initial)
  const [busy, setBusy] = useState(false)
  const problem = settingsProblem(s)
  const changed = JSON.stringify(s) !== JSON.stringify(initial)

  const save = async () => {
    setBusy(true)
    const { ok, data } = await adminFetch<{ error?: string }>('/api/admin/ledger/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(s),
    })
    setBusy(false)
    if (!ok) return toast.error(data?.error ?? 'That did not save. Please try again.')
    toast.success('Profit split setting saved.')
    router.refresh()
  }

  const pctInput = (key: 'aleePct' | 'mohsinPct', name: string) => (
    <label className={label}>
      <span>{name} %</span>
      <input
        inputMode="numeric"
        className={input}
        value={String(s[key])}
        onChange={(e) => {
          const n = Number(e.target.value.replace(/\D/g, '') || '0')
          setS({ ...s, [key]: n, ...(key === 'aleePct' ? { mohsinPct: Math.max(0, 100 - n) } : { aleePct: Math.max(0, 100 - n) }) })
        }}
      />
    </label>
  )

  return (
    <div className="space-y-3" data-ledger-settings="">
      <label className="flex min-h-[44px] items-center gap-2 text-xs font-bold text-slate-700">
        <input type="checkbox" className="h-5 w-5" checked={s.splitOn} onChange={(e) => setS({ ...s, splitOn: e.target.checked })} />
        Split profit after expenses
      </label>
      <div className="grid max-w-sm grid-cols-2 gap-2">
        {pctInput('aleePct', 'Alee')}
        {pctInput('mohsinPct', 'Mohsin')}
      </div>
      <label className="flex min-h-[44px] items-center gap-2 text-xs font-bold text-slate-700">
        <input type="checkbox" className="h-5 w-5" checked={s.deductDue} onChange={(e) => setS({ ...s, deductDue: e.target.checked })} />
        Deduct amount due from the partner&apos;s profit share
      </label>
      {problem && <p className="text-xs font-bold text-tm-red">{problem}</p>}
      <button type="button" disabled={busy || !changed || !!problem} onClick={() => void save()} className={`${btn} bg-tm-navy text-white disabled:opacity-60`}>
        {busy ? 'Saving…' : 'Save setting'}
      </button>
    </div>
  )
}

export function CategoryAdder({ categories }: { categories: string[] }) {
  const router = useRouter()
  const toast = useToast()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const add = async () => {
    setBusy(true)
    const { ok, data } = await adminFetch<{ error?: string }>('/api/admin/ledger/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    })
    setBusy(false)
    if (!ok) return toast.error(data?.error ?? 'That did not save. Please try again.')
    toast.success('Category added.')
    setName('')
    router.refresh()
  }
  return (
    <div className="space-y-2 border-t border-gray-100 pt-3">
      <p className="text-xs font-bold text-slate-700">Expense categories</p>
      <p className="text-[11px] text-gray-600">{categories.join(' · ')}</p>
      <div className="flex max-w-md gap-2">
        <input className={input} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="New category name" aria-label="New category name" />
        <button type="button" disabled={busy || !name.trim()} onClick={() => void add()} className={`${btn} shrink-0 bg-tm-navy text-white disabled:opacity-60`}>
          Add category
        </button>
      </div>
    </div>
  )
}
