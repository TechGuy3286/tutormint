// lib/profileRequired.ts
//
// THE ONE profile-completion rule (owner, 4 Nov 2026). Every percentage a
// member or staff member sees — the dashboard ring and line, Edit Profile's
// step counts, the stored profiles.profile_completion that admin People, the
// member page, Follow-ups, Paid tutors and the Overview read, and the "what's
// missing" text in follow-up messages — comes from the lists here.
//
// The rule: completion counts only the REQUIRED profile items. Email and the
// intro video never count, for tutors or parents. A tutor's items are the
// things the onboarding flow asks for (the same "done" tests as the steps —
// lib/tutorFlow stepDone), so the list is empty exactly when the flow has
// nothing left to ask. Completion never waits on a staff decision: a CNIC or
// selfie counts once it is uploaded, not once it is approved.
//
// THE SELFIE IS OPTIONAL (owner, 12 Nov 2026): a missing selfie is never an
// item — never "missing", never lowers the percentage. An UPLOADED selfie is
// still counted as one done item (done and total both include it), so no
// tutor's percentage went down when it became optional: with a selfie the
// count is exactly what it was; without one the total is one smaller, so the
// percentage can only go up. (scripts/test-selfie-optional.ts)
//
// PURE — no I/O. (scripts/test-profile-required.ts)

import { stepDone, type FlowFacts, type FlowStepKey } from './tutorFlow'
import { DOCUMENT_KEYS, requiredItemKeys, splitForTutor, type OnboardingSplit, type SwitchKey } from './onboardingSettingsCore'

/** The Edit Profile card that fixes an item (tutor Edit Profile card keys). */
export type TutorCardKey =
  | 'mobile' | 'cnic' | 'profilePic' | 'selfie' | 'subjects' | 'location'
  | 'about' | 'jobType' | 'availability' | 'degrees' | 'experience' | 'monthlyFee' | 'details'

export type RequiredItem = {
  key: string
  /** The onboarding step that fixes it. */
  step: FlowStepKey
  /** As an instruction: "Add your availability". */
  label: string
  /** The button text: "Availability". */
  button: string
  /** The Edit Profile card that fixes it — null when Edit Profile has no card
   *  for it (gender, the Verification Fee): the button then opens `href`. */
  card: TutorCardKey | null
  done: boolean
  /** PR-35: Before fee (Required — the badge and reaching the fee screen need
   *  it) or After fee (Optional, done later from the dashboard) — decided ONLY
   *  by the Owner's Tutor onboarding settings (lib/onboardingSettingsCore). */
  required: boolean
}

const nonblank = (v: string | null | undefined) => !!(v && v.trim())

type Def = { key: string; step: FlowStepKey; label: string; button: string; card: TutorCardKey | null; done: (f: FlowFacts) => boolean }

/** The tutor's required items, in onboarding order. `level` and `subjects` are
 *  one choice; the contact step is shown as its two parts. */
