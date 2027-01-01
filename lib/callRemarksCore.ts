// lib/callRemarksCore.ts — PR-51 (owner, 1 Jan 2027). PURE, client-safe.
//
// PART A — the Call pop-up ("Reached them?": Yes, talked / No answer / Wrong
// number) after Call, for every member staff can follow up: unpaid tutors (as
// before), paid tutors, Not interested tutors and parents. Optional "Remarks":
// at most 300 characters, saved with the call and shown on the member's
// timeline; a phone number, CNIC number or email is refused with ONE plain
// message. The remarks are never written to the audit log or any other log.
//
// PART B — Call on a computer. Only a PHONE (touch, no hover, a mobile
// browser) follows a tel: link; anything else — a laptop, a desktop, a tablet,
// or a device we are not sure about — opens the pop-up with the full number
// and a Copy button instead (a tel: link on a computer is what makes Chrome ask
// "Open Pick an app?"). Showing the number there is the member page's logged
// "Show" (member.contact_reveal, the same route and permissions).

import { emailSpans, numberSpans } from '@/lib/postRedactCore'

export const REMARKS_MAX = 300

/** The one message for a phone number, CNIC or email typed into Remarks. */
export const REMARKS_PII_MESSAGE = "Please don't type phone numbers, CNIC or email here."

export const REMARKS_TOO_LONG = `Keep the remarks under ${REMARKS_MAX} characters.`

/** What is wrong with these remarks, or null. Empty is fine (optional). */
export function remarksProblem(raw: string | null | undefined): string | null {
  const t = cleanRemarks(raw)
  if (!t) return null
  if (t.length > REMARKS_MAX) return REMARKS_TOO_LONG
  // Mobiles in any format, CNIC shapes, 10+ digit runs (Urdu / Arabic-Indic
  // digits count) and emails — the same shapes the AI redaction catches.
  if (numberSpans(t).length > 0 || emailSpans(t).length > 0) return REMARKS_PII_MESSAGE
  return null
}

/** Trimmed, inner whitespace runs kept as single spaces; '' when empty. */
export function cleanRemarks(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** null when empty, else the cleaned remarks (callers check remarksProblem first). */
export function storedRemarks(raw: string | null | undefined): string | null {
  const t = cleanRemarks(raw)
  return t ? t : null
}

// ------------------------------------------------------------------ outcomes

export const CALL_OUTCOMES = ['yes', 'no_answer', 'wrong_number'] as const
export type CallOutcome = (typeof CALL_OUTCOMES)[number]

export const CALL_OUTCOME_LABEL: Record<CallOutcome, string> = {
  yes: 'Yes, talked',
  no_answer: 'No answer',
  wrong_number: 'Wrong number',
}

/** How a call is saved, by the member's role (tutor rules: lib/callRecordCore). */
export type CallSave =
  /** A tutor: "Yes" is a call follow-up (PR-49 rules); an attempt is tutor_contact_logs. */
  | { who: 'tutor'; as: 'follow_up' | 'attempt' }
  /** A parent: "Yes" is a parent follow-up (source 'parents'); an attempt is parent_call_attempts. */
  | { who: 'parent'; as: 'follow_up' | 'attempt' }
  | { who: 'refuse'; status: number; error: string }

export function planCallSave(role: string | null | undefined, outcome: CallOutcome): CallSave {
  const as = outcome === 'yes' ? 'follow_up' : 'attempt'
  if (role === 'tutor') return { who: 'tutor', as }
  // An academy account is a parent-side account (the member page treats it so).
  if (role === 'parent' || role === 'academy') return { who: 'parent', as }
  return { who: 'refuse', status: 404, error: 'That member was not found.' }
}

// -------------------------------------------------------------------- device

export type DeviceFacts = {
  /** matchMedia('(pointer: coarse)') */
  coarse: boolean
  /** matchMedia('(hover: none)') */
  hoverNone: boolean
  /** navigator.userAgent */
  ua: string
  /** navigator.userAgentData?.mobile, when the browser gives it. */
  uaMobile?: boolean | null
}

/** A phone browser (Android phones, iPhone, other mobile browsers). Android
 *  TABLETS have no "Mobile" in their agent; iPads report a Mac — both are "not
 *  sure", so they get the computer version. */
const MOBILE_UA = /\b(iPhone|iPod|Windows Phone|IEMobile|Opera Mini|BlackBerry)\b|Android.*\bMobile\b|\bMobile\b.*Firefox/i

/**
 * May this device dial a tel: link? Only when EVERY sign says phone: a coarse
 * touch pointer, no hover and a mobile browser. Anything unclear → false (the
 * computer version, which never opens tel:).
 */
export function canDialHere(f: Partial<DeviceFacts> | null | undefined): boolean {
  if (!f) return false
  if (f.coarse !== true || f.hoverNone !== true) return false
  if (f.uaMobile === true) return true
  if (f.uaMobile === false) return false
  return MOBILE_UA.test(String(f.ua ?? ''))
}
