import { Download, FileText, Lock } from 'lucide-react'

import { requireOwnerOnly } from '@/lib/adminAuth'
import { pkDayKey } from '@/lib/datetime'
import { buildLedgerReport } from '@/lib/ledgerReport'
import {
  KIND_LABEL,
  LOCK_TEXT,
  PARTNERS,
  PARTY_SHORT,
  SALARY_CATEGORY,
  closeYearProblem,
  dueLine,
  entryDateLabel,
  entryLock,
  firstOpenDay,
  focusLines,
  focusTitle,
  monthLabel,
  nextYearToClose,
  parsePeriod,
  partiesLine,
  periodQuery,
  rs,
  type LedgerEntry,
} from '@/lib/ledgerCore'
import { LEDGER_DUE_RED_CLASS, LEDGER_MUTED_CLASS, LEDGER_THEME } from '@/lib/ledgerTheme'
import { AddEntry, CategoryAdder, CloseYear, EntryActions, FocusCard, InfraCategories, PeriodPicker, SplitSettings } from './LedgerClient'

// Admin → Marketplace → Finance → Partners' ledger (PR-32). STRICTLY the single
// Owner: every other role — the Project Managers included — never sees the
// menu item and is sent away from this page; every route answers 403 and the
// database lets nobody else read the tables (migration 255).
//
// Every figure comes from lib/ledgerCore (one helper; `npm run check:ledger`
// recomputes each from the raw entries). Closed years and imported entries are
// locked: view and download only (PR-33 — a year is open until the Owner
// presses "Close <year>").

export const dynamic = 'force-dynamic'

