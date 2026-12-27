// lib/tutorFollowUpCore.ts
//
// PURE, client-safe. Follow-ups → Tutors as ONE list (owner, 20 Oct 2026).
//
// The Overview lists "Unpaid signups not yet contacted", "Stuck in onboarding"
// and "Started payment, didn't finish" showed the same tutors, so staff could
// message one person twice. They are now chips on the one Follow-ups → Tutors
// list, and each tutor is ONE card:
//
//   started    Started payment     a checkout opened over an hour ago, not
//                                  paid, gone after 48 hours or once paid
//                                  (lib/startedPaymentCore, unchanged)
//   docs_done  Docs done, fee not paid
//                                  the CNIC approved (PR-25), every
//                                  onboarding step done but the fee
//   stuck      Stuck at a step     an onboarding step (or the email / mobile
//                                  before it) is not done
//   not_contacted                  nobody has contacted them
//   again      Follow up again     last contact 3+ days ago, still not paid
//   contacted  Contacted           contacted (in the last 3 days, or since paid)
//
// A tutor may match several chips; the first of PRIORITY that matches is their
// state on "All", and "All" is sorted by it.
//
// The WhatsApp text is built from the tutor's own state (first name, profile %,
// next step, a rejected document). New plain-English messages; no stored
// template (and no Urdu text) is changed.
//
// Unit-tested by scripts/test-tutor-follow-ups.ts.

import type { FlowStepKey } from '@/lib/tutorFlow'
import { siteLink } from '@/lib/waLinkCore'
import type { OnboardingSplit } from '@/lib/onboardingSettingsCore'
import { pipelineStage, type DocState as PipeDocState } from '@/lib/tutorPipelineCore'

export const FOLLOW_UP_AGAIN_DAYS = 3
const DAY = 86_400_000

/** Who has to act next (owner, 21 Oct 2026): every card is in exactly one. */
export const WAIT_CHIPS = ['on_tutor', 'on_us'] as const
export type WaitChip = (typeof WAIT_CHIPS)[number]

export const STATE_CHIPS = ['started', 'docs_done', 'stuck', 'not_contacted', 'again', 'contacted'] as const
export const FOLLOW_CHIPS = [...STATE_CHIPS, ...WAIT_CHIPS] as const
export type FollowChip = (typeof FOLLOW_CHIPS)[number]
/** The order "most urgent first" — the state chips; the card's badge and the
 *  "All" order. The two wait chips are a split, not a state. */
export const PRIORITY: readonly FollowChip[] = STATE_CHIPS

export const FOLLOW_CHIP_LABEL: Record<FollowChip, string> = {
  started: 'Started payment',
  docs_done: 'Docs done, fee not paid',
  stuck: 'Stuck at a step',
  not_contacted: 'Not contacted',
  again: 'Follow up again',
  contacted: 'Contacted',
  on_tutor: 'Waiting on the tutor',
  on_us: 'Waiting on us',
}

export type ChipFilter = FollowChip | 'all'

export function parseFollowChip(v: string | null | undefined): ChipFilter {
  return (FOLLOW_CHIPS as readonly string[]).includes(v ?? '') ? (v as FollowChip) : 'all'
}

/** Where the tutor stopped: a flow step, or the email / mobile before the flow,
 *  or 'whatsapp' (the contact step with the mobile verified). null = every step
 *  done (the fee may still be due). */
export type FollowStep = FlowStepKey | 'email' | 'mobile' | 'whatsapp'

export type RejectedDoc = { doc: 'cnic' | 'photo' | 'selfie'; reason: string | null }

