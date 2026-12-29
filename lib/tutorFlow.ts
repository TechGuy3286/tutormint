// lib/tutorFlow.ts
//
// The gap-based tutor completion flow's PURE brain (PR 4 §1). One question per
// screen; the flow computes what is MISSING from the same facts the completion
// widget (lib/profileChecklist) and directoryBlockers (lib/tutorListingStatus)
// read, opens at the first missing step, and skips every step already filled.
//
// PURE — no React, no I/O — so the ordering, the per-step "done" test and the
// "is this tutor listed yet?" check are unit-tested (scripts/test-tutorflow.ts)
// even though the screens themselves cannot be exercised without a browser.

import { directoryBlockers, type ListingFacts } from '@/lib/tutorListingStatus'
import { afterFeeFlowSteps, splitForTutor, whatsappBeforeFee, type OnboardingSplit } from '@/lib/onboardingSettingsCore'

export type FlowStepKey =
  | 'city'
  | 'level'
  | 'subjects'
  | 'contact'
  | 'verify'
  | 'jobtype'
  | 'area'
  | 'name'
  | 'photo'
  | 'selfie'
  | 'experience'
  | 'fee'
  | 'availability'
  | 'degree'
  | 'cnic_number'
  | 'cnic_photos'
  // PR106-G3 §3.10: the NEW flow asks gender as its own first step (the current
  // flow collects it inside 'contact', so 'gender' never appears in FLOW_ORDER).
  | 'gender'
  // PR106-G4a §3: the NEW flow collects the tagline + bio as their own step
  // (AI-written, editable) after the CNIC photos; the current flow collects them
  // inside 'contact', so 'tagline' never appears in FLOW_ORDER.
  | 'tagline'

// PR76 §C.1 / PR78 §C — the owner's order:
//   1 City · 2 Areas · 3 Academic levels · 4 Subjects · 5 Job title ·
//   6 Time slots · 7 Contact and about you · 8 Education & certifications ·
//   9 Experience · 10 Expected fee · 11 Photo · 12 Selfie · 13 CNIC ·
//   14 Verification Fee.
// Step 7 "Contact and about you" is now ONE screen (PR78 §C): the 'contact' step
// carries the mobile (verified/read-only or verify-by-SMS), WhatsApp, email,
// gender, tagline and bio together — replacing the old separate mobile/gender/
// tagline/bio steps. 'name' (set at signup) stays its own step, before it, and is
// skipped when already filled. The Verification Fee ('verify') is LAST — a tutor
// answers everything before paying. The gap flow opens at the first missing step
// and skips filled ones.
export const FLOW_ORDER: FlowStepKey[] = [
  'city',
  'area',
  'level',
  'subjects',
  'jobtype',
  'availability',
  'name',
  'contact',
  'degree',
  'experience',
  'fee',
  'photo',
  'selfie',
  'cnic_number',
  'cnic_photos',
  'verify',
]

// PR106-G3 §3.9: the NEW onboarding order (behind the staff switch). Gender
// first, then the current steps re-sequenced; 'name' is omitted (set at signup,
// never re-asked). Both flows save to the same fields, so a tutor switching
// between them loses nothing.
export const NEW_FLOW_ORDER: FlowStepKey[] = [
  'gender',
  'city',
  'area',
  'level',
  'subjects',
  'jobtype',
  'fee',
  'experience',
  'degree',
  'availability',
  'contact',
  'photo',
  'selfie',
  'cnic_number',
  'cnic_photos',
  'tagline',
  'verify',
]

/**
 * OPTIONAL (After fee) steps — PR-35: decided ONLY by the Owner's Tutor
 * onboarding settings (lib/onboardingSettingsCore afterFeeFlowSteps), passed in
 * as `split`. An optional step is still shown in its place when the tutor
 * walks through the flow (nextMissingAfter), with an "Add later" button, but it
 * is never where a returning tutor is sent (firstMissingStep), never a
 * "Stopped at", never a missing step, and never needed for onboarding to be
 * done or to reach the Verification Fee.
 */
