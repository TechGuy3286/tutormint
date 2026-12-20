// lib/onboarding/progressCore.ts — PURE (scripts/test-pr17.ts, scripts/test-pr26.ts).
//
// ONE progress reading everywhere (PR-17, re-worded PR-26 owner 2 Dec 2026):
// "Required: X of Y done", and once every required step is done "All required
// steps done ✓ · N optional left". The onboarding dashes, the line above them,
// the dashboard's top card, its "Your next step" card, the Google card and the
// bell read the SAME items — lib/profileRequired tutorProgressItems, each
// marked Required or Optional (REQUIRED_ITEM_KEYS). The Verification Fee is the
// last required step and is never counted in X of Y: it is the step the
// required ones lead to. One dash per item, in onboarding order: done = solid
// navy, required not done = solid grey, optional not done = dotted outline,
// the current one highlighted; every dash is tappable and opens its step.

import type { RequiredItem } from '@/lib/profileRequired'
import type { FlowStepKey } from '@/lib/tutorFlow'

export type ProgressDash = {
  key: string
  step: FlowStepKey
  label: string
  done: boolean
  required: boolean
  /** The item the tutor is on now. */
  current: boolean
}

export type DashState = 'done' | 'current' | 'required' | 'optional'

/** How a dash is drawn: done (solid navy), current (highlighted), required and
 *  not done (solid grey), optional and not done (dotted outline). */
export function dashState(d: Pick<ProgressDash, 'done' | 'required' | 'current'>): DashState {
  if (d.current) return 'current'
  if (d.done) return 'done'
  return d.required ? 'required' : 'optional'
}

/** A dash's spoken/hover name: "Profile photo (optional, not done)". */
export function dashLabel(d: Pick<ProgressDash, 'label' | 'done' | 'required' | 'current'>): string {
  const kind = d.required ? 'required' : 'optional'
  return `${d.label} (${kind}${d.current ? ', you are here' : d.done ? ', done' : ', not done'})`
}

/** The step a flow screen belongs to, as items name it: the level screen is
 *  the first half of choosing subjects. */
function itemStep(step: FlowStepKey | 'final' | null): FlowStepKey | null {
  if (!step || step === 'final') return null
  if (step === 'level') return 'subjects'
  return step
}

export function progressDashes(items: readonly RequiredItem[], current: FlowStepKey | 'final' | null): ProgressDash[] {
  const s = itemStep(current)
  // Contact covers two items (mobile, WhatsApp): the current one is the first
  // of them not done yet (else the first).
  const sameStep = items.filter((i) => i.step === s)
  const currentKey = (sameStep.find((i) => !i.done) ?? sameStep[0])?.key ?? null
  return items.map((i) => ({ key: i.key, step: i.step, label: i.button, done: i.done, required: i.required, current: i.key === currentKey }))
}

export type StepProgress = {
  /** Required steps done, the Verification Fee not counted. */
  requiredDone: number
  requiredTotal: number
  /** Optional steps not done yet. */
  optionalLeft: number
  /** Every required step but the fee is done. */
  allRequiredDone: boolean
  /** The fee is paid. */
  feePaid: boolean
}

const counted = (i: Pick<RequiredItem, 'required' | 'key'>) => i.required && i.key !== 'verify'

export function stepProgress(items: readonly RequiredItem[]): StepProgress {
  const req = items.filter(counted)
  const requiredDone = req.filter((i) => i.done).length
  return {
    requiredDone,
    requiredTotal: req.length,
    optionalLeft: items.filter((i) => !i.required && !i.done).length,
    allRequiredDone: requiredDone === req.length,
    feePaid: items.some((i) => i.key === 'verify' && i.done),
  }
}

type LineInput = Pick<StepProgress, 'requiredDone' | 'requiredTotal' | 'optionalLeft' | 'allRequiredDone'>

/** "Required: 6 of 9 done" · "All required steps done ✓ · 3 optional left" ·
 *  "All required steps done ✓". */
export function requiredProgressLine(p: LineInput): string {
  if (!p.allRequiredDone) return `Required: ${p.requiredDone} of ${p.requiredTotal} done`
  return p.optionalLeft > 0 ? `All required steps done ✓ · ${p.optionalLeft} optional left` : 'All required steps done ✓'
}