export type TutorFollowFacts = {
  feePaid: boolean
  /** Profile completion 0–100. */
  completion: number
  stoppedStep: FollowStep | null
  /** The CNIC approved, the photo not rejected (PR-25: photo and selfie optional). */
  docsApproved: boolean
  rejected: RejectedDoc[]
  /** A started-not-finished checkout (lib/startedPaymentCore). */
  startedPayment: { planCode: string | null; startedAt: string } | null
  /** The newest contact of any kind (a follow-up record or a logged call). */
  lastContactAt: string | null
  /** CNIC, photo or selfie uploaded and waiting for the Owner's decision. */
  docsWaiting?: boolean
  /** The oldest of those waiting uploads. */
  waitingSince?: string | null
  /** When they signed up, and when they were last seen on the site. */
  joinedAt?: string | null
  lastSeenAt?: string | null
}

const isFeeStep = (s: FollowStep | null) => s === null || s === 'verify'

/** Every chip this tutor matches. */
export function chipsFor(f: TutorFollowFacts, nowMs: number): Set<FollowChip> {
  const out = new Set<FollowChip>()
  if (f.startedPayment) out.add('started')
  if (!f.feePaid && f.docsApproved && isFeeStep(f.stoppedStep)) out.add('docs_done')
  if (!isFeeStep(f.stoppedStep)) out.add('stuck')
  if (!f.lastContactAt) out.add('not_contacted')
  else {
    const age = nowMs - Date.parse(f.lastContactAt)
    if (!f.feePaid && age >= FOLLOW_UP_AGAIN_DAYS * DAY) out.add('again')
    else out.add('contacted')
  }
  out.add(waitChip(f))
  return out
}

/** The most urgent chip — the tutor's state on "All". */
export function primaryChip(chips: Set<FollowChip>): FollowChip {
  return PRIORITY.find((c) => chips.has(c)) ?? 'contacted'
}

export function chipRank(c: FollowChip): number {
  return PRIORITY.indexOf(c)
}

/** Count per chip (a tutor counts in every chip they match) and the total. */
export function chipCounts(rows: { chips: Set<FollowChip> }[]): Record<ChipFilter, number> {
  const out = { all: rows.length } as Record<ChipFilter, number>
  for (const c of FOLLOW_CHIPS) out[c] = rows.filter((r) => r.chips.has(c)).length
  return out
}

/** The rows of a chip; "All" = everyone once, most urgent first (stable). */
export function rowsForChip<T extends { chips: Set<FollowChip>; primary: FollowChip }>(rows: T[], chip: ChipFilter): T[] {
  if (chip !== 'all') return rows.filter((r) => r.chips.has(chip))
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => chipRank(a.r.primary) - chipRank(b.r.primary) || a.i - b.i)
    .map((x) => x.r)
}

// ----------------------------------------------------------- next step

/** The short card label: "Next: CNIC photos". */
export const NEXT_LABEL: Record<FollowStep, string> = {
  email: 'Confirm email',
  mobile: 'Verify mobile',
  whatsapp: 'WhatsApp number',
  name: 'Name',
  gender: 'Gender',
  city: 'Where they teach',
  area: 'Where they teach',
  level: 'Subjects',
  subjects: 'Subjects',
  jobtype: 'Job type',
  fee: 'Monthly fee',
  experience: 'Experience',
  degree: 'Education',
  availability: 'Availability',
  contact: 'Verify mobile',
  photo: 'Profile photo',
  selfie: 'Selfie',
  cnic_number: 'CNIC number',
  cnic_photos: 'CNIC photos',
  tagline: 'Tagline and bio',
  verify: 'Verification Fee',
}

/** The next step as words in a message: "add your CNIC photos". */
export const NEXT_PHRASE: Record<FollowStep, string> = {
  email: 'confirm your email address',
  mobile: 'verify your mobile number',
  contact: 'verify your mobile number',
  whatsapp: 'add your WhatsApp number',
  name: 'add your name',
  gender: 'choose your gender',
  city: 'choose where you teach',
  area: 'choose where you teach',
  level: 'choose your subjects',
  subjects: 'choose your subjects',
  jobtype: 'choose the work you want',
  fee: 'set your monthly fee',
  experience: 'add your years of experience',
  degree: 'add your education',
  availability: 'choose when you can teach',
  photo: 'add your profile photo',
  selfie: 'take your selfie',
  cnic_number: 'enter your CNIC number',
  cnic_photos: 'add your CNIC photos',
  tagline: 'write your tagline and bio',
  verify: 'pay the one-time Rs 199 Verification Fee',
}

