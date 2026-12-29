// lib/onboardingSettingsCore.ts — PR-35 Part A (owner, 20 Dec 2026). PURE.
//
// THE ONE place that decides which tutor onboarding steps are REQUIRED before
// the Verification Fee ("Before fee", Phase 1) and which are done later from
// the dashboard ("After fee", Phase 2). It replaces PR-26's hard-coded
// REQUIRED_ITEM_KEYS / OPTIONAL_STEPS: lib/profileRequired, lib/tutorFlow, the
// dashes, the resume rule, "Your next step", the bell, the OTP alert, the
// Verified badge (lib/badgeRule + the stored before-fee flag), Google indexing,
// the People stages and the follow-up nudges all take an OnboardingSplit built
// here. `npm run check:onboarding` fails if any other file decides it.
//
// The Owner sets it in Admin → Settings → Tutor onboarding (Owner only,
// app_settings 'onboarding.tutor_steps'; no row = DEFAULT_PHASES). The step
// ORDER never changes — only which side of the fee a step falls on.
//
//   Locked, always Before fee (matching and Browse depend on them): gender,
//   city + areas, levels + subjects; the mobile stays verified at sign-up.
//   Switchable, default Before fee: WhatsApp number, CNIC number.
//   Switchable, default After fee: CNIC photos, education, job title,
//   experience, expected fee, time slots, profile photo, selfie, tagline + bio.
//   Always After fee (owner, 20 Dec 2026): email and the intro video — they
//   are no onboarding step and never count in the profile %.

import { isDocPeriodCohort } from '@/lib/docPeriodCore'

export type Phase = 'before' | 'after'

export type SwitchKey =
  | 'whatsapp'
  | 'cnic_number'
  | 'cnic_photos'
  | 'degree'
  | 'jobtype'
  | 'experience'
  | 'fee'
  | 'availability'
  | 'photo'
  | 'selfie'
  | 'tagline'

/** The switchable steps, in onboarding order (lib/tutorFlow NEW_FLOW_ORDER). */
export const SWITCH_KEYS: readonly SwitchKey[] = [
  'jobtype',
  'fee',
  'experience',
  'degree',
  'availability',
  'whatsapp',
  'photo',
  'selfie',
  'cnic_number',
  'cnic_photos',
  'tagline',
]

export const DEFAULT_PHASES: Readonly<Record<SwitchKey, Phase>> = Object.freeze({
  whatsapp: 'before',
  cnic_number: 'before',
  cnic_photos: 'after',
  degree: 'after',
  jobtype: 'after',
  experience: 'after',
  fee: 'after',
  availability: 'after',
  photo: 'after',
  selfie: 'after',
  tagline: 'after',
})

/** Which side of the fee each switchable step is on. */
export type OnboardingSplit = Readonly<Record<SwitchKey, Phase>>
export const DEFAULT_SPLIT: OnboardingSplit = DEFAULT_PHASES

/** The PR-26 split (before this PR) — only for the preview's "before" side
 *  in reports and tests; never read by a live path. */
export const PR26_SPLIT: OnboardingSplit = Object.freeze({
  ...DEFAULT_PHASES,
  jobtype: 'before',
  cnic_photos: 'before',
})

/** Item keys (lib/profileRequired) that are always Before fee. */
export const LOCKED_BEFORE_ITEMS = ['gender', 'city', 'area', 'subjects', 'mobile'] as const

/** The documents among the switchable steps: Before fee, the BADGE needs them
 *  APPROVED by staff (owner, 20 Dec 2026); onboarding needs them uploaded. */
export const DOCUMENT_KEYS: ReadonlySet<SwitchKey> = new Set<SwitchKey>(['cnic_photos', 'photo', 'selfie'])

export const ONBOARDING_SETTING_KEY = 'onboarding.tutor_steps'

export type SettingRow = {
  id: string
  label: string
  kind: 'locked' | 'switch' | 'after_only'
  note?: string
}

