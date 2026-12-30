// lib/verifyIntent.ts
//
// PR-42 (client-safe): what an unpaid tutor was doing when the "Verify your
// account to apply" sheet opened — apply to a tuition, or view its number — so
// the payment remembers that tuition (payments.return_to) and, once the fee is
// approved, the tutor lands back on it and it continues by itself (the tuition
// page's ApplyPanel / ViewNumberLink read ?paid=1, and ?reveal=1 for a number).
//
// Held for the next sheet only, in memory: the payment row is the durable copy.

export type VerifyIntentAction = 'apply' | 'number'
export type VerifyIntent = { path: string; action: VerifyIntentAction }

/** The query flag that says "reveal the number" when the tutor comes back. */
export const REVEAL_PARAM = 'reveal'

let pending: VerifyIntent | null = null

export function setVerifyIntent(i: VerifyIntent | null): void {
  pending = i
}

export function takeVerifyIntent(): VerifyIntent | null {
  const i = pending
  pending = null
  return i
}

/** The page the payment should bring the tutor back to. */
export function intentReturnPath(i: VerifyIntent): string {
  if (i.action !== 'number') return i.path
  const [path, query = ''] = i.path.split('?')
  const params = new URLSearchParams(query)
  params.set(REVEAL_PARAM, '1')
  return `${path}?${params.toString()}`
}

/** The sheet's words (no amount — that is only on the payment-choice page).
 *  PR-45 Part D: the title is a large, bold headline (UpgradeSheet draws a
 *  tutor verify gate's title big). */
export const VERIFY_SHEET_TITLE = 'Sorry! Your profile is not verified yet.'
export const VERIFY_SHEET_TEXT = 'Verified tutors can apply to tuitions and get the green badge.'
export const VERIFY_NOW = 'Verify now'

/** The gate the "Not verified yet" chip opens (marked by its href so the sheet
 *  counts it as a badge tap). */
export const VERIFY_BADGE_HREF = '/pay/choose?plan=verified&from=badge'