export function nextLabel(f: Pick<TutorFollowFacts, 'stoppedStep' | 'feePaid'>): string | null {
  if (f.stoppedStep) return NEXT_LABEL[f.stoppedStep]
  return f.feePaid ? null : NEXT_LABEL.verify
}

export function nextPhrase(f: Pick<TutorFollowFacts, 'stoppedStep' | 'feePaid'>): string {
  if (f.stoppedStep) return NEXT_PHRASE[f.stoppedStep]
  return f.feePaid ? 'finish your profile' : NEXT_PHRASE.verify
}

// ------------------------------------------------------------- messages

export type MessageType = 'next_step' | 'fee_due' | 'payment_unfinished' | 'payment_unfinished_plan'

export const DOC_WORD: Record<RejectedDoc['doc'], string> = { cnic: 'CNIC photos', photo: 'profile photo', selfie: 'selfie' }

export function joinAnd(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? ''
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

/** "Please re-upload your selfie first (face not clear)." — or null. */
export function reuploadLine(rejected: RejectedDoc[]): string | null {
  if (rejected.length === 0) return null
  const docs = joinAnd([...new Set(rejected.map((r) => DOC_WORD[r.doc]))])
  const reasons = [...new Set(rejected.map((r) => (r.reason ?? '').trim().replace(/[.\s]+$/, '')).filter(Boolean))]
  return `Please re-upload your ${docs} first${reasons.length ? ` (${reasons.join('; ')})` : ''}.`
}

export function firstNameOf(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] || 'there'
}

/** The stored follow-up record's template key for a message type. */
export function messageTemplateKey(type: MessageType, reupload: boolean): string {
  return `followup_${reupload ? 'reupload_' : ''}${type}`
}

/**
 * The WhatsApp text for one tutor, chosen by their most urgent state. A
 * checkout for something other than the Verification Fee (a plan) gets the
 * stored payment_not_finished text (`planMessage`, already filled) — the
 * Rs 199 wording would be untrue for it.
 */
export function followUpMessage(
  f: TutorFollowFacts,
  name: string,
  nowMs: number,
  planMessage?: string | null,
): { text: string; type: MessageType; templateKey: string } {
  const first = firstNameOf(name)
  const primary = primaryChip(chipsFor(f, nowMs))
  let type: MessageType
  let body: string
  if (primary === 'started' && f.startedPayment && f.startedPayment.planCode !== 'verified' && f.startedPayment.planCode) {
    type = 'payment_unfinished_plan'
    body =
      planMessage?.trim() ||
      `Assalam o Alaikum ${first}, your TutorMint payment didn't complete. You can try again on the plans page. Reply here if you need help. 🙂\n\n${siteLink('/membership-plans')}`
  } else if (primary === 'started') {
    type = 'payment_unfinished'
    body = `Assalam o Alaikum ${first}, you started your Rs 199 Verification Fee but it didn't complete. You can pay from JazzCash, Easypaisa or any bank app using Raast or bank transfer, then upload your receipt. Reply here if you need help. 🙂 You can finish it here:\n${siteLink('/pay/choose')}`
  } else if (primary === 'docs_done') {
    type = 'fee_due'
    body = `Assalam o Alaikum ${first}, your documents are approved ✅. The last step is the one-time Rs 199 Verification Fee. After that you get the Verified badge and can apply to tuitions. Reply here if you need help. 🙂 Pay here:\n${siteLink('/pay/choose')}`
  } else {
    type = 'next_step'
    const pct = Math.max(0, Math.min(100, Math.round(f.completion || 0)))
    body = `Assalam o Alaikum ${first}, your TutorMint profile is ${pct}% complete. The next step is to ${nextPhrase(f)}. If you need any help, just reply here. 🙂 You can continue here:\n${siteLink('/tutor/dashboard')}`
  }
  const lead = reuploadLine(f.rejected)
  return { text: lead ? `${lead}\n\n${body}` : body, type, templateKey: messageTemplateKey(type, !!lead) }
}