/** The line above the fee step's button once every required step is done (PR-26). */
export const REQUIRED_COMPLETE_FEE_LINE = 'Your required steps are complete. Optional steps can be finished any time.'

export type NextStep = {
  item: RequiredItem
  /** 1-based position among the required steps ("required step X of 9"). */
  position: number
  total: number
}

/** The first REQUIRED item not done, in onboarding order — where every entry
 *  opens. The fee is last; an optional item is never "next". */
export function nextItem(items: readonly RequiredItem[]): NextStep | null {
  const item = items.find((x) => x.required && !x.done)
  if (!item) return null
  const req = items.filter(counted)
  const i = req.findIndex((x) => x.key === item.key)
  return { item, position: i < 0 ? req.length : i + 1, total: req.length }
}

/** The first optional item not done — where "N optional left" opens. */
export function firstOptionalLeft(items: readonly RequiredItem[]): RequiredItem | null {
  return items.find((x) => !x.required && !x.done) ?? null
}

/** Every required step but the Verification Fee is done — onboarding is finished. */
export function onboardingItemsDone(items: readonly RequiredItem[]): boolean {
  return items.every((i) => i.done || !i.required || i.key === 'verify')
}

/** The bell / card title until onboarding is finished:
 *  "Continue onboarding · Required: 6 of 9 done". */
export function continueOnboardingLabel(p: LineInput): string {
  return `Continue onboarding · ${requiredProgressLine(p)}`
}

/** "Continue: Add your WhatsApp number (required step 7 of 9)". */
export function continueStepLabel(n: NextStep): string {
  return `Continue: ${n.item.label} (required step ${n.position} of ${n.total})`
}

/** Item keys never shown as a separate chip on the dashboard: the tagline and
 *  bio are written by AI inside onboarding and complete there (PR-17 E.7). */
export const NOT_A_CHIP: ReadonlySet<string> = new Set(['tagline'])

/** The small chips under the "Your next step" button: the remaining REQUIRED
 *  items after the next one, then the optional ones (marked optional), in
 *  onboarding order, without the fee and NOT_A_CHIP. */
export function remainingChips(items: readonly RequiredItem[]): RequiredItem[] {
  const next = nextItem(items)
  const left = items.filter((i) => !i.done && i.key !== next?.item.key && i.key !== 'verify' && !NOT_A_CHIP.has(i.key))
  return [...left.filter((i) => i.required), ...left.filter((i) => !i.required)]
}

/** Enabled-Next hints (C.5): a short line saying what is missing when Next is
 *  disabled, per step. */
export const NEXT_HINTS: Partial<Record<FlowStepKey | 'mobile' | 'otp' | 'whatsapp', string>> = {
  gender: 'Choose your gender',
  city: 'Choose your city',
  area: 'Choose at least one area',
  level: 'Choose at least one subject',
  subjects: 'Choose at least one subject',
  jobtype: 'Choose at least one type of work',
  fee: 'Enter your monthly fee, or tap Add later',
  experience: 'Choose your years of experience, or tap Add later',
  degree: 'Add your education, or tap Add later',
  availability: 'Pick at least one time slot, or tap Add later',
  mobile: 'Enter an 11-digit mobile number',
  otp: 'Enter the 6-digit code we sent you',
  whatsapp: 'Enter an 11-digit WhatsApp number',
  photo: 'Add your photo, or tap Add later',
  selfie: 'Take your selfie, or tap Add later',
  cnic_number: 'Enter your 13-digit CNIC number',
  cnic_photos: 'Add both sides of your CNIC',
  tagline: 'Write a tagline and a short bio, or tap Add later',
}

const ADD_LATER_TAIL = ', or tap Add later'

/** PR-35: the hint under a disabled Next, with ", or tap Add later" exactly
 *  when the step is After fee in the Owner's settings (never on a Before-fee
 *  step, which has no Add later button). */
export function nextHint(key: keyof typeof NEXT_HINTS, optional: boolean): string | undefined {
  const base = NEXT_HINTS[key]
  if (!base) return undefined
  const plain = base.endsWith(ADD_LATER_TAIL) ? base.slice(0, -ADD_LATER_TAIL.length) : base
  return optional ? plain + ADD_LATER_TAIL : plain
}