const card = 'space-y-3 rounded-2xl border border-gray-200 bg-white p-4 sm:p-5'
// PR-34 summary cards: a tinted ground (lib/ledgerTheme), no border except the Total cards'.
const tile = 'min-w-0 space-y-1 rounded-2xl p-4 sm:p-5'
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
  const { totals: t, settings, categories, split, firstDay, closedYears, categoryRows } = await buildLedgerReport(period)
  const q = periodQuery(period)
  const minDay = firstOpenDay(closedYears)
  const defaultDay = today >= minDay ? today : minDay
  const toClose = nextYearToClose(closedYears)

  const periodDue = t.periodDueNet
  const periodDueText = periodDue === 0 ? 'No change this period' : periodDue > 0 ? `+${rs(periodDue)} due to Alee this period` : `+${rs(-periodDue)} due to Mohsin this period`

  return (
    <div className="mx-auto max-w-5xl space-y-5" data-partners-ledger="">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl space-y-1">
          <p className="text-xs text-gray-600">
            Business spending, what each partner has put in, and the amount due between the partners. Only you can see
            this page. Imported entries and closed years are locked: they can be viewed and downloaded, never changed.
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

      {/* Always at the top, whatever period is chosen (PR-33). */}
      <AddEntry categories={categories} closedYears={closedYears} defaultDay={defaultDay} />

      <PeriodPicker period={period} today={today} firstDay={firstDay} />

      {/* Summary (PR-34): row 1 business spending, Monthly infrastructure,
          Monthly salaries; then one row of three cards per partner (PR-33).
          Colours: lib/ledgerTheme (the PDF reads the same values). */}
      <section className="space-y-3" aria-label="Summary">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3" data-ledger-row="business">
          <div className={`${tile} ${LEDGER_THEME.spending.cardClass}`}>
            <p className={`text-[11px] font-bold ${LEDGER_MUTED_CLASS}`}>Business spending · {period.label}</p>
            <p className={`text-xl font-black ${LEDGER_THEME.spending.inkClass}`} data-ledger-spending="">{rs(t.spending)}</p>
            <p className={`text-[11px] ${LEDGER_MUTED_CLASS}`}>{t.business.filter((e) => e.kind === 'expense').length} expenses this period</p>
          </div>
          <FocusCard
            tone="infra"
            testId="infra"
            title={focusTitle('Monthly infrastructure', period)}
            value={rs(t.infra.total)}
            lines={focusLines(t.infra)}
            breakdown={{
              heading: `Infrastructure by category · ${period.label}`,
              note: `Categories ticked "Counts as infrastructure": ${t.infraCategories.join(', ') || 'none'}.`,
              cols: ['Category', 'Amount', 'Share'],
              right: [1, 2],
              rows: t.infra.byCategory.map((c) => [c.category, rs(c.amount), c.share]),
              foot: t.infra.total > 0 ? ['Total', rs(t.infra.total), '100%'] : null,
              empty: 'No infrastructure spending in this period.',
            }}
          />
          <FocusCard
            tone="salaries"
            testId="salaries"
            title={focusTitle('Monthly salaries', period)}
            value={rs(t.salaries.total)}
            lines={focusLines(t.salaries)}
            breakdown={{
              heading: `Salaries · ${period.label}`,
              note: `Business expenses in ${SALARY_CATEGORY}.`,
              cols: ['Date', 'Staff / detail', 'Amount'],
              right: [2],
              rows: t.salaries.entries.map((e) => [entryDateLabel(e), e.detail, rs(e.amount)]),
              foot: t.salaries.total > 0 ? ['', 'Total', rs(t.salaries.total)] : null,
              empty: 'No salary entries in this period.',
            }}
          />
        </div>
        {PARTNERS.map((p) => {
          const tone = LEDGER_THEME[p]
          return (
            <div key={p} className="space-y-2" data-ledger-partner={p}>
              <h2 className={`text-xs font-black ${tone.inkClass}`}>{PARTY_SHORT[p]}</h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className={`${tile} ${tone.cardClass}`}>
                  <p className={`text-[11px] font-bold ${LEDGER_MUTED_CLASS}`}>Due to {PARTY_SHORT[p]}</p>
                  <p className={`text-xl font-black ${t.dueTo[p] > 0 ? LEDGER_DUE_RED_CLASS : tone.inkClass}`} data-ledger-due={p}>{rs(t.dueTo[p])}</p>
                  <p className={`text-[11px] ${LEDGER_MUTED_CLASS}`}>Personal amounts minus repayments</p>
                </div>
                <div className={`${tile} ${tone.cardClass}`}>
                  <p className={`text-[11px] font-bold ${LEDGER_MUTED_CLASS}`}>{PARTY_SHORT[p]}&apos;s investment in TutorMint</p>
                  <p className={`text-xl font-black ${tone.inkClass}`} data-ledger-investment={p}>{rs(t.investment[p])}</p>
                  <p className={`text-[11px] ${LEDGER_MUTED_CLASS}`}>
                    Share {t.share[p]} · {t.periodInvestment[p] === 0 ? 'no change this period' : `${t.periodInvestment[p] > 0 ? '+' : ''}${rs(t.periodInvestment[p])} this period`}
                  </p>
                </div>
                <div className={`${tile} border-2 ${tone.cardClass} ${tone.totalBorderClass}`} data-ledger-total-card={p}>
                  <p className={`text-[11px] font-bold ${LEDGER_MUTED_CLASS}`}>Total of {PARTY_SHORT[p]}&apos;s money (due + investment)</p>
                  <p className={`text-xl font-black ${tone.inkClass}`} data-ledger-total={p}>{rs(t.partnerTotal[p])}</p>
                  <p className={`text-[11px] ${LEDGER_MUTED_CLASS}`}>
                    {rs(t.dueTo[p])} + {rs(t.investment[p])}
                  </p>
                </div>
              </div>
            </div>
          )
        })}
      </section>
      <p className="-mt-2 text-[11px] text-gray-600" data-ledger-due-line="">
        {dueLine(t.due)} · {periodDueText}. Due, investment and totals count every entry from the first one up to {monthOrDay(period.to)}.
        Spending is this period only. Transfers this period, net: {rs(t.transfersNet)}.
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
                  {split.deductDue && split.shares[p].dueDeducted > 0 && (
                    <> · after the amount due from {PARTY_SHORT[p]} ({rs(split.shares[p].dueDeducted)} deducted): <span className="font-bold">{rs(split.shares[p].afterDue)}</span></>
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
          <p className="text-xs text-gray-600">No business spending in this period. Choose another period above, or press Add entry.</p>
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
        <h2 className="text-sm font-black text-tm-navy">Business entries · {period.label}</h2>
        <EntryTable entries={t.business} categories={categories} closedYears={closedYears} />
        {t.business.length === 0 && <p className="text-xs text-gray-600">No business entries in this period. Choose another period above, or press Add entry.</p>}
      </section>

      <section className={card} aria-label="Personal amounts, repayments and transfers">
        <h2 className="text-sm font-black text-tm-navy">Personal amounts, repayments and transfers</h2>
        <p className="text-[11px] text-gray-600">Kept apart so the business totals stay clean. None of these is business spending.</p>
        <EntryTable entries={t.side} categories={categories} closedYears={closedYears} />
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

      {/* Year closing (PR-33) */}
      <section className={card} aria-label="Close a year">
        <h2 className="text-sm font-black text-tm-navy">Close a year</h2>
        <p className="text-[11px] text-gray-600">
          {closedYears.length ? `Closed: ${closedYears.join(', ')} (and every year before 2026). ` : 'Every year before 2026 is closed. '}
          A year stays open until you close it. Closing locks every entry dated in it for good.
        </p>
        <CloseYear year={toClose} blocked={closeYearProblem(toClose, closedYears, today)} />
      </section>

      {/* Owner settings */}
      <section className={card} aria-label="Settings">
        <h2 className="text-sm font-black text-tm-navy">Settings</h2>
        <SplitSettings initial={settings} />
        <CategoryAdder categories={categories} />
        <InfraCategories rows={categoryRows} />
      </section>
    </div>
  )
}

function monthOrDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return `${d} ${monthLabel(`${y}-${String(m).padStart(2, '0')}`)}`
}

function EntryTable({ entries, categories, closedYears }: { entries: LedgerEntry[]; categories: string[]; closedYears: number[] }) {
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
          {entries.map((e) => {
            const lock = entryLock(e, closedYears)
            return (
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
                {lock ? (
                  <span className="inline-flex items-center gap-2">
                    {e.hasReceipt && <ReceiptLink id={e.id} />}
                    <span className="inline-flex items-center gap-1 text-[11px] text-gray-600" title={LOCK_TEXT[lock]}>
                      <Lock aria-hidden size={12} /> {lock === 'imported' ? 'Locked (imported)' : 'Locked (year closed)'}
                    </span>
                  </span>
                ) : (
                  <EntryActions entry={e} categories={categories} closedYears={closedYears} />
                )}
              </td>
            </tr>
            )
          })}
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