/** "Contacted 18 Oct 2026 by Aqsa". `dateText` is already formatted. */
export function contactedLine(dateText: string | null, by: string | null): string | null {
  if (!dateText) return null
  return `Contacted ${dateText} by ${by || 'staff'}`
}

/** "Started 19 Oct 2026, 3:10 pm · Verification Fee · PayPro". */
export function startedLine(dateText: string, planName: string, provider: string | null): string {
  const via = provider === 'paypro' ? 'PayPro' : provider === 'manual' ? 'Bank transfer page' : provider || 'Online'
  return `Started ${dateText} · ${planName} · ${via}`
}

// ------------------------------------------------------- old addresses

export const FOLLOW_UPS_TUTORS = '/admin/follow-ups'

/** The new Follow-ups address for a chip. */
export function chipHref(chip: ChipFilter, extra: Record<string, string | undefined> = {}): string {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(extra)) if (v) q.set(k, v)
  if (chip !== 'all') q.set('chip', chip)
  const s = q.toString()
  return s ? `${FOLLOW_UPS_TUTORS}?${s}` : FOLLOW_UPS_TUTORS
}

/** The Overview lists that were merged → their chip. */
export const OVERVIEW_KEY_CHIP: Record<string, FollowChip> = {
  'todo-uncontacted': 'not_contacted',
  'todo-stuck': 'stuck',
  'todo-stuck-sent': 'contacted',
  'todo-payments': 'started',
}

/** Old Follow-ups ?filter= values → their chip. */
export const LEGACY_FILTER_CHIP: Record<string, FollowChip> = {
  uncontacted: 'not_contacted',
  onboarding: 'stuck',
  payment: 'docs_done',
  followed: 'contacted',
  started_payment: 'started',
}

/**
 * Where an old Follow-ups query now goes, or null when it is already current.
 * `?filter=onboarding` → `?chip=stuck`; `?scope=started_payment` → the default
 * group, chip Started payment. Other params (scope, q, sign-up day) are kept.
 */
export function legacyFollowUpsRedirect(sp: Record<string, string | undefined>): string | null {
  const legacyChip = sp.filter ? LEGACY_FILTER_CHIP[sp.filter] : undefined
  const startedScope = sp.scope === 'started_payment'
  if (!legacyChip && !startedScope) return null
  const keep: Record<string, string | undefined> = {}
  for (const [k, v] of Object.entries(sp)) {
    if (k === 'chip') continue
    if (k === 'filter' && legacyChip) continue
    if (k === 'scope' && startedScope) continue
    keep[k] = v
  }
  const chip = legacyChip ?? (startedScope ? 'started' : parseFollowChip(sp.chip))
  return chipHref(chip, keep)
}

/** A payment-status check's answer, in words. */
export type PaymentCheckOutcome =
  | { state: 'paid'; message: string }
  | { state: 'not_paid'; message: string }
  | { state: 'mismatch'; message: string }
  | { state: 'unreachable'; message: string }

export function paymentCheckOutcome(
  r: { activated: boolean; alreadyActive: boolean; accepted: boolean; ggosOk: boolean; reason?: string },
  checkedText: string,
): PaymentCheckOutcome {
  if (r.alreadyActive || (r.accepted && r.activated)) return { state: 'paid', message: 'Paid ✅' }
  // PayPro has ended (PR-12): nothing is asked of PayPro any more.
  if (r.reason === 'paypro_ended') return { state: 'not_paid', message: 'PayPro has ended — this order can no longer be checked or paid. Ask the member to pay by bank transfer.' }
  if (!r.ggosOk) return { state: 'unreachable', message: 'PayPro could not be reached. Try again in a few minutes.' }
  if (r.accepted && !r.activated) return { state: 'unreachable', message: 'PayPro says paid, but activation did not finish. Try again.' }
  if (r.reason === 'not_paid') return { state: 'not_paid', message: `Not paid yet (checked ${checkedText})` }
  return { state: 'mismatch', message: `PayPro's record does not match this order (checked ${checkedText}). Look at it on Payments.` }
}