const TUTOR_DEFS: Def[] = [
  { key: 'gender', step: 'gender', label: 'Choose your gender', button: 'Gender', card: null, done: (f) => stepDone(f, 'gender') },
  { key: 'city', step: 'city', label: 'Choose your city', button: 'City', card: 'location', done: (f) => stepDone(f, 'city') },
  { key: 'area', step: 'area', label: 'Add your teaching areas', button: 'Areas', card: 'location', done: (f) => stepDone(f, 'area') },
  { key: 'subjects', step: 'subjects', label: 'Add your subjects', button: 'Subjects', card: 'subjects', done: (f) => stepDone(f, 'subjects') },
  { key: 'jobtype', step: 'jobtype', label: 'Choose the work you want', button: 'Job type', card: 'jobType', done: (f) => stepDone(f, 'jobtype') },
  { key: 'fee', step: 'fee', label: 'Set your monthly fee', button: 'Monthly fee', card: 'monthlyFee', done: (f) => stepDone(f, 'fee') },
  // "New to teaching" (0 years) is an answer.
  { key: 'experience', step: 'experience', label: 'Add your years of experience', button: 'Experience', card: 'experience', done: (f) => stepDone(f, 'experience') },
  { key: 'degree', step: 'degree', label: 'Add your education', button: 'Education', card: 'degrees', done: (f) => stepDone(f, 'degree') },
  { key: 'availability', step: 'availability', label: 'Add your availability', button: 'Availability', card: 'availability', done: (f) => stepDone(f, 'availability') },
  { key: 'mobile', step: 'contact', label: 'Verify your mobile number', button: 'Mobile number', card: 'mobile', done: (f) => f.phoneVerified },
  { key: 'whatsapp', step: 'contact', label: 'Add your WhatsApp number', button: 'WhatsApp number', card: 'details', done: (f) => nonblank(f.whatsapp) },
  { key: 'photo', step: 'photo', label: 'Add your profile photo', button: 'Profile photo', card: 'profilePic', done: (f) => stepDone(f, 'photo') },
  { key: 'selfie', step: 'selfie', label: 'Take your selfie', button: 'Selfie', card: 'selfie', done: (f) => stepDone(f, 'selfie') },
  { key: 'cnic_number', step: 'cnic_number', label: 'Enter your CNIC number', button: 'CNIC number', card: 'cnic', done: (f) => stepDone(f, 'cnic_number') },
  { key: 'cnic_photos', step: 'cnic_photos', label: 'Add photos of your CNIC', button: 'CNIC photos', card: 'cnic', done: (f) => stepDone(f, 'cnic_photos') },
  { key: 'tagline', step: 'tagline', label: 'Write your tagline and bio', button: 'Tagline & About', card: 'about', done: (f) => stepDone(f, 'tagline') },
  { key: 'verify', step: 'verify', label: 'Pay the Verification Fee', button: 'Verification Fee', card: null, done: (f) => stepDone(f, 'verify') },
]

/**
 * PR-35 (owner, 20 Dec 2026) — the Required / Optional split is no longer a
 * constant here: it is the Owner's Tutor onboarding settings
 * (lib/onboardingSettingsCore requiredItemKeys), passed in as `split`. The
 * Verification Fee is always the last required step and never counted in
 * "X of Y". Profile completion % counts every item on both sides (the missing
 * selfie, email and the intro video excepted, as before).
 */
/** Every step's item, done or not, Required or Optional, in onboarding order —
 *  the dashes and the Required/Optional counts read this (the optional selfie
 *  is always here, as an optional dash). */
export function tutorProgressItems(f: FlowFacts, split: OnboardingSplit): RequiredItem[] {
  // PR-42: the tutor's own split (no CNIC before the fee from 1 Jan 2027).
  const req = requiredItemKeys(splitForTutor(split, f.signedUpAt))
  return TUTOR_DEFS.map(({ done, ...d }) => ({ ...d, done: done(f), required: req.has(d.key) }))
}

/** Keys that are never completion items, whatever else changes. */
export const NEVER_COUNTED = ['email', 'video'] as const

/** Optional items: counted only once done, never listed as missing. */
export const OPTIONAL_ITEM_KEYS: ReadonlySet<string> = new Set(['selfie'])

export function tutorRequiredItems(f: FlowFacts, split: OnboardingSplit): RequiredItem[] {
  return tutorProgressItems(f, split).filter((i) => i.done || !OPTIONAL_ITEM_KEYS.has(i.key))
}

export type RequiredSummary<T extends { done: boolean } = RequiredItem> = {
  items: T[]
  missing: T[]
  done: number
  total: number
  percent: number
}

/** 100 only when every item is done; never rounded up early. */
export function requiredPercent(done: number, total: number): number {
  if (total <= 0 || done >= total) return 100
  return Math.min(99, Math.floor((done / total) * 100))
}

export function summariseRequired<T extends { done: boolean }>(items: T[]): RequiredSummary<T> {
  const missing = items.filter((i) => !i.done)
  const done = items.length - missing.length
  return { items, missing, done, total: items.length, percent: requiredPercent(done, items.length) }
}

