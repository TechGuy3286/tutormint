// lib/cnicStepCore.ts
//
// PR-42 Part C: the easier CNIC step (pure; test:pr42). The same words on the
// old-cohort onboarding step, the new group's after-fee upload and Edit Profile.

/** Above the number field, with a "Privacy Policy" link after it. */
export const CNIC_PRIVACY_LINE =
  'Your CNIC number is private. Only TutorMint staff see it, never parents. It keeps fake accounts off TutorMint.'
export const PRIVACY_HREF = '/privacy'

/** A plain error when the typed number is not 13 digits (null = fine or empty). */
export function cnicDigitsError(input: string | null | undefined): string | null {
  const ascii = (input ?? '').replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (d) => String(d.codePointAt(0)! & 0x0f))
  const n = ascii.replace(/\D/g, '').length
  if (n === 0 || n === 13) return null
  if (n < 13) return `A CNIC number has 13 digits. You have typed ${n}. Please check it against your card.`
  return 'A CNIC number has 13 digits. Please check it against your card.'
}

export const SCAN_FROM_PHOTO = 'Scan from photo'
export const SCAN_FILLED = 'We read this number from your photo. Please check it against your card.'
export const SCAN_NOTHING = 'We could not read the number from the photo. Please type it.'