/** From the card statuses (lib/tutorDocQueueCore): the CNIC approved and the
 *  photo not rejected (PR-25 — the photo and the selfie are optional, so a
 *  missing or waiting photo never holds it back), and the rejected ones with
 *  their reasons. A Pending re-upload of an approved item counts as approved
 *  for the fee message — the approval still stands. */
export function docFactsFrom(
  s: { cnic: DocLike; profilePic: DocLike; selfie: DocLike } | null | undefined,
  split?: OnboardingSplit,
  cnicNumber?: boolean,
): { docsApproved: boolean; rejected: RejectedDoc[] } {
  if (!s) return { docsApproved: false, rejected: [] }
  // PR-36: with the Owner's settings (shipped code always passes them —
  // check:onboarding), "documents done" is the People stage's rule: every
  // Before-fee document step done, nothing waiting or rejected — CNIC photos
  // or not while they are After fee.
  const st = (d: DocLike): PipeDocState =>
    d.status === 'approved' ? 'approved' : d.status === 'rejected' ? 'rejected' : d.status === 'pending' && d.hasUpload !== false ? 'waiting' : 'none'
  const beforeFeeDocsDone =
    !!split && pipelineStage({ cnic: st(s.cnic), photo: st(s.profilePic), selfie: st(s.selfie), feePaid: false, completion: 0, split, cnicNumber }) === 'approved'
  const items: [RejectedDoc['doc'], DocLike][] = [
    ['cnic', s.cnic],
    ['photo', s.profilePic],
  ]
  const ok = (d: DocLike) => d.status === 'approved' || (d.status === 'pending' && !!d.rereview)
  return {
    docsApproved: (ok(s.cnic) || beforeFeeDocsDone) && s.profilePic.status !== 'rejected',
    rejected: items.filter(([, d]) => d.status === 'rejected').map(([doc, d]) => ({ doc, reason: d.reason ?? null })),
  }
}
type DocLike = { status: string; reason?: string | null; rereview?: boolean; hasUpload?: boolean }

/** The newest of the two contact records (a follow-up and a logged call). */
export function latestContact(
  a: { at: string | null; by: string | null } | null,
  b: { at: string | null; by: string | null } | null,
): { at: string; by: string | null } | null {
  const xs = [a, b].filter((x): x is { at: string; by: string | null } => !!x?.at)
  if (xs.length === 0) return null
  return xs.sort((x, y) => Date.parse(y.at) - Date.parse(x.at))[0]
}

// ------------------------------------------------- reason line (21 Oct 2026)
//
// Every unfinished sign-up is on Follow-ups, of any age, and every card says
// in ONE plain line why they have not finished. First match wins:
//   rejected   "Documents rejected — <document>: <reason>"
//   waiting    "Waiting for our approval (<n> days)"
//   started    "Started Rs 199 payment, didn't finish"
//   docs_done  "Documents approved, fee not paid"
//   stopped    "Stopped at: <step>"
//   no_mobile  "Signed up, never verified mobile"
// plus " · No activity for <n> days" when they were last seen 14+ days ago.

export const INACTIVE_DAYS = 14

export type ReasonKind = 'rejected' | 'waiting' | 'started' | 'docs_done' | 'stopped' | 'no_mobile' | 'unfinished'

export const REASON_DOC_NAME: Record<RejectedDoc['doc'], string> = { cnic: 'CNIC', photo: 'Profile photo', selfie: 'Selfie' }

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const daysSince = (iso: string | null | undefined, nowMs: number): number | null => {
  const t = Date.parse(iso ?? '')
  return Number.isFinite(t) ? Math.max(0, Math.floor((nowMs - t) / DAY)) : null
}

