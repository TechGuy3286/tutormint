// lib/numberRemovalCore.ts — PURE. "This is my number — please remove it"
// (owner, 7 Dec 2026 — PR-28 Part E).
//
// Under every tuition's "Problem with this job" link — on EVERY tuition, posted
// by a parent or by staff, so nothing hints how a post was made — anyone (signed
// in or not) can ask for their number to be removed:
//
//   1. They type the number shown on the tuition. It must be one of the
//      tuition's own contact numbers (any format — 0300…, +92 300…, 92300…).
//      Nothing about the number is ever shown back: no full number, no hint of
//      which digits differ.
//   2. A one-time SMS code goes to that number (lib/otp purpose
//      'number_removal': 10 minutes, at most 3 codes a number a day, a new code
//      replaces the old one, 5 wrong tries lock it). At most 3 code requests a
//      day from one device and from one internet address.
//   3. With the right code: every tuition with that number is paused (the
//      complaint pause — "not available" at its address, restorable by the Owner
//      with Unpause all), the number goes on the Do not use list (blocked from
//      future posting), the Owner's bell rings (number masked), and the person
//      sees "Done. Your number has been removed from TutorMint."
//
// Logged with the number masked only; never a full number in a log, an audit
// row or a bell.

export const REMOVE_NUMBER_LABEL = 'This is my number — please remove it'
export const REMOVE_DONE = 'Done. Your number has been removed from TutorMint.'
export const REMOVE_NO_MATCH = 'That number is not the one on this tuition. Please type the number shown on this tuition.'
export const REMOVE_BAD_NUMBER = 'Please type a Pakistani mobile number, for example 0300 1234567.'
export const REMOVE_TOO_MANY = 'You have asked for too many codes today. Please try again tomorrow or contact support.'
export const REMOVE_UNAVAILABLE = 'This is not working right now. Please try again in a few minutes.'
export const REMOVE_CODE_SENT = 'We sent a 6-digit code to that number by SMS. Enter it below. It works for 10 minutes.'
export const REMOVE_EXPLAIN =
  'If this tuition shows your mobile number and you want it removed, type the number below. We will send a code to it by SMS to check it is yours. Then every tuition with your number is taken down and your number cannot be posted again.'

/** Codes a device and an internet address may ask for in a day. */
export const REMOVE_DAILY_REQUESTS = 3
/** The device cookie the per-device limit is keyed on (random, nothing else). */
export const DEVICE_COOKIE = 'tm_dev'

export const NUMBER_REMOVAL_REASON = 'The number’s owner asked to remove it (SMS code checked on the tuition page).'
export const SELF_SERVICE_NAME = 'Number owner (self-service)'

/** Is the number typed one of the tuition's own numbers? Both sides as MSISDNs
 *  (923XXXXXXXXX); the caller normalises. Never says which part differs. */
export function numberMatches(typed: string | null, tuitionNumbers: readonly string[]): boolean {
  return !!typed && tuitionNumbers.includes(typed)
}

/** The tuitions a removal pauses: every one whose own contact data or parent
 *  account holds the number, except those already taken down for the same
 *  reason (a complaint pause or a withdrawal) — those stay as they are. */
export function tuitionsToPause<T extends { status: string; hidden_reason: string | null }>(rows: readonly T[]): T[] {
  return rows.filter((r) => !(r.status === 'hidden' && (r.hidden_reason === 'contact_complaint' || r.hidden_reason === 'contact_withdrawn')))
}

/** The Owner's bell line — the number masked, counts only. */
export function ownerBellBody(p: { masked: string; paused: number; alreadyListed: boolean }): string {
  const what = p.paused === 1 ? '1 tuition paused' : `${p.paused} tuitions paused`
  return `${p.masked} — ${what}${p.alreadyListed ? '; the number was already on Do not use' : '; added to Do not use'}. They confirmed it with an SMS code on the tuition page.`
}

/** A device id from the cookie: a random token we set, nothing more. */
export function validDeviceId(v: string | null | undefined): string | null {
  return v && /^[A-Za-z0-9_-]{16,64}$/.test(v) ? v : null
}
