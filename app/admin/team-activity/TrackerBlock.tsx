import Link from 'next/link'

import type { TrackerCard } from '@/lib/conversionCredit'
import { perDayLabel, type MonthKey } from '@/lib/staffTargetsCore'
import type { TrackerList } from '@/lib/conversionCreditCore'
import RealisticTargetInput from './RealisticTargetInput'
import PerformanceTable from '@/components/admin/PerformanceTable'

// PR-28 Part C — the target tracker inside each staff card on Team activity →
// Paid sign-ups. Paid TUTORS only, credited by the conversion rule (referral
// link → last real follow-up within 14 days → organic). Every number opens the
// list behind it (/admin/team-activity/credits). The Owner alone sees and sets
// the private "realistic" target, next to the projection.
// PR-29: the numbers sit in the shared Performance table (Today / This week /
// This month) — the same component and figures as each staff member's My day.

export function trackerHref(staffId: string, list: TrackerList, month: MonthKey): string {
  const q = new URLSearchParams({ staff: staffId, list, month })
  return `/admin/team-activity/credits?${q.toString()}`
}

export default function TrackerBlock({ card, month, current, unpaidHref }: { card: TrackerCard; month: MonthKey; current: boolean; unpaidHref: string }) {
  const f = card.figures
  const h = (l: TrackerList) => trackerHref(card.staffId, l, month)
  return (
    <div className="space-y-1.5 border-t border-gray-100 pt-2 text-[11px] text-slate-700">
      <p className="font-bold text-tm-navy">Performance</p>
      <PerformanceTable periods={f.periods} previous={f.previous} href={h} showPeriods={current ? undefined : ['month']} />
      <p>
        Daily average <strong className="tabular-nums">{perDayLabel(f.dailyAverage)}</strong> · Projected month total{' '}
        <strong className="tabular-nums">{f.projected}</strong>
        {card.pace.neededPerDay != null && card.pace.target != null && !card.pace.reached && (
          <>
            {' '}
            · Needed per day <strong className="tabular-nums">{perDayLabel(card.pace.neededPerDay)}</strong>
          </>
        )}
      </p>
      {card.realistic !== undefined && card.realistic !== null && (
        <p className="text-gray-600">
          Realistic target (only you see this): <strong className="tabular-nums text-slate-800">{card.realistic}</strong>
          {card.realistic > 0 && (
            <>
              {' '}
              · projection {f.projected >= card.realistic ? 'meets it' : `is ${card.realistic - f.projected} short`}
            </>
          )}
        </p>
      )}
      <p className="text-gray-600">
        Unpaid sign-ups through their link (information only, never counted):{' '}
        {card.unpaidViaLink > 0 ? (
          <Link href={unpaidHref} className="font-bold text-gray-600 hover:text-tm-red hover:underline">
            {card.unpaidViaLink}
          </Link>
        ) : (
          <span>0</span>
        )}
      </p>
      {card.ownerView && <RealisticTargetInput staffId={card.staffId} month={month} value={card.realistic} />}
    </div>
  )
}
