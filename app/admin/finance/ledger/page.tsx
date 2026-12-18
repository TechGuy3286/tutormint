import { Download, FileText, Lock } from 'lucide-react'

import { requireOwnerOnly } from '@/lib/adminAuth'
import { pkDayKey } from '@/lib/datetime'
import { buildLedgerReport } from '@/lib/ledgerReport'
import {
  KIND_LABEL,
  LEDGER_OPEN_FROM,
  PARTY_SHORT,
  entryDateLabel,
  isLocked,
  monthLabel,
  owedLine,
  parsePeriod,
  partiesLine,
  periodQuery,
  rs,
  type LedgerEntry,
} from '@/lib/ledgerCore'
import { AddEntry, CategoryAdder, EntryActions, PeriodPicker, SplitSettings } from './LedgerClient'

// Admin → Marketplace → Finance → Partners' ledger (PR-32). STRICTLY the single
// Owner: every other role — the Project Managers included — never sees the
// menu item and is sent away from this page; every route answers 403 and the
// database lets nobody else read the tables (migration 255).
//
// Every figure comes from lib/ledgerCore (one helper; `npm run check:ledger`
// recomputes each from the raw entries). Entries dated before 1 Jan 2027 are
// locked: view and download only.

export const dynamic = 'force-dynamic'

const card = 'space-y-3 rounded-2xl border border-gray-200 bg-white p-4 sm:p-5'
const th = 'p-2 text-left text-[11px] font-bold text-gray-600'
const td = 'p-2 text-xs text-slate-700'

