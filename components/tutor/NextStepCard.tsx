import Link from 'next/link'
import { ArrowRight } from 'lucide-react'

import { fixHref } from '@/lib/onboarding/missingItems'
import type { RequiredItem } from '@/lib/profileRequired'
import {
  continueOnboardingLabel,
  continueStepLabel,
  nextItem,
  onboardingItemsDone,
  remainingChips,
  stepProgress,
} from '@/lib/onboarding/progressCore'

// "Your next step" (PR-17 E.3, PR-26 wording, PR-42) — ONE card until every
// REQUIRED step is done: "Continue onboarding · Required: X of Y done", a big
// button "Continue: <next required step> (required step X of Y)" opening the
// flow at exactly that step, and the remaining steps as small chips (required
// first, then optional ones marked so). PR-42: once only the fee is left there
// is no box — the fee is asked at the moment of action (Apply / View number →
// "Verify your account to apply"); the tuitions waiting are the dashboard's
// top card. Hidden once the fee is paid. No price.

export default function NextStepCard({
  items,
}: {
  items: RequiredItem[]
  /** PR-42: no longer shown here (the tuitions card at the top says it). */
  tuitions?: number
  city?: string | null
  feeUnderReview?: boolean
}) {
  const next = nextItem(items)
  if (!next) return null
  const prog = stepProgress(items)
  // Hidden once the fee is paid: what is left is the Phase 2 card (PR-35).
  if (prog.feePaid) return null

  // Only the Verification Fee is left. PR-42: no box — the fee is asked at
  // the moment of action (Apply / View number → "Verify your account to apply").
  if (onboardingItemsDone(items)) return null

  const chips = remainingChips(items)
  return (
    <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4" data-next-step={next.item.key}>
      <h2 className="text-sm font-black text-tm-navy">{continueOnboardingLabel(prog)}</h2>
      <Link
        href={fixHref(next.item)}
        className="flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-xl bg-tm-navy px-4 text-center text-sm font-black leading-snug text-white hover:bg-tm-navy-hover"
      >
        {continueStepLabel(next)}
        <ArrowRight aria-hidden size={16} className="shrink-0" />
      </Link>
      {chips.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Steps after this one">
          {chips.map((c) => (
            <li key={c.key}>
              <Link
                href={fixHref(c)}
                className={`inline-flex min-h-[44px] items-center rounded-full border px-3 text-[11px] font-bold text-slate-700 hover:border-tm-navy ${c.required ? 'border-gray-200 bg-tm-bg' : 'border-dashed border-gray-400 bg-white'}`}
                data-chip-optional={c.required ? undefined : ''}
              >
                {c.button}{c.required ? '' : ' · Optional'}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
