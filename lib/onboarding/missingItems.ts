// lib/onboarding/missingItems.ts
//
// "What's missing" (owner, 13 Oct 2026) — ONE list of what a tutor still has to
// do, in plain English, used by the tutor dashboard, the top of every onboarding
// step, the admin "Stuck in onboarding" list and the WhatsApp follow-up text.
//
// PURE, and it invents no rule: every item is "done" by the SAME test the
// onboarding steps use (lib/tutorFlow stepDone), so the list is empty exactly
// when the flow has nothing left to ask. The one step that covers two things —
// "contact" needs a verified mobile AND a WhatsApp number — is shown as its two
// parts, so the tutor is told which one is left. (scripts/test-missing-items.ts)

import { NEW_FLOW_ORDER, type FlowFacts, type FlowStepKey } from '@/lib/tutorFlow'
import { requiredPercent, summariseRequired, tutorProgressItems, tutorRequiredItems, type RequiredItem } from '@/lib/profileRequired'
import type { OnboardingSplit } from '@/lib/onboardingSettingsCore'
import { firstOptionalLeft, requiredProgressLine, stepProgress, type StepProgress } from '@/lib/onboarding/progressCore'

// Since 4 Nov 2026 the items ARE the shared completion rule (lib/profileRequired):
// the percentage, the stored profile_completion and this list cannot disagree.
export type OnboardingItem = RequiredItem

/** Every onboarding item for this tutor, done or not, in flow order. */
export function onboardingItems(f: FlowFacts, split: OnboardingSplit): OnboardingItem[] {
  return tutorRequiredItems(f, split)
}

export type MissingSummary = {
  items: OnboardingItem[]
  missing: OnboardingItem[]
  done: number
  total: number
  /** 0–100, the shared completion percentage (100 only when nothing is missing). */
  percent: number
  /** PR-26: every step, Required or Optional (the dashes, the "Your next step"
   *  card and the bell read these, never `items`). */
  steps: OnboardingItem[]
  /** PR-26: "Required: X of Y done" / "All required steps done ✓ · N optional left". */
  progress: StepProgress
  line: string
  /** The required steps done as a share (the bar beside the line). */
  requiredPercent: number
}

export function missingSummary(f: FlowFacts, split: OnboardingSplit): MissingSummary {
  const steps = tutorProgressItems(f, split)
  const progress = stepProgress(steps)
  return {
    ...summariseRequired(onboardingItems(f, split)),
    steps,
    progress,
    line: requiredProgressLine(progress),
    requiredPercent: requiredPercent(progress.requiredDone, progress.requiredTotal),
  }
}

/** The page that opens the flow at exactly that step. */
export function fixHref(item: Pick<OnboardingItem, 'step'>): string {
  return `/tutor/complete-profile?step=${item.step}`
}

/** A `?step=` value → the step it means, or null. Older links said "mobile". */
export function stepFromParam(v: string | null | undefined): FlowStepKey | null {
  const k = (v ?? '').trim().toLowerCase()
  if (!k) return null
  if (k === 'mobile' || k === 'phone' || k === 'whatsapp') return 'contact'
  if (k === 'level') return 'subjects'
  return (NEW_FLOW_ORDER as string[]).includes(k) ? (k as FlowStepKey) : null
}

/**
 * The missing items as one sentence for a message to the tutor:
 * "Add your subjects, choose your gender and add your teaching areas." Long
 * lists are cut to the first `max` with "and N more".
 */
export function missingSentence(labels: string[], max = 5): string {
  const list = labels.map((l) => l.trim()).filter(Boolean)
  if (list.length === 0) return ''
  const shown = list.slice(0, max).map((l, i) => (i === 0 ? l : l.charAt(0).toLowerCase() + l.slice(1)))
  const more = list.length - shown.length
  if (more > 0) return `${shown.join(', ')} and ${more} more.`
  if (shown.length === 1) return `${shown[0]}.`
  return `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}.`
}

export type HeaderSteps = { done: number; total: number; line: string; allRequiredDone: boolean; optionalHref: string | null }

/** The dashboard top card's progress (PR-26): the required steps for the ring,
 *  the one line, and the first optional step left (its link once all required
 *  steps are done). */
export function headerSteps(s: Pick<MissingSummary, 'steps' | 'progress' | 'line'> | null | undefined): HeaderSteps {
  if (!s) return { done: 0, total: 0, line: '', allRequiredDone: true, optionalHref: null }
  const optional = firstOptionalLeft(s.steps)
  return {
    done: s.progress.requiredDone,
    total: s.progress.requiredTotal,
    line: s.line,
    allRequiredDone: s.progress.allRequiredDone,
    optionalHref: optional ? fixHref(optional) : null,
  }
}
