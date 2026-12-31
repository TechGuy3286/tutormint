// lib/staffContactCore.ts — PURE, client-safe. How staff reach a member (PR-48).
//
// THE NUMBER every staff WhatsApp action uses — People cards (tutors and
// parents), follow-ups, Send welcome, the status image, social links, the
// "verify your mobile" template, Matching tutors (PR-38) and the deck-related
// templates — ONE rule:
//   1. the member's separate WhatsApp number when one is saved
//      (profiles.whatsapp, else the legacy tutor_profiles.whatsapp_number);
//   2. otherwise the OTP-VERIFIED mobile, shown with a small grey "Using mobile";
//   3. otherwise nothing — no WhatsApp button.
// A display / action fallback only: no stored number is ever written or
// changed. The WhatsApp-updates opt-out and every other exclusion stay with the
// screen that applies them.
//
// THE FOLLOW-UP EMAIL (PR-48 Part B): a member with no verified mobile but a
// real email address gets an "Email" button instead of the "can't follow up"
// line. The server sends "Finish your TutorMint sign-up" through Resend; staff
// never see the address. At most one every 3 days per member ("Emailed <date>",
// disabled until then); at the daily email limit nothing is sent and staff read
// "Email limit reached for today. Try tomorrow.". Neither a mobile nor an email
// → "No contact details — can't follow up".

import { normalisePkMobile } from '@/lib/phone'

export type WaSource = 'whatsapp' | 'mobile' | null

export type NumberFacts = {
  /** profiles.whatsapp. */
  whatsapp?: string | null
  /** The legacy tutor_profiles.whatsapp_number (tutors only). */
  whatsappNumber?: string | null
  /** profiles.phone_number. */
  mobile?: string | null
  /** profiles.phone_verified_at is set. */
  mobileVerified: boolean
}

/** The number for every staff WhatsApp action: the saved WhatsApp number, else
 *  the OTP-verified mobile, else none. Returns the 92XXXXXXXXXX form. */
export function staffWhatsAppNumber(n: NumberFacts): { source: WaSource; msisdn: string | null } {
  const wa = normalisePkMobile(n.whatsapp) ?? normalisePkMobile(n.whatsappNumber)
  if (wa) return { source: 'whatsapp', msisdn: wa }
  const mobile = n.mobileVerified ? normalisePkMobile(n.mobile) : null
  if (mobile) return { source: 'mobile', msisdn: mobile }
  return { source: null, msisdn: null }
}

/** The raw stored value the chosen number came from (for a masked display). */
export function usedRawNumber(n: NumberFacts, source: WaSource): string | null {
  if (source === 'whatsapp') return normalisePkMobile(n.whatsapp) ? (n.whatsapp ?? null) : (n.whatsappNumber ?? null)
  if (source === 'mobile') return n.mobile ?? null
  return null
}

/** The small grey line under a WhatsApp button that uses the mobile. */
export const USING_MOBILE_TAG = 'Using mobile'

/** No verified mobile and no email address: nobody can follow up. */
export const NO_CONTACT_LINE = "No contact details — can't follow up"

// --------------------------------------------------------- follow-up email ---

export const FOLLOW_UP_EMAIL_TEMPLATE = 'fu_signup_email'
export const FOLLOW_UP_EMAIL_SUBJECT = 'Finish your TutorMint sign-up'
/** Stored on the member_follow_ups row (channel 'email'). */
export const FOLLOW_UP_EMAIL_TEMPLATE_KEY = 'fu_signup_email'
export const FOLLOW_UP_EMAIL_TIMELINE = 'Sent a follow-up email'

/** A stored follow-up that was this email: a tutor's stage follow-up
 *  ("pipe_<stage>_email") or the plain one (parents, other stages). */
