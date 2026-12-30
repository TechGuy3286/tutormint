'use client'

import { Ban, Gift, Plus } from 'lucide-react'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { adminFetch } from '@/components/admin/adminFetch'
import { useToast } from '@/components/ui/Toast'
import { useConfirm } from '@/components/ui/ConfirmDialog'
import { useAdminReadOnly } from '@/components/admin/ReadOnly'
import Typeahead from '@/components/search/Typeahead'
import DeletedUserName from '@/components/admin/DeletedUserName'
import { formatDate } from '@/lib/datetime'
import { daysLeftLabel, PAID_PLAN_CODES, PLAN_LABEL, PLAN_TABS, type PaidPlanCode, type PlanScreenRow, type PlanTab, type PlanWho } from '@/lib/plansScreenCore'

// Admin → Plans (PR-45 Part A). The list of members with a paid plan, its
// tabs / filters / search (kept in the address), Revoke on each active row and
// "Grant a plan" (a member search, then the grant form). No rupee amount.

export type PlanRow = {
  code: string
  name: string
  audience: string
  displayed_quota: string | null
}

type GrantTarget = {
  id: string
  name: string
  role: string
  phoneMasked: string | null
  emailMasked: string | null
  activePlan: string | null
  expiresAt: string | null
}

const pill = (on: boolean) =>
  `inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold ${
    on ? 'border-tm-navy bg-tm-navy text-white' : 'border-gray-200 bg-white text-slate-700 hover:border-tm-navy'
  }`