export function optionalSteps(split: OnboardingSplit): ReadonlySet<FlowStepKey> {
  return afterFeeFlowSteps(split) as ReadonlySet<FlowStepKey>
}
export const isOptionalStep = (k: FlowStepKey | 'final' | null | undefined, split: OnboardingSplit): boolean =>
  !!k && k !== 'final' && optionalSteps(split).has(k)

/** The listing blockers a tutor fixes in the flow — not skippable. Level is the
 *  first half of choosing subjects (PR69), so it is a blocker like subjects. The
 *  'contact' step is a blocker because a VERIFIED mobile is a listing requirement
 *  (PR78 §C folded the old 'mobile' blocker into it). */
export const BLOCKER_STEPS: ReadonlySet<FlowStepKey> = new Set([
  'city',
  'level',
  'subjects',
  'contact',
  'verify',
])

/** The completion-item key (lib/profileChecklist) → the flow step that fixes it,
 *  so the dashboard card and every "what's missing" link open the exact step
 *  (§1.6). "mode" is the Job Type step; phone/gender/tagline/bio all live on the
 *  one 'contact' step now (PR78 §C). */
export const COMPLETION_KEY_TO_STEP: Record<string, FlowStepKey> = {
  verify: 'verify',
  name: 'name',
  gender: 'contact',
  city: 'city',
  area: 'area',
  photo: 'photo',
  tagline: 'contact',
  bio: 'contact',
  subjects: 'subjects',
  experience: 'experience',
  fee: 'fee',
  mode: 'jobtype',
  degrees: 'degree',
  cnic: 'cnic_number',
  phone: 'contact',
}

/** The facts every step's "done" test reads — a superset of the completion input
 *  and the directory facts, loaded once by the flow. */
export type FlowFacts = {
  fullName: string | null
  gender: string | null
  city: string | null
  area: string | null
  avatarUrl: string | null
  headline: string | null
  bio: string | null
  experienceYears: number | null
  hourlyRate: number | null
  jobTypes: string[]
  degreesCount: number
  degreeDocCount: number
  /** PR106-A: the raw tutor_profiles.degrees array, so the Education step can
   *  prefill the multi-degree editor (parsed via lib/degrees). */
  degrees: unknown[]
  cnicNumber: string | null
  cnicImagePath: string | null
  subjectCount: number
  selfieDone: boolean
  availabilityCount: number
  phoneVerified: boolean
  /** PR86: the WhatsApp number is a required part of the contact step. */
  whatsapp: string | null
  feePaid: boolean
  /** PR78 §D: the tutor answered "No degree to add yet", so the Education step is
   *  answered without a degree. */
  noDegreeYet: boolean
  // Account-state facts, for the directory ("You're listed") check.
  isSeed: boolean
  isTeamAccount: boolean
  isBanned: boolean
  isSuspended: boolean
  underReview: boolean
  verificationStatus: string | null
  imported: boolean
  claimedAt: string | null
  /** profiles.hidden_from_public (migration 126) — part of the directory rule. */
  hiddenFromPublic?: boolean
  /** Staff rejected the CNIC / picture / selfie (migration 137) — delists. */
  cnicRejected?: boolean
  photoRejected?: boolean
  selfieRejected?: boolean
  /** PR-42: profiles.created_at — a tutor who signed up on or after 1 Jan 2027
   *  is never asked the CNIC before the fee (splitForTutor). Absent = the
   *  Owner's split as it is (the page already passed the tutor's own split). */
  signedUpAt?: string | null
}

const nonblank = (v: string | null | undefined): boolean => !!(v && v.trim())