export function tutorRequired(f: FlowFacts, split: OnboardingSplit): RequiredSummary {
  return summariseRequired(tutorRequiredItems(f, split))
}

/** An item as the completion % reads it — Before or After fee does not matter. */
export type CompletionItem = Omit<RequiredItem, 'required'>

/** The profile completion % (PR-35 B.7): every item on both sides of the fee,
 *  so it never depends on the Owner's split (the missing selfie, email and the
 *  intro video are not counted, as before). The stored profile_completion,
 *  Edit Profile's line and the Phase 2 card's "X%" read this. */
export function tutorCompletion(f: FlowFacts): RequiredSummary<CompletionItem> {
  return summariseRequired(
    TUTOR_DEFS.map(({ done, ...d }) => ({ ...d, done: done(f) })).filter((i) => i.done || !OPTIONAL_ITEM_KEYS.has(i.key)),
  )
}

// ---------------------------------------------------------------------------
// PR-35: the Verified badge's "every Before-fee step completed"
// ---------------------------------------------------------------------------

/** Staff approval of the documents (a Before-fee document counts for the
 *  badge only once APPROVED — owner, 20 Dec 2026). */
export type DocApprovals = {
  cnicPhotosApproved: boolean
  photoApproved: boolean
  selfieApproved: boolean
  /** Staff rejected the CNIC or the profile photo (lib/badgeRule docBlocks):
   *  the badge is paused, as today. */
  rejected: boolean
}

const APPROVAL_OF: Record<string, Exclude<keyof DocApprovals, 'rejected'>> = { cnic_photos: 'cnicPhotosApproved', photo: 'photoApproved', selfie: 'selfieApproved' }

export type BeforeFeeStatus = { done: boolean; missing: string[] }

/** Is every Before-fee step completed (the fee itself not counted)? Documents
 *  set to Before fee must be approved; everything else must be filled in. A
 *  rejected CNIC or photo makes it false ('rejected'). */
export function beforeFeeStatus(f: FlowFacts, approvals: DocApprovals, split: OnboardingSplit): BeforeFeeStatus {
  const missing = tutorProgressItems(f, split)
    .filter((i) => i.required && i.key !== 'verify')
    .filter((i) => !i.done || (DOCUMENT_KEYS.has(i.key as SwitchKey) && !approvals[APPROVAL_OF[i.key]]))
    .map((i) => i.key)
  if (approvals.rejected) missing.push('rejected')
  return { done: missing.length === 0, missing }
}

/** The Phase 2 card (PR-35 B.6): "Complete your profile: X%" with each item
 *  still to do as a tap-to-finish button (After-fee items, and any counted
 *  item a paid tutor still lacks), in onboarding order; empty at 100%. */
export function phaseTwoItems(f: FlowFacts, split: OnboardingSplit): RequiredItem[] {
  return tutorRequiredItems(f, split).filter((i) => !i.done && i.key !== 'verify')
}

// ---------------------------------------------------------------------------
// Parents
// ---------------------------------------------------------------------------

/** Parent Edit Profile tile keys: name and city live on 'details'. */
export type ParentCardKey = 'details' | 'mobile'
export type ParentRequiredItem = { key: string; label: string; button: string; card: ParentCardKey; done: boolean }

export type ParentRequiredFacts = { fullName: string | null; city: string | null; phoneVerified: boolean }

/** A parent needs a name, a city and a verified mobile (owner, 8 Oct 2026).
 *  Address and CNIC are optional suggestions; email never counts. */
export function parentRequiredItems(f: ParentRequiredFacts): ParentRequiredItem[] {
  return [
    { key: 'name', label: 'Add your full name', button: 'Name', card: 'details', done: nonblank(f.fullName) },
    { key: 'city', label: 'Choose your city', button: 'City', card: 'details', done: nonblank(f.city) },
    { key: 'phone', label: 'Verify your mobile number', button: 'Mobile number', card: 'mobile', done: f.phoneVerified },
  ]
}

// ---------------------------------------------------------------------------
// The plain line
// ---------------------------------------------------------------------------

const lowerFirst = (s: string) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s)

