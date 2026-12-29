// lib/docPeriodCore.ts — PR-42 Part A (owner, 29 Dec 2026). PURE.
//
// "Pay first, CNIC within the document period" — ONLY for tutors who signed
// up on or after 1 January 2027 00:00 Pakistan time (DOC_PERIOD_COHORT_START).
// Tutors who signed up before that moment keep the PR-35/36 rules exactly.
//
// For the new group:
//   • onboarding never asks the CNIC number or photos before the fee
//     (lib/onboardingSettingsCore splitForTutor forces both After fee);
//   • paying the Verification Fee gives the Verified badge at once, with no
//     documents (lib/onboardingState stores the flag; lib/badgeRule reads the
//     period);
//   • the CNIC number + front + back are due within the document period: the
//     Owner's "Documents due within N days" (default 15), counted from the
//     moment the fee is paid. The due date is STORED when the fee is paid
//     (tutor_document_periods, migration 262) and can never be moved — no
//     route, no role, and a database trigger refuses any change;
//   • the tutor never sees a number of days, a countdown or a date — only the
//     plain reminders below (days 1, 3, 7, 11, then the "paused soon" one the
//     day before the due date);
//   • the due date passing without all three → the account is LOCKED (the
//     5-minute job; `locked_at`): hidden from Browse and search, noindex, out
//     of the sitemap, no badge, no applying / numbers / messages / requests;
//   • uploading all three unlocks it AT ONCE (no staff approval — staff review
//     afterwards); a later rejection follows the normal reject flow and never
//     locks again;
//   • Google: noindex and out of the sitemap until all three are uploaded.
//
// Every status, badge, Browse, index and sitemap decision reads the period
// through THIS module (`npm run check:onboarding` fails otherwise).

/** 1 January 2027 00:00 in Pakistan (UTC+5) = 31 Dec 2026 19:00 UTC. */
export const DOC_PERIOD_COHORT_START = '2026-12-31T19:00:00.000Z'
const COHORT_START_MS = Date.parse(DOC_PERIOD_COHORT_START)

/** Is this account (its sign-up time = profiles.created_at) in the new group? */
export function isDocPeriodCohort(signedUpAt: string | null | undefined): boolean {
  if (!signedUpAt) return false
  const t = Date.parse(signedUpAt)
  return Number.isFinite(t) && t >= COHORT_START_MS
}

// ── The Owner's setting ────────────────────────────────────────────────────

export const DOCS_DUE_SETTING_KEY = 'onboarding.docs_due_days'
export const DEFAULT_DOCS_DUE_DAYS = 15
export const MIN_DOCS_DUE_DAYS = 3
export const MAX_DOCS_DUE_DAYS = 60

export function isValidDocsDueDays(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= MIN_DOCS_DUE_DAYS && v <= MAX_DOCS_DUE_DAYS
}

/** The stored value → whole days; anything wrong → the default. Never throws. */
export function parseDocsDueDays(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\s*\d+\s*$/.test(raw) ? Number(raw.trim()) : NaN
  return isValidDocsDueDays(n) ? n : DEFAULT_DOCS_DUE_DAYS
}

// ── The period ─────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000

/** The due date stored when the fee is paid: paid time + N whole days. */
export function docsDueAt(paidAtIso: string, days: number): string {
  return new Date(Date.parse(paidAtIso) + days * DAY_MS).toISOString()
}

/**
 * One tutor's document period, as stored (tutor_document_periods). null = no
 * period: a tutor who signed up before 1 Jan 2027, or one who has not paid.
 */
export type DocPeriod = {
  paidAt: string
  dueAt: string
  /** All three (CNIC number + front + back) were on file — the unlock. */
  uploadedAt: string | null
  /** Set by the job when the due date passed without all three; cleared on upload. */
  lockedAt: string | null
}

/** The CNIC number, front and back — the three things the period asks for. */
export type CnicUploads = { number: boolean; front: boolean; back: boolean }

export function cnicUploadsComplete(u: CnicUploads): boolean {
  return u.number && u.front && u.back
}

/** The account is locked (paused for documents). The stored stamp decides, so
 *  the database copies (tutor_directory, tutor_visible_profiles,
 *  listed_tutor_slugs) and TypeScript always agree. */
export function docsLocked(p: DocPeriod | null | undefined): boolean {
  return !!p && !!p.lockedAt && !p.uploadedAt
}

/** Still inside the period with documents to upload (not locked, not done). */
export function docsDue(p: DocPeriod | null | undefined): boolean {
  return !!p && !p.uploadedAt && !p.lockedAt
}

/** Should the job lock this tutor now? Due date passed, nothing uploaded, not locked yet. */
export function lockDue(p: DocPeriod | null | undefined, nowMs: number): boolean {
  return !!p && !p.uploadedAt && !p.lockedAt && Date.parse(p.dueAt) <= nowMs
}

/** The Verified badge is withheld while the account is locked. */
export function periodBlocksBadge(p: DocPeriod | null | undefined): boolean {
  return docsLocked(p)
}

/** Google: a tutor with a period is indexable only once all three are uploaded
 *  (and never while locked). No period (the old group) → no effect. */
export function periodBlocksIndex(p: DocPeriod | null | undefined): boolean {
  return !!p && (!p.uploadedAt || docsLocked(p))
}