/** Is this step already filled? Mirrors the completion checklist / blockers. */
export function stepDone(f: FlowFacts, key: FlowStepKey): boolean {
  switch (key) {
    case 'city':
      return nonblank(f.city)
    // Level and subjects are two halves of one choice (PR69): both are "done"
    // exactly when the tutor has subjects, so a new tutor flows level → subjects
    // and an existing tutor (who already has subjects) skips both, untouched.
    case 'level':
      return f.subjectCount > 0
    case 'subjects':
      return f.subjectCount > 0
    case 'verify':
      return f.feePaid
    case 'jobtype':
      return f.jobTypes.length > 0
    case 'area':
      return nonblank(f.area)
    case 'name':
      return nonblank(f.fullName)
    // PR78 §C / PR86 — the one "Contact and about you" screen. Its REQUIRED parts
    // are a verified mobile (a listing blocker), a WhatsApp number, gender, tagline
    // and bio; email stays optional. WhatsApp is NOT a listing/apply gate (see
    // directoryBlockers / needsOnboarding) — only a step-completion requirement.
    case 'contact':
      return f.phoneVerified && nonblank(f.whatsapp) && nonblank(f.gender) && nonblank(f.headline) && nonblank(f.bio)
    case 'photo':
      return nonblank(f.avatarUrl)
    // The verification selfie reads as done once a selfie document is on file
    // (PR70). Optional since 12 Nov 2026 (OPTIONAL_STEPS): "Add later" skips it.
    case 'selfie':
      return f.selfieDone
    case 'experience':
      return f.experienceYears != null && f.experienceYears >= 0
    case 'fee':
      return f.hourlyRate != null && f.hourlyRate > 0
    // PR78 §D removed the "Later" skip — a time slot is picked (answered by
    // tapping). Done once at least one slot exists.
    case 'availability':
      return f.availabilityCount > 0
    // PR78 §D — answered by a real degree + certificate, OR the explicit
    // "No degree to add yet" answer.
    case 'degree':
      // PR106-A §4: a typed degree is enough — the certificate is optional. Done
      // once at least one degree is listed, or the tutor answered "none yet".
      return f.degreesCount > 0 || f.noDegreeYet
    // PR106-D §1.2 — the CNIC step is split: screen (a) is the number, screen
    // (b) the photos. Each is done by its own half.
    case 'cnic_number':
      return nonblank(f.cnicNumber)
    case 'cnic_photos':
      return nonblank(f.cnicImagePath)
    // PR106-G3 §3.10 — the new flow's first step.
    case 'gender':
      return nonblank(f.gender)
    // PR106-G4a §3 — the new flow's tagline + bio step (done when both exist).
    case 'tagline':
      return nonblank(f.headline) && nonblank(f.bio)
  }
}

/**
 * Is this step done IN THIS FLOW? The new flow asks gender first and the
 * tagline + bio as their own late step, so its Contact screen is ONLY the
 * verified mobile + WhatsApp (owner, 15 Oct 2026). Judged by the old flow's
 * rule (which also needs tagline + bio), a tutor who had finished Contact and
 * was on the CNIC or tagline step was sent BACK to Contact on every return, and
 * Admin read them as "Stopped at: Contact".
 */
export function stepDoneIn(f: FlowFacts, key: FlowStepKey, order: FlowStepKey[]): boolean {
  if (key === 'contact' && order.includes('tagline')) return f.phoneVerified && nonblank(f.whatsapp)
  return stepDone(f, key)
}

/** Is the REQUIRED (Before-fee) part of this step done? Contact always needs
 *  the verified mobile; its WhatsApp part only while WhatsApp is Before fee. */
export function requiredDoneIn(f: FlowFacts, key: FlowStepKey, order: FlowStepKey[], split: OnboardingSplit): boolean {
  split = splitForTutor(split, f.signedUpAt)
  if (key === 'contact' && order.includes('tagline') && !whatsappBeforeFee(split)) return f.phoneVerified
  return stepDoneIn(f, key, order)
}