/** The settings page, in onboarding order. */
export const SETTING_ROWS: readonly SettingRow[] = [
  { id: 'gender', label: 'Gender', kind: 'locked', note: 'Matching depends on it.' },
  { id: 'city', label: 'City + areas', kind: 'locked', note: 'Matching and Browse depend on them.' },
  { id: 'subjects', label: 'Levels + subjects', kind: 'locked', note: 'Matching and Browse depend on them.' },
  { id: 'jobtype', label: 'Job title', kind: 'switch' },
  { id: 'fee', label: 'Expected fee', kind: 'switch' },
  { id: 'experience', label: 'Experience', kind: 'switch' },
  { id: 'degree', label: 'Degree / education and certificates', kind: 'switch' },
  { id: 'availability', label: 'Time slots', kind: 'switch' },
  { id: 'mobile', label: 'Mobile number', kind: 'locked', note: 'Verified by SMS code at sign-up, as today.' },
  { id: 'whatsapp', label: 'WhatsApp number', kind: 'switch' },
  { id: 'photo', label: 'Profile photo', kind: 'switch', note: 'Before fee, the badge waits for staff approval.' },
  { id: 'selfie', label: 'Selfie', kind: 'switch', note: 'Before fee, the badge waits for staff approval.' },
  { id: 'cnic_number', label: 'CNIC number', kind: 'switch' },
  { id: 'cnic_photos', label: 'CNIC photos (front and back)', kind: 'switch', note: 'Before fee, the badge waits for staff approval.' },
  { id: 'tagline', label: 'Tagline + bio', kind: 'switch' },
  { id: 'email', label: 'Email', kind: 'after_only', note: 'Always after the fee: not an onboarding step, never counted in the profile %.' },
  { id: 'video', label: 'Intro video', kind: 'after_only', note: 'Always after the fee: not an onboarding step, never counted in the profile %.' },
]

export const SWITCH_LABEL: Readonly<Record<SwitchKey, string>> = Object.freeze(
  Object.fromEntries(SETTING_ROWS.filter((r) => r.kind === 'switch').map((r) => [r.id, r.label])) as Record<SwitchKey, string>,
)

const isSwitchKey = (k: string): k is SwitchKey => (SWITCH_KEYS as readonly string[]).includes(k)
const isPhase = (v: unknown): v is Phase => v === 'before' || v === 'after'

/** The stored value → a split. Unknown keys and bad values are ignored; a
 *  missing step keeps its default. Never throws. */
export function parseSplit(raw: string | null | undefined): OnboardingSplit {
  if (!raw) return DEFAULT_SPLIT
  let obj: unknown
  try {
    obj = JSON.parse(raw)
  } catch {
    return DEFAULT_SPLIT
  }
  const phases = obj && typeof obj === 'object' ? ((obj as { phases?: unknown }).phases ?? obj) : null
  if (!phases || typeof phases !== 'object') return DEFAULT_SPLIT
  const out: Record<SwitchKey, Phase> = { ...DEFAULT_PHASES }
  for (const [k, v] of Object.entries(phases as Record<string, unknown>)) if (isSwitchKey(k) && isPhase(v)) out[k] = v
  return Object.freeze(out)
}

/** A request body's phases → a full split, or null when anything is wrong. */
export function splitFromInput(input: Record<string, unknown>): OnboardingSplit | null {
  const out: Record<SwitchKey, Phase> = { ...DEFAULT_PHASES }
  for (const [k, v] of Object.entries(input)) {
    if (!isSwitchKey(k) || !isPhase(v)) return null
    out[k] = v
  }
  return Object.freeze(out)
}

export function serialiseSplit(split: OnboardingSplit): string {
  return JSON.stringify({ phases: Object.fromEntries(SWITCH_KEYS.map((k) => [k, split[k]])) })
}

/** "b:whatsapp,cnic_number" — which steps are Before fee (stored beside each
 *  tutor's before-fee flag, so a settings change is seen as stale). */
export function splitDigest(split: OnboardingSplit): string {
  return 'b:' + SWITCH_KEYS.filter((k) => split[k] === 'before').join(',')
}

