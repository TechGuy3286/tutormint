import Link from 'next/link'

import { PERF_PERIODS, PERF_PERIOD_LABEL, trackerListFor, type PerfPeriod, type PeriodFigures, type TrackerList } from '@/lib/conversionCreditCore'
import { PERF_ROWS, perfCell } from '@/lib/myDayCore'

// PR-29 — the Performance table (Follow-ups done · Tutors followed up ·
// Converted to paid · Conversion rate × Today / This week / This month). ONE
// component for My day and Team activity → Paid sign-ups, both reading the
// same figures (lib/conversionCreditCore periodFigures), so the two screens
// can never show different numbers. Every number opens the list behind it.

export default function PerformanceTable({
  periods,
  href,
  showPeriods = PERF_PERIODS,
}: {
  periods: Record<PerfPeriod, PeriodFigures>
  href: (list: TrackerList) => string
  showPeriods?: readonly PerfPeriod[]
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[300px] text-xs" data-performance-table="">
        <thead>
          <tr className="text-left text-[11px] text-gray-600">
            <th className="py-1.5 pr-2 font-bold">
              <span className="sr-only">Measure</span>
            </th>
            {showPeriods.map((p) => (
              <th key={p} className="px-2 py-1.5 text-right font-bold">
                {PERF_PERIOD_LABEL[p]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {PERF_ROWS.map((row) => (
            <tr key={row.key}>
              <th scope="row" className="py-2 pr-2 text-left font-semibold text-slate-800" title={row.hint}>
                {row.label}
              </th>
              {showPeriods.map((p) => {
                const c = perfCell(periods[p], row.key)
                return (
                  <td key={p} className="px-2 py-2 text-right tabular-nums" data-perf={`${row.key}:${p}`}>
                    {row.list && c.n ? (
                      <Link href={href(trackerListFor(row.list, p))} className="font-black text-tm-navy underline-offset-2 hover:underline">
                        {c.text}
                      </Link>
                    ) : (
                      <span className="font-bold text-slate-700">{c.text}</span>
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