/** The missing steps, in flow order. Optional (After-fee) steps are never missing. */
export function missingSteps(f: FlowFacts, split: OnboardingSplit, order: FlowStepKey[] = FLOW_ORDER): FlowStepKey[] {
  split = splitForTutor(split, f.signedUpAt)
  const opt = optionalSteps(split)
  return order.filter((k) => !opt.has(k) && !requiredDoneIn(f, k, order, split))
}

/** The first missing Before-fee step, or null when nothing is missing (the fee
 *  is the last one). After-fee steps are skipped, so a returning tutor goes to
 *  their next Before-fee step, or straight to the fee screen. */
export function firstMissingStep(f: FlowFacts, split: OnboardingSplit, order: FlowStepKey[] = FLOW_ORDER): FlowStepKey | null {
  split = splitForTutor(split, f.signedUpAt)
  const opt = optionalSteps(split)
  return order.find((k) => !opt.has(k) && !requiredDoneIn(f, k, order, split)) ?? null
}

/** The next missing Before-fee step strictly AFTER `from` in flow order (for
 *  "Next" / "Add later"), or null when there is none. PR-35 (owner, 20 Dec
 *  2026): After-fee steps are "done later from the dashboard" — walking forward
 *  never stops on one, so a tutor reaches the fee screen as soon as their
 *  Before-fee steps are done. An After-fee step is still opened on purpose (a
 *  dash, the Phase 2 card's button). */
export function nextMissingAfter(f: FlowFacts, from: FlowStepKey, split: OnboardingSplit, order: FlowStepKey[] = FLOW_ORDER): FlowStepKey | null {
  split = splitForTutor(split, f.signedUpAt)
  const opt = optionalSteps(split)
  const i = order.indexOf(from)
  for (let j = i + 1; j < order.length; j++) {
    if (!opt.has(order[j]) && !requiredDoneIn(f, order[j], order, split)) return order[j]
  }
  return null
}

/** The facts the visibility rule reads, projected out of the flow facts. The fee
 *  is no longer a visibility gate (PR16 §1), so it is not projected here. */
export function toListingFacts(f: FlowFacts): ListingFacts {
  return {
    phoneVerified: f.phoneVerified,
    hasSubjects: f.subjectCount > 0,
    city: f.city,
    area: f.area,
    gender: f.gender,
    isSuspended: f.isSuspended,
    isBanned: f.isBanned,
    underReview: f.underReview,
    verificationStatus: f.verificationStatus,
    imported: f.imported,
    claimedAt: f.claimedAt,
    isSeed: f.isSeed,
    isTeamAccount: f.isTeamAccount,
    hiddenFromPublic: f.hiddenFromPublic ?? false,
    cnicRejected: f.cnicRejected ?? false,
    photoRejected: f.photoRejected ?? false,
    selfieRejected: f.selfieRejected ?? false,
  }
}

/** The final screen's verdict: LISTED when the directory view's rule holds
 *  (directoryBlockers empty — item 8, one source). Step-1 gaps are nudges. */
export function isListed(f: FlowFacts): boolean {
  return directoryBlockers(toListingFacts(f)).length === 0
}

/** The steps that make onboarding DONE (owner, 15 Oct 2026): every Before-fee
 *  step of the live flow except the Verification Fee. Paying is its own funnel
 *  step, after "Onboarding done", and is never required to finish onboarding. */
export function onboardingDoneSteps(split: OnboardingSplit): FlowStepKey[] {
  const opt = optionalSteps(split)
  return NEW_FLOW_ORDER.filter((k) => k !== 'verify' && !opt.has(k))
}

/** Has this tutor answered every Before-fee onboarding step? The ONE rule
 *  behind tutor_profiles.onboarded_at — nothing stamps the flag unless true. */
export function onboardingStepsComplete(f: FlowFacts, split: OnboardingSplit): boolean {
  split = splitForTutor(split, f.signedUpAt)
  return f.phoneVerified && onboardingDoneSteps(split).every((k) => requiredDoneIn(f, k, NEW_FLOW_ORDER, split))
}
