// lib/payCnicCore.ts
//
// PR-45 Part C (pure; test:pr45): the "CNIC number" box on the fee's payment
// page (/pay/choose, "Complete your verification").
//
//   • Shown only to a tutor paying the Verification Fee who has not given a
//     CNIC number yet. With the number on file there is no box and the bank
//     details are the first thing on the page.
//   • Required when the CNIC number is a Before-fee step for this tutor — the
//     Owner's split read through loadTutorSplit (earlier sign-ups, defaults):
//     the bank details stay visible, but the receipt cannot be submitted until
//     the number is saved ("Add your CNIC number first." beside Submit; the
//     receipt route refuses it too).
//   • Optional for tutors who signed up from 1 Jan 2027 (splitForTutor makes
//     the CNIC After fee for them): "You can also add it later." Paying is never
//     blocked; their document period is unchanged.
// The number is saved through /api/identity save-number — the same path as
// onboarding and Edit Profile (completion, the Before-fee flag, the badge).

export type PayCnicBox = 'none' | 'required' | 'optional'

export const PAY_CNIC_TITLE = 'CNIC number'
export const PAY_CNIC_FIRST = 'Add your CNIC number first.'
export const PAY_CNIC_LATER = 'You can also add it later.'
export const PAY_CNIC_SAVE = 'Save'
export const PAY_CNIC_SAVED = 'CNIC number saved.'

/** Does the tutor have a CNIC number on file? (the onboarding step's own rule: non-blank). */
export function hasCnicNumber(cnicNumber: string | null | undefined): boolean {
  return (cnicNumber ?? '').trim().length > 0
}

export function payCnicBox(f: {
  isFee: boolean
  role: string | null | undefined
  cnicNumber: string | null | undefined
  /** The tutor's own split: is the CNIC number a Before-fee step? */
  cnicNumberBeforeFee: boolean
}): PayCnicBox {
  if (!f.isFee || f.role !== 'tutor') return 'none'
  if (hasCnicNumber(f.cnicNumber)) return 'none'
  return f.cnicNumberBeforeFee ? 'required' : 'optional'
}

/** May the fee receipt be submitted? Refused only while a required number is missing. */
export function payCnicBlocks(box: PayCnicBox, savedHere: boolean): boolean {
  return box === 'required' && !savedHere
}