/** Browse / search / the public profile: hidden while locked. */
export function periodBlocksListing(p: DocPeriod | null | undefined): boolean {
  return docsLocked(p)
}

/** Whole days left before the due date, rounded up; 0 once it has passed.
 *  STAFF ONLY — the tutor never sees a number of days or a date. */
export function daysLeft(p: Pick<DocPeriod, 'dueAt'>, nowMs: number): number {
  return Math.max(0, Math.ceil((Date.parse(p.dueAt) - nowMs) / DAY_MS))
}

/** "Documents due soon (3 days or less)" — Overview to-do. */
export const DUE_SOON_DAYS = 3
export function docsDueSoon(p: DocPeriod | null | undefined, nowMs: number): boolean {
  return docsDue(p) && Date.parse(p!.dueAt) - nowMs <= DUE_SOON_DAYS * DAY_MS
}

// ── Reminders (in-app + email; never SMS) ───────────────────────────────────

export const REMINDER_DAYS = [1, 3, 7, 11] as const

export type Reminder = { day: number; final: boolean }

/**
 * The reminder schedule for an N-day period: days 1, 3, 7 and 11 that fall
 * before the last day, then the "paused soon" reminder on day N − 1 (day 14
 * of 15). A short period simply has fewer.
 */
export function reminderSchedule(days: number): Reminder[] {
  const last = days - 1
  const out: Reminder[] = REMINDER_DAYS.filter((d) => d < last).map((d) => ({ day: d, final: false }))
  if (last >= 1) out.push({ day: last, final: true })
  return out
}

/**
 * The reminder to send now, or null: the LATEST scheduled one whose time has
 * come and that was not sent — never two at once after a pause in the job,
 * never after the upload, the lock or the due date.
 */
export function reminderDue(p: DocPeriod, sent: readonly number[], nowMs: number): Reminder | null {
  if (!docsDue(p)) return null
  const paid = Date.parse(p.paidAt)
  const due = Date.parse(p.dueAt)
  if (!(nowMs < due)) return null
  const days = Math.round((due - paid) / DAY_MS)
  const reached = reminderSchedule(days).filter((r) => paid + r.day * DAY_MS <= nowMs)
  const latest = reached[reached.length - 1]
  if (!latest) return null
  // A later reminder already went out (or this one): nothing to send.
  if (sent.some((d) => d >= latest.day)) return null
  return latest
}

// ── The words (plain English; no number of days, no date, no amount) ───────

export const REMINDER_TEXT = 'Upload your CNIC to keep your account active.'
export const FINAL_REMINDER_TEXT = 'Your account will be paused soon. Upload your CNIC to keep it active.'
export const PAUSED_TEXT = 'Your account is paused. Upload your CNIC to unlock it.'
export const NOT_AVAILABLE_TEXT = 'This tutor is not available right now.'
export const UPLOAD_NOW = 'Upload now'

/** Where the tutor uploads the CNIC number + both photos. */
export const DOCS_UPLOAD_HREF = '/account/documents'
/** The page a locked tutor sees (and only it, Help & Support and Logout). */
export const DOCS_PAUSED_HREF = '/account/documents'

export function reminderText(r: Reminder): string {
  return r.final ? FINAL_REMINDER_TEXT : REMINDER_TEXT
}

// ── Staff (People chips, labels) ────────────────────────────────────────────

/** People → Tutors stage-row chips (overlays on Paid, like "Paid, not verified"). */
export const DOCS_DUE_TAG = 'docs_due'
export const DOCS_DUE_LABEL = 'Documents due'
export const DOCS_PAUSED_TAG = 'docs_paused'
export const DOCS_PAUSED_LABEL = 'Paused: documents missing'
/** People → Tutors on the "Documents due" chip. */
export const DOCS_DUE_HREF = '/admin/users?tab=tutors&stage=docs_due'

/** "Documents due (3 days left)" — staff only. */
export function docsDueLabel(p: Pick<DocPeriod, 'dueAt'>, nowMs: number): string {
  const n = daysLeft(p, nowMs)
  return `${DOCS_DUE_LABEL} (${n} ${n === 1 ? 'day' : 'days'} left)`
}

/** The staff label for a tutor's period, or null when there is nothing due. */
export function periodStaffLabel(p: DocPeriod | null | undefined, nowMs: number): string | null {
  if (docsLocked(p)) return DOCS_PAUSED_LABEL
  if (docsDue(p)) return docsDueLabel(p!, nowMs)
  return null
}

/** The overlay tags a People card carries. */
export function periodTags(p: DocPeriod | null | undefined): string[] {
  if (docsLocked(p)) return [DOCS_PAUSED_TAG]
  if (docsDue(p)) return [DOCS_DUE_TAG]
  return []
}

/** The staff WhatsApp template's key and built-in wording (Team inbox →
 *  Templates → Follow-ups). Seeded by migration 262 with exactly this text. */
export const FU_CNIC_DUE_KEY = 'fu_cnic_due' as const
export const FU_CNIC_DUE_DEFAULT =
  'Assalam o Alaikum {first_name}, please upload your CNIC on TutorMint to keep your account active:\n{continue_link}\n\nNeed help? WhatsApp us on {support_whatsapp}.'

/** The one Terms sentence (Terms → Fees and refunds; the FAQ agrees). */
export const TERMS_DOCUMENTS_SENTENCE =
  'Verified tutors must submit their identity documents. Accounts without them may be paused until they are uploaded.'
