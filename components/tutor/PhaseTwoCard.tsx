import Link from 'next/link'
import { ChevronRight } from 'lucide-react'

import { phaseTwoHref, phaseTwoTitle } from '@/lib/onboarding/phaseTwoCore'

// "Complete your profile: X%" (PR-35 B.6, owner 20 Dec 2026) — the Phase 2
// card on a PAID tutor's dashboard. Each item still to do (the After-fee steps
// in the Owner's Tutor onboarding settings, and any counted item a paid tutor
// still lacks) is a tap-to-finish button that opens THAT step alone and comes
// back here. Finishing one raises the profile % and shows on the public
// profile. The card is not drawn at 100%. English only (the tutor dashboard is
// English, PR-16).

export type PhaseTwoItem = { key: string; step: string; button: string }

export default function PhaseTwoCard({ percent, items }: { percent: number; items: PhaseTwoItem[] }) {
  if (percent >= 100 || items.length === 0) return null
  return (
    <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4" data-phase-two="">
      <h2 className="text-sm font-black text-tm-navy">{phaseTwoTitle(percent)}</h2>
      <div className="h-2 w-full overflow-hidden rounded-full bg-tm-bg" aria-hidden>
        <div className="h-full rounded-full bg-tm-green-deep" style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
      </div>
      <p className="text-xs text-gray-600">Each one you finish adds to your public profile.</p>
      <ul className="flex flex-wrap gap-2" aria-label="Finish your profile">
        {items.map((i) => (
          <li key={i.key}>
            <Link
              href={phaseTwoHref(i.step)}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-gray-200 bg-tm-bg px-3 text-xs font-bold text-tm-navy hover:border-tm-navy"
              data-phase-two-item={i.key}
            >
              {i.button}
              <ChevronRight aria-hidden size={14} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