/** The profileRequired item keys that are Required (Before fee), the fee
 *  ('verify') included — always last. */
export function requiredItemKeys(split: OnboardingSplit): ReadonlySet<string> {
  return new Set<string>([...LOCKED_BEFORE_ITEMS, ...SWITCH_KEYS.filter((k) => split[k] === 'before'), 'verify'])
}

/** Is this item (profileRequired key) Before fee? */
export function isBeforeFee(split: OnboardingSplit, itemKey: string): boolean {
  return requiredItemKeys(split).has(itemKey)
}

/** The flow steps (lib/tutorFlow keys) that are wholly After fee: offered in
 *  place with "Add later", never where a returning tutor is sent. 'contact'
 *  is never one (the mobile is always Before fee) — its WhatsApp part follows
 *  `whatsappBeforeFee`. */
export function afterFeeFlowSteps(split: OnboardingSplit): ReadonlySet<string> {
  return new Set<string>(SWITCH_KEYS.filter((k) => k !== 'whatsapp' && split[k] === 'after'))
}

export function whatsappBeforeFee(split: OnboardingSplit): boolean {
  return split.whatsapp === 'before'
}

/**
 * PR-42 (owner, 29 Dec 2026): THE per-tutor split. A tutor who signed up on or
 * after 1 January 2027 (lib/docPeriodCore isDocPeriodCohort) is never asked
 * the CNIC number or photos before the fee — both are After fee for them,
 * whatever the Owner set; they come due within the document period after
 * paying. Everyone who signed up before keeps the Owner's split exactly.
 * Every rule that takes FlowFacts applies it (signedUpAt on the facts), and
 * every per-tutor page passes the tutor's own split.
 */
export function splitForTutor(split: OnboardingSplit, signedUpAt: string | null | undefined): OnboardingSplit {
  if (!isDocPeriodCohort(signedUpAt)) return split
  if (split.cnic_number === 'after' && split.cnic_photos === 'after') return split
  return Object.freeze({ ...split, cnic_number: 'after', cnic_photos: 'after' })
}

export type SplitChange = { key: SwitchKey; label: string; from: Phase; to: Phase }

export function splitChanges(from: OnboardingSplit, to: OnboardingSplit): SplitChange[] {
  return SWITCH_KEYS.filter((k) => from[k] !== to[k]).map((k) => ({ key: k, label: SWITCH_LABEL[k], from: from[k], to: to[k] }))
}

export const PHASE_LABEL: Readonly<Record<Phase, string>> = { before: 'Before fee', after: 'After fee' }

export type OnboardingPreview = { sooner: number; later: number; message: string }

/**
 * The preview before saving: of the unpaid tutors stuck in onboarding, how
 * many would reach the fee screen sooner (fewer Before-fee steps left) or
 * later (more). `remaining(split)` = Before-fee steps a tutor still has to do.
 */
export function previewCounts<T>(stuck: readonly T[], remaining: (t: T, split: OnboardingSplit) => number, from: OnboardingSplit, to: OnboardingSplit): OnboardingPreview {
  let sooner = 0
  let later = 0
  for (const t of stuck) {
    const a = remaining(t, from)
    const b = remaining(t, to)
    if (b < a) sooner++
    else if (b > a) later++
  }
  return { sooner, later, message: previewMessage(sooner, later) }
}

const tutors = (n: number) => `${n.toLocaleString('en-US')} tutor${n === 1 ? '' : 's'}`

export function previewMessage(sooner: number, later: number): string {
  if (sooner === 0 && later === 0) return 'No tutor currently stuck in onboarding would reach the fee screen sooner or later.'
  const parts: string[] = []
  if (sooner > 0) parts.push(`${tutors(sooner)} currently stuck in onboarding would reach the fee screen sooner`)
  if (later > 0) parts.push(`${tutors(later)} currently stuck in onboarding would reach the fee screen later`)
  return parts.join('; ') + '.'
}