export function isFollowUpEmailKey(key: string | null | undefined): boolean {
  return key === FOLLOW_UP_EMAIL_TEMPLATE_KEY || /^pipe_(?:missing|rejected|approved)_email$/.test(key ?? '')
}
export const EMAIL_GAP_DAYS = 3
const DAY_MS = 86_400_000
export const EMAIL_GAP_MS = EMAIL_GAP_DAYS * DAY_MS
export const EMAIL_LIMIT_LINE = 'Email limit reached for today. Try tomorrow.'
export const EMAIL_BUTTON = 'Email'

const SYNTHETIC = /@users\.tutormint\.org$/i
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** A real mailbox: an email shape, never the auto-made @users.tutormint.org. */
export function realEmail(email: string | null | undefined): boolean {
  const e = String(email ?? '').trim()
  return EMAIL_SHAPE.test(e) && !SYNTHETIC.test(e)
}

/** An address the follow-up email may go to: a real mailbox that is not
 *  waiting for its confirmation link (profiles.email_pending_confirm — the
 *  email rules send such an address nothing but that link). */
export function usableEmail(email: string | null | undefined, pendingConfirm?: boolean | null): boolean {
  return realEmail(email) && !pendingConfirm
}

export type EmailFollowFacts = {
  /** A WhatsApp number or verified mobile (staffWhatsAppNumber found one). */
  reachable: boolean
  /** usableEmail(...) — never the address itself. */
  hasEmail: boolean
  /** The newest follow-up email to this member that was not undone. */
  lastEmailedAt: string | null
}

export type EmailFollowState =
  | { kind: 'none' } // a number: the WhatsApp / Call path, no Email
  | { kind: 'email'; emailedAt: string | null; nextAt: string | null } // the Email button
  | { kind: 'no_contact' } // no number, no usable email

/** Which follow-up a member gets: WhatsApp (a number), Email (no number, an
 *  email address), or nothing ("No contact details"). */
export function emailFollowState(f: EmailFollowFacts, nowMs: number): EmailFollowState {
  if (f.reachable) return { kind: 'none' }
  if (!f.hasEmail) return { kind: 'no_contact' }
  const last = f.lastEmailedAt ? Date.parse(f.lastEmailedAt) : NaN
  if (Number.isFinite(last) && nowMs - last < EMAIL_GAP_MS) {
    return { kind: 'email', emailedAt: f.lastEmailedAt, nextAt: new Date(last + EMAIL_GAP_MS).toISOString() }
  }
  return { kind: 'email', emailedAt: Number.isFinite(last) ? f.lastEmailedAt : null, nextAt: null }
}

/** The 3-day rule: may one be sent now? */
export function emailAllowed(lastEmailedAt: string | null, nowMs: number): boolean {
  const last = lastEmailedAt ? Date.parse(lastEmailedAt) : NaN
  return !Number.isFinite(last) || nowMs - last >= EMAIL_GAP_MS
}

/** "Emailed 31 Dec" — the disabled button's label. */
export function emailedLabel(at: string, dayText: (iso: string) => string): string {
  return `Emailed ${dayText(at)}`
}

/** The email's plain text (the Owner's wording). */
export function followUpEmailText(a: { firstName: string; link: string; supportWhatsapp: string }): string {
  const name = a.firstName.trim() || 'there'
  return `Assalam o Alaikum ${name}, your TutorMint profile is almost ready. Please verify your mobile number to continue: ${a.link}. If you need help, message us on WhatsApp: ${a.supportWhatsapp}.`
}

/** The sign-in link: back to the step that verifies the mobile. */
export function followUpEmailLink(site: string, role: 'tutor' | 'parent'): string {
  const next = role === 'tutor' ? '/tutor/onboarding' : '/parent/dashboard/settings?open=mobile'
  return `${site.replace(/\/+$/, '')}/login?next=${encodeURIComponent(next)}`
}

/** Did the send fail because Resend's (or our) daily limit is reached? */
export function isDailyLimitFailure(reason: string | null | undefined): boolean {
  const r = String(reason ?? '').toLowerCase()
  return /daily limit|daily_quota|quota|resend 429/.test(r)
}