/** Who acts next: the Owner when documents are waiting for a decision
 *  (and nothing is rejected), the tutor otherwise. */
export function waitChip(f: TutorFollowFacts): WaitChip {
  return reasonKind(f) === 'waiting' ? 'on_us' : 'on_tutor'
}

export function reasonKind(f: TutorFollowFacts): ReasonKind {
  if (f.rejected.length > 0) return 'rejected'
  if (f.docsWaiting) return 'waiting'
  if (f.startedPayment) return 'started'
  if (!f.feePaid && f.docsApproved && isFeeStep(f.stoppedStep)) return 'docs_done'
  if (f.stoppedStep === 'mobile' || f.stoppedStep === 'contact') return 'no_mobile'
  if (f.stoppedStep && f.stoppedStep !== 'verify') return 'stopped'
  return 'unfinished'
}

/** "No activity for 21 days", or null. Last seen = the newer of their last
 *  visit and their sign-up (someone who never came back is counted from then). */
export function inactivityLine(f: Pick<TutorFollowFacts, 'lastSeenAt' | 'joinedAt'>, nowMs: number): string | null {
  const times = [f.lastSeenAt, f.joinedAt].map((x) => Date.parse(x ?? '')).filter(Number.isFinite)
  if (times.length === 0) return null
  const days = Math.floor((nowMs - Math.max(...times)) / DAY)
  return days >= INACTIVE_DAYS ? `No activity for ${days} days` : null
}

/** The card's one reason line. */
export function followReason(f: TutorFollowFacts, nowMs: number, planName?: string | null): { kind: ReasonKind; text: string } {
  const kind = reasonKind(f)
  let text: string
  switch (kind) {
    case 'rejected':
      text = `Documents rejected — ${f.rejected
        .map((r) => {
          const why = (r.reason ?? '').trim().replace(/[.\s]+$/, '')
          return why ? `${REASON_DOC_NAME[r.doc]}: ${why}` : REASON_DOC_NAME[r.doc]
        })
        .join('; ')}`
      break
    case 'waiting': {
      const n = daysSince(f.waitingSince, nowMs)
      text = `Waiting for our approval (${n === null || n === 0 ? 'under 1 day' : plural(n, 'day')})`
      break
    }
    case 'started':
      text =
        !f.startedPayment?.planCode || f.startedPayment.planCode === 'verified'
          ? "Started Rs 199 payment, didn't finish"
          : `Started ${planName || 'plan'} payment, didn't finish`
      break
    case 'docs_done':
      text = 'Documents approved, fee not paid'
      break
    case 'no_mobile':
      text = 'Signed up, never verified mobile'
      break
    case 'stopped':
      text = `Stopped at: ${NEXT_LABEL[f.stoppedStep as FollowStep]}`
      break
    default:
      text = f.feePaid ? 'Paid, documents not finished' : 'Not finished'
  }
  const idle = inactivityLine(f, nowMs)
  return { kind, text: idle ? `${text} · ${idle}` : text }
}

/** Done, so off Follow-ups: the Verification Fee paid, the CNIC (PR-25)
 *  approved — and, because a paid tutor whose profile is not finished stays on
 *  the list ("Paid, profile not finished"), every onboarding step done. */
export function tutorDone(f: Pick<TutorFollowFacts, 'feePaid' | 'docsApproved' | 'stoppedStep' | 'rejected'>): boolean {
  return f.feePaid && f.docsApproved && f.rejected.length === 0 && (f.stoppedStep === null || f.stoppedStep === 'verify')
}

/** WhatsApp is not offered on a card that is waiting on us — staff should not
 *  chase someone who is waiting for our decision. */
export function showWhatsApp(chips: readonly FollowChip[]): boolean {
  return !chips.includes('on_us')
}