export default async function PartnersLedgerPage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; d?: string; m?: string; y?: string; from?: string; to?: string }>
}) {
  await requireOwnerOnly()
  const today = pkDayKey(new Date())
  const period = parsePeriod(await searchParams, today)
  const { totals: t, settings, categories, split, firstDay } = await buildLedgerReport(period)
  const q = periodQuery(period)
  const canAdd = today >= LEDGER_OPEN_FROM

  const periodOwed = t.periodOwedNet
  const periodOwedText = periodOwed === 0 ? 'No change this period' : periodOwed > 0 ? `+${rs(periodOwed)} towards Mohsin owing Alee` : `+${rs(-periodOwed)} towards Alee owing Mohsin`

  return (
    <div className="mx-auto max-w-5xl space-y-5" data-partners-ledger="">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl space-y-1">
          <p className="text-xs text-gray-600">
            Business spending, what each partner has put in, and what one partner owes the other. Only you can see this
            page. Entries before 1 January 2027 are locked: they can be viewed and downloaded, never changed.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href={`/api/admin/ledger/pdf?${q}`}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-tm-navy px-4 text-xs font-bold text-white"
          >
            <FileText aria-hidden size={14} /> Download PDF
          </a>
          <a
            href={`/api/admin/ledger/csv?${q}`}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-4 text-xs font-bold text-slate-700"
          >
            <Download aria-hidden size={14} /> Download CSV
          </a>
        </div>
      </header>

      <PeriodPicker period={period} today={today} firstDay={firstDay} />

      {/* Summary cards */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Summary">
        <div className={card}>
          <p className="text-[11px] font-bold text-gray-600">Business spending · {period.label}</p>
          <p className="text-xl font-black text-tm-navy" data-ledger-spending="">{rs(t.spending)}</p>
          <p className="text-[11px] text-gray-600">{t.business.filter((e) => e.kind === 'expense').length} expenses this period</p>
        </div>
        {(['alee', 'mohsin'] as const).map((p) => (
          <div key={p} className={card}>
            <p className="text-[11px] font-bold text-gray-600">{PARTY_SHORT[p]} · investment</p>
            <p className="text-xl font-black text-tm-navy" data-ledger-investment={p}>{rs(t.investment[p])}</p>
            <p className="text-[11px] text-gray-600">
              Share {t.share[p]} · {t.periodInvestment[p] === 0 ? 'no change this period' : `${t.periodInvestment[p] > 0 ? '+' : ''}${rs(t.periodInvestment[p])} this period`}
            </p>
          </div>
        ))}
        <div className={card}>
          <p className="text-[11px] font-bold text-gray-600">Amount owed</p>
          <p className="text-xl font-black text-tm-red" data-ledger-owed="">{owedLine(t.owed)}</p>
          <p className="text-[11px] text-gray-600">{periodOwedText}</p>
        </div>
      </section>
      <p className="-mt-2 text-[11px] text-gray-600">
        Investment and amount owed count every entry from the first one up to {monthOrDay(period.to)}. Spending is this period only.
        Transfers this period, net: {rs(t.transfersNet)}.
      </p>

      {/* Profit split (Owner's switch) */}
      {split && (
        <section className={card} aria-label="Profit after expenses">
          <h2 className="text-sm font-black text-tm-navy">Profit after expenses · {period.label}</h2>
          <dl className="grid grid-cols-1 gap-2 text-xs text-slate-700 sm:grid-cols-3">
            <div>
              <dt className="text-gray-600">Money earned</dt>
              <dd className="text-base font-black text-tm-navy">{rs(split.earned)}</dd>
            </div>
            <div>
              <dt className="text-gray-600">Business expenses</dt>
              <dd className="text-base font-black text-tm-navy">{rs(split.expenses)}</dd>
            </div>
            <div>
              <dt className="text-gray-600">{split.loss ? 'Loss' : 'Profit'}</dt>
              <dd className={`text-base font-black ${split.loss ? 'text-tm-red' : 'text-tm-green-deep'}`}>{rs(Math.abs(split.profit))}</dd>
            </div>
          </dl>
          {split.loss ? (
            <p className="text-xs font-bold text-tm-red">A loss: no share is paid out.</p>
          ) : (
            <ul className="space-y-1 text-xs text-slate-700">
              {(['alee', 'mohsin'] as const).map((p) => (
                <li key={p}>
                  <span className="font-bold">{PARTY_SHORT[p]}</span> ({split.pct[p]}%): {rs(split.shares[p].share)}
                  {split.deductOwed && split.shares[p].owedDeducted > 0 && (
                    <> · after what {PARTY_SHORT[p]} owes ({rs(split.shares[p].owedDeducted)} deducted): <span className="font-bold">{rs(split.shares[p].afterOwed)}</span></>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="text-[11px] text-gray-600">Money earned = approved payments received in the period (the Finance rule; refunds left out).</p>
        </section>
      )}

      {/* Spending by category */}
      <section className={card} aria-label="Spending by category">
        <h2 className="text-sm font-black text-tm-navy">Spending by category</h2>
        {t.byCategory.length === 0 ? (
          <p className="text-xs text-gray-600">No business spending in this period. Choose another period above{canAdd ? ' or add an entry below' : ''}.</p>
        ) : (
          <ul className="space-y-2">
            {t.byCategory.map((c) => (
              <li key={c.category} className="space-y-1">
                <div className="flex justify-between gap-2 text-xs text-slate-700">
                  <span className="font-bold">{c.category}</span>
                  <span>
                    {rs(c.amount)} · {c.share}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-tm-tint-navy" aria-hidden>
                  <div className="h-2 rounded-full bg-tm-navy" style={{ width: `${Math.max(1, Math.round((c.amount / t.spending) * 100))}%` }} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Month by month */}
      {t.months.length > 0 && t.spending > 0 && (
        <section className={card} aria-label="Month by month">
          <h2 className="text-sm font-black text-tm-navy">Month by month</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className={th}>Month</th>
                  {t.monthCategories.map((c) => (
                    <th key={c} className={`${th} text-right`}>
                      {c}
                    </th>
                  ))}
                  <th className={`${th} text-right`}>Total</th>
                </tr>
              </thead>
              <tbody>
                {t.months.map((m) => (
                  <tr key={m.month} className="border-b border-gray-100 even:bg-tm-bg">
                    <td className={`${td} font-bold`}>{monthLabel(m.month, false)}</td>
                    {t.monthCategories.map((c) => (
                      <td key={c} className={`${td} text-right`}>
                        {m.byCategory[c] ? rs(m.byCategory[c]) : '—'}
                      </td>
                    ))}
                    <td className={`${td} text-right font-bold`}>{rs(m.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Entries */}
      <section className={card} aria-label="Business entries">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-black text-tm-navy">Business entries · {period.label}</h2>
          <AddEntry categories={categories} canAdd={canAdd} />
        </div>
        <EntryTable entries={t.business} categories={categories} today={today} />
        {t.business.length === 0 && <p className="text-xs text-gray-600">No business entries in this period. Choose another period above.</p>}
      </section>

      <section className={card} aria-label="Personal amounts, repayments and transfers">
        <h2 className="text-sm font-black text-tm-navy">Personal amounts, repayments and transfers</h2>
        <p className="text-[11px] text-gray-600">Kept apart so the business totals stay clean. None of these is business spending.</p>
        <EntryTable entries={t.side} categories={categories} today={today} />
        {t.side.length === 0 && <p className="text-xs text-gray-600">None in this period.</p>}
      </section>

      {t.voided.length > 0 && (
        <section className={card} aria-label="Voided entries">
          <h2 className="text-sm font-black text-tm-navy">Voided · not in any total</h2>
          <ul className="space-y-1">
            {t.voided.map((e) => (
              <li key={e.id} className="text-xs text-slate-700">
                <span className="line-through">
                  {entryDateLabel(e)} · {e.detail} · {rs(e.amount)}
                </span>{' '}
                <span className="text-gray-600">— voided: {e.voidReason}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Owner settings */}
      <section className={card} aria-label="Settings">
        <h2 className="text-sm font-black text-tm-navy">Settings</h2>
        <SplitSettings initial={settings} />
        <CategoryAdder categories={categories} />
      </section>
    </div>
  )
}

function monthOrDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return `${d} ${monthLabel(`${y}-${String(m).padStart(2, '0')}`)}`
}

function EntryTable({ entries, categories, today }: { entries: LedgerEntry[]; categories: string[]; today: string }) {
  if (entries.length === 0) return null
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse">
        <thead>
          <tr className="border-b border-gray-200">
            <th className={th}>Date</th>
            <th className={th}>Detail</th>
            <th className={th}>Type</th>
            <th className={th}>Category</th>
            <th className={th}>Paid by</th>
            <th className={`${th} text-right`}>Amount</th>
            <th className={th}>
              <span className="sr-only">Receipt and actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.id} className="border-b border-gray-100 align-top even:bg-tm-bg" data-ledger-entry={e.id}>
              <td className={`${td} whitespace-nowrap`}>
                {entryDateLabel(e)}
                {e.monthOnly && <span className="block text-[10px] text-gray-600">month only</span>}
              </td>
              <td className={td}>
                {e.detail}
                {e.note && <span className="block text-[11px] text-gray-600">{e.note}</span>}
              </td>
              <td className={td}>{KIND_LABEL[e.kind]}</td>
              <td className={td}>{e.category ?? '—'}</td>
              <td className={td}>{partiesLine(e)}</td>
              <td className={`${td} whitespace-nowrap text-right font-bold`}>{rs(e.amount)}</td>
              <td className={`${td} whitespace-nowrap`}>
                {isLocked(e.date) ? (
                  <span className="inline-flex items-center gap-2">
                    {e.hasReceipt && <ReceiptLink id={e.id} />}
                    <span className="inline-flex items-center gap-1 text-[11px] text-gray-600" title="2026 entries are locked">
                      <Lock aria-hidden size={12} /> Locked
                    </span>
                  </span>
                ) : (
                  <EntryActions entry={e} categories={categories} today={today} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ReceiptLink({ id }: { id: string }) {
  return (
    <a href={`/api/admin/ledger/entries/${id}/receipt`} target="_blank" rel="noopener" className="inline-flex min-h-[32px] items-center text-tm-navy" aria-label="Open receipt">
      <FileText aria-hidden size={14} />
    </a>
  )
}