export default function PlanGrantClient({
  plans,
  rows,
  counts,
  tab,
  plan,
  who,
  q,
  nowMs,
  canMutate: canMutateProp,
}: {
  plans: PlanRow[]
  rows: PlanScreenRow[]
  counts: Record<PlanTab, number>
  tab: PlanTab
  plan: PaidPlanCode | 'all'
  who: PlanWho
  q: string
  nowMs: number
  canMutate: boolean
}) {
  const router = useRouter()
  const pathname = usePathname()
  // A view-only (Partner) session sees the list but cannot grant or revoke.
  const readOnly = useAdminReadOnly()
  const canMutate = canMutateProp && !readOnly
  const toast = useToast()
  const confirm = useConfirm()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [granting, setGranting] = useState(false)

  const href = (next: Partial<{ tab: PlanTab; plan: string; who: string; q: string }>) => {
    const p = new URLSearchParams()
    const v = { tab, plan, who, q, ...next }
    if (v.tab !== 'active') p.set('tab', v.tab)
    if (v.plan !== 'all') p.set('plan', v.plan)
    if (v.who !== 'all') p.set('who', v.who)
    if (v.q.trim()) p.set('q', v.q.trim())
    const s = p.toString()
    return s ? `${pathname}?${s}` : pathname
  }

  // The search is debounced by the typeahead; the server runs it (mobiles never
  // reach the browser unmasked).
  const lastQ = useRef(q)
  const onSearch = (next: string) => {
    if (next.trim() === lastQ.current.trim()) return
    lastQ.current = next
    router.replace(href({ q: next }), { scroll: false })
  }

  const revoke = async (r: PlanScreenRow) => {
    const ok = await confirm({
      title: `Revoke ${r.name}'s plan?`,
      body: 'Their active plan ends now and the plan powers switch off. Nothing else is deleted.',
      confirmLabel: 'Revoke',
    })
    if (!ok) return
    setBusyId(r.userId)
    const { ok: done, data } = await adminFetch<{ error?: string; revoked?: number }>('/api/admin/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: r.userId, action: 'revoke', note: '' }),
    })
    setBusyId(null)
    if (!done) {
      toast.error(data.error ?? 'Could not revoke the plan.')
      return
    }
    toast.success(`Plan revoked for ${r.name}.`)
    router.refresh()
  }

  return (
    <div className="space-y-4" data-plans-screen="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-black text-tm-navy">Plans</h2>
        {canMutate && (
          <button
            type="button"
            onClick={() => setGranting(true)}
            data-grant-plan=""
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-tm-green-deep px-4 text-xs font-bold text-white hover:bg-tm-green-deep-hover"
          >
            <Plus aria-hidden size={14} />
            Grant a plan
          </button>
        )}
      </div>

      {!canMutate && (
        <p className="p-3 bg-tm-tint-gold border border-tm-gold/30 text-tm-gold-ink text-xs font-bold rounded-xl">
          Read-only: your admin role can view plans but not change them.
        </p>
      )}

      <nav className="flex flex-wrap gap-2" aria-label="Plan tabs" data-plan-tabs="">
        {PLAN_TABS.map((t) => (
          <Link key={t.key} href={href({ tab: t.key })} scroll={false} className={pill(tab === t.key)} aria-current={tab === t.key ? 'page' : undefined}>
            {t.label}
            <span className="tabular-nums">{counts[t.key]}</span>
          </Link>
        ))}
      </nav>

      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <Typeahead
          initialQuery={q}
          placeholder="Search by name, email or mobile…"
          ariaLabel="Search members with a plan"
          suggest={false}
          onQueryChange={onSearch}
        />
        <select
          aria-label="Plan type"
          value={plan}
          onChange={(e) => router.replace(href({ plan: e.target.value }), { scroll: false })}
          className="min-h-[44px] rounded-xl border border-gray-200 bg-white px-3 text-xs font-bold text-slate-700"
        >
          <option value="all">All plans</option>
          {PAID_PLAN_CODES.map((c) => (
            <option key={c} value={c}>
              {PLAN_LABEL[c]}
            </option>
          ))}
        </select>
        <select
          aria-label="Tutor or parent"
          value={who}
          onChange={(e) => router.replace(href({ who: e.target.value }), { scroll: false })}
          className="min-h-[44px] rounded-xl border border-gray-200 bg-white px-3 text-xs font-bold text-slate-700"
        >
          <option value="all">Tutors and parents</option>
          <option value="tutor">Tutors</option>
          <option value="parent">Parents</option>
        </select>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-2xl border border-gray-200 bg-white p-4 text-xs text-slate-700">
          {q || plan !== 'all' || who !== 'all'
            ? 'No member matches these filters. Clear the search or pick another plan type.'
            : tab === 'expired'
              ? 'No past paid plans yet. Plans that end will show here.'
              : 'No member has a current paid plan. Use "Grant a plan" or wait for a payment to be approved.'}
        </p>
      ) : (
        <ul className="space-y-2" data-plan-rows="">
          {rows.map((r) => (
            <li key={r.subscriptionId} className="flex flex-wrap items-center gap-3 rounded-2xl border border-gray-200 bg-white p-3 sm:p-4" data-plan-row={r.state}>
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-sm font-black text-tm-navy">
                  {r.erasedAt ? (
                    <DeletedUserName erasedAt={r.erasedAt} avatar={false} />
                  ) : (
                    <Link href={`/admin/users/${r.userId}?from=/admin/plans`} className="hover:underline">
                      {r.name}
                    </Link>
                  )}
                  <span className="font-semibold text-slate-700"> · {r.who} · {r.plan}</span>
                </p>
                {!r.erasedAt && (r.phoneMasked || r.emailMasked) && (
                  <p className="text-[11px] text-slate-700">{[r.phoneMasked, r.emailMasked].filter(Boolean).join(' · ')}</p>
                )}
                <p className="text-[11px] text-slate-700">
                  Start {r.startsAt ? formatDate(r.startsAt) : '—'} · Expiry {r.state === 'waiting' || !r.expiresAt ? '—' : formatDate(r.expiresAt)} ·{' '}
                  <span className={`font-bold ${r.expiring ? 'text-tm-red' : 'text-tm-navy'}`}>{daysLeftLabel(r, nowMs, formatDate)}</span>
                </p>
              </div>
              <span
                className={`shrink-0 rounded-lg border px-2 py-1 text-[11px] font-bold ${
                  r.source === 'Paid' ? 'border-tm-green-deep/30 bg-tm-tint-green text-tm-green-deep' : 'border-gray-200 bg-gray-50 text-slate-700'
                }`}
                data-plan-source=""
              >
                {r.source}
              </span>
              {canMutate && (r.state === 'current' || r.state === 'waiting') && !r.erasedAt && (
                <button
                  type="button"
                  onClick={() => void revoke(r)}
                  disabled={busyId === r.userId}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-tm-red px-3 text-xs font-bold text-white hover:bg-tm-red-hover disabled:opacity-50"
                >
                  <Ban aria-hidden size={13} />
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {granting && <GrantDialog plans={plans} onClose={() => setGranting(false)} onDone={() => router.refresh()} />}
    </div>
  )
}

/** "Grant a plan": search every member, then the existing grant form. */
function GrantDialog({ plans, onClose, onDone }: { plans: PlanRow[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [search, setSearch] = useState('')
  // Results are kept with the words they answer; shorter than 2 letters shows none.
  const [answer, setAnswer] = useState<{ term: string; items: GrantTarget[] } | null>(null)
  const term = search.trim()
  const found = term.length >= 2 && answer?.term === term ? answer.items : null
  const [open, setOpen] = useState<GrantTarget | null>(null)
  const [planCode, setPlanCode] = useState('')
  const [days, setDays] = useState('30')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (term.length < 2) return
    let gone = false
    void adminFetch<{ items?: GrantTarget[] }>(`/api/admin/plans?search=${encodeURIComponent(term)}`).then(({ ok, data }) => {
      if (!gone) setAnswer({ term, items: ok ? (data.items ?? []) : [] })
    })
    return () => {
      gone = true
    }
  }, [term])

  // Only plans matching the chosen member's audience are offered (no price).
  const eligiblePlans = useMemo(() => {
    if (!open) return []
    const audience = open.role === 'tutor' ? 'tutor' : 'parent'
    return plans.filter((p) => p.audience === audience)
  }, [open, plans])

  async function grant() {
    if (!open) return
    setBusy(true)
    setErr('')
    const { ok, data: json } = await adminFetch<{ error?: string; expiresAt?: string }>('/api/admin/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: open.id, action: 'grant', planCode, days: Number(days), note }),
    })
    setBusy(false)
    if (!ok) {
      setErr(json.error ?? 'Action failed.')
      toast.error(json.error ?? 'Action failed.')
      return
    }
    toast.success(`Plan granted to ${open.name}.`)
    onDone()
    onClose()
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-tm-black/50 flex items-end sm:items-center sm:justify-center"
      role="dialog"
      aria-modal="true"
      aria-label="Grant a plan"
      onClick={onClose}
    >
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[100dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-black text-tm-navy truncate">{open ? open.name : 'Grant a plan'}</h2>
            <p className="text-[11px] text-slate-700 truncate">
              {open
                ? `${open.role} · current: ${open.activePlan ?? 'none'}${open.expiresAt ? ` (until ${formatDate(open.expiresAt)})` : ''}`
                : 'Find the member by name, email or mobile.'}
            </p>
          </div>
          <button onClick={onClose} className="text-gray-500 text-xl min-h-[44px] px-2" aria-label="Close">
            ×
          </button>
        </div>

        {!open ? (
          <div className="space-y-2" data-grant-search="">
            <Typeahead placeholder="Search by name, email or mobile…" ariaLabel="Search members to grant a plan" suggest={false} autoFocus onQueryChange={setSearch} />
            {found && found.length === 0 && <p className="text-xs text-slate-700">No member found. Try another spelling or the mobile number.</p>}
            <ul className="space-y-2">
              {(found ?? []).map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(m)
                      setPlanCode('')
                      setDays('30')
                      setNote('')
                      setErr('')
                    }}
                    className="flex min-h-[44px] w-full items-center gap-3 rounded-2xl border border-gray-200 bg-white p-3 text-left hover:border-tm-navy"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-black text-tm-navy">{m.name}</span>
                      <span className="block truncate text-[11px] text-slate-700">{[m.role, m.phoneMasked, m.emailMasked].filter(Boolean).join(' · ')}</span>
                    </span>
                    <span className="shrink-0 text-[11px] font-bold text-slate-700">{m.activePlan ?? 'none'}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            <div className="space-y-1">
              <label htmlFor="plan" className="text-[11px] font-bold text-tm-navy">
                Plan ({open.role === 'tutor' ? 'tutor' : 'parent'} plans only)
              </label>
              <select
                id="plan"
                value={planCode}
                onChange={(e) => setPlanCode(e.target.value)}
                className="w-full min-h-[44px] p-3 bg-tm-bg border border-gray-200 rounded-xl text-sm outline-none focus:border-tm-navy"
              >
                <option value="">Select a plan…</option>
                {eligiblePlans.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name}
                    {p.displayed_quota ? ` (${p.displayed_quota})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="days" className="text-[11px] font-bold text-tm-navy">
                Duration (days)
              </label>
              <input
                id="days"
                type="number"
                min={1}
                max={3650}
                value={days}
                onChange={(e) => setDays(e.target.value)}
                className="w-full min-h-[44px] p-3 bg-tm-bg border border-gray-200 rounded-xl text-sm outline-none focus:border-tm-navy"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="note" className="text-[11px] font-bold text-tm-navy">
                Note (recorded in the audit log)
              </label>
              <input
                id="note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="w-full min-h-[44px] p-3 bg-tm-bg border border-gray-200 rounded-xl text-sm outline-none focus:border-tm-navy"
              />
            </div>

            {err && <p className="text-[11px] font-bold text-tm-red">{err}</p>}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setOpen(null)}
                className="min-h-[44px] rounded-xl border border-gray-200 py-3 text-xs font-bold text-slate-700"
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => void grant()}
                disabled={busy || !planCode}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] py-3 bg-tm-green-deep hover:bg-tm-green-deep-hover text-white text-xs font-bold rounded-xl disabled:opacity-50"
              >
                <Gift aria-hidden size={13} />
                Grant
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