/** "add your availability", "add your availability and your tagline…",
 *  "a, b and c" — the missing items as one phrase (at most `max`, then "and N
 *  more things"). */
export function missingPhrase(labels: string[], max = 3): string {
  const list = labels.map((l) => lowerFirst(l.trim())).filter(Boolean)
  if (list.length === 0) return ''
  const shown = list.slice(0, max)
  const more = list.length - shown.length
  if (more > 0) return `${shown.join(', ')} and ${more} more thing${more === 1 ? '' : 's'}`
  if (shown.length === 1) return shown[0]
  return `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`
}

/** "93% — add your availability to reach 100%" / "100% — your profile is complete". */
export function completionLine(percent: number, missing: { label: string }[]): string {
  if (missing.length === 0 || percent >= 100) return '100% — your profile is complete'
  return `${percent}% — ${missingPhrase(missing.map((m) => m.label))} to reach 100%`
}

/** Where a tutor item's button goes from outside Edit Profile (the dashboard):
 *  the card on Edit Profile when there is one, else the step that fixes it. */
export function tutorItemHref(item: Pick<RequiredItem, 'card' | 'step' | 'key'>): string {
  if (item.key === 'verify') return '/pay/choose?plan=verified'
  if (item.card) return `/tutor/dashboard/settings?open=${item.card}`
  return `/tutor/complete-profile?step=${item.step}`
}

export function parentItemHref(item: Pick<ParentRequiredItem, 'card'>): string {
  return `/parent/dashboard/settings?open=${item.card}`
}

/** The missing tutor items as the line's buttons. */
export function tutorLineItems(missing: CompletionItem[]): { key: string; label: string; button: string; href: string; card: string | null }[] {
  return missing.map((m) => ({ key: m.key, label: m.label, button: m.button, href: tutorItemHref(m), card: m.card }))
}

/** The missing parent items as the line's buttons. */
export function parentLineItems(missing: ParentRequiredItem[]): { key: string; label: string; button: string; href: string; card: string | null }[] {
  return missing.map((m) => ({ key: m.key, label: m.label, button: m.button, href: parentItemHref(m), card: m.card }))
}

/** Which required items each Edit Profile card holds — the step counts on Edit
 *  Profile count only cards that hold a required item, and a card is done when
 *  none of its items is missing. Cards with none (email, certifications) are
 *  optional and left out of the counts. */
export const TUTOR_CARD_ITEMS: Record<string, string[]> = TUTOR_DEFS.reduce<Record<string, string[]>>((acc, d) => {
  // The optional selfie card is not a step (owner, 12 Nov 2026).
  if (d.card && !OPTIONAL_ITEM_KEYS.has(d.key)) (acc[d.card] ??= []).push(d.key)
  return acc
}, {})

/** Edit Profile's "done of total" for one group of cards, from the shared rule. */
export function cardStepCount(cardKeys: string[], missingKeys: string[]): { done: number; total: number } {
  const counted = cardKeys.filter((k) => (TUTOR_CARD_ITEMS[k] ?? []).length > 0)
  const missing = new Set(missingKeys)
  const done = counted.filter((k) => !(TUTOR_CARD_ITEMS[k] ?? []).some((i) => missing.has(i))).length
  return { done, total: counted.length }
}

/** Edit Profile's "done of total" for one group AS SHOWN (PR-16, owner: "the
 *  step counts match the items shown"). Every row in the group counts once. A
 *  row holding required items is done when none of them is missing (the shared
 *  rule); a row with no required item (selfie, certifications, email) is done
 *  when its own status says Completed. */
export function groupStepCount(
  cards: { key: string; status: string }[],
  missingKeys: string[] | null,
): { done: number; total: number } {
  const missing = new Set(missingKeys ?? [])
  const done = cards.filter((c) => {
    const items = TUTOR_CARD_ITEMS[c.key] ?? []
    if (items.length > 0 && missingKeys) return !items.some((i) => missing.has(i))
    return c.status === 'completed'
  }).length
  return { done, total: cards.length }
}
