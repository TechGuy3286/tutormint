// lib/mobileVerifyCore.ts
//
// PR-43 Parts B and C (pure, client-safe, test:pr43).
//
//   • "Didn't get the code?" on the mobile OTP screens: a link to TutorMint
//     support on WhatsApp with one fixed line. The one-code-for-life rule stays
//     (no resend, no timer). The link carries only the support number and the
//     fixed text — never the member's number or anything personal.
//   • Staff: the People filter "Mobile not verified" (tutors and parents,
//     newest first) and the WhatsApp template fu_mobile_verify. Staff then use
//     the existing manual mobile-verify action (same permissions as today).
//   • "My WhatsApp number is the same as my mobile" (onboarding and Edit
//     Profile): ticked by default when the tutor has a verified mobile and no
//     different WhatsApp number saved; ticked = the verified mobile is saved
//     as the WhatsApp number, one tap. Existing data is never changed by it.

import { waSendHref } from '@/lib/waLinkCore'
import { SUPPORT_WHATSAPP_FALLBACK } from '@/lib/supportContacts'
import { normalisePkMobile } from '@/lib/phone'

export const OTP_HELP_LABEL = "Didn't get the code? Message us on WhatsApp"
export const OTP_HELP_TEXT = "Assalam o Alaikum, I didn't receive my TutorMint sign-up code."

/** The support chat with the fixed line (no member data in it). */
export function otpHelpHref(supportMsisdn: string = SUPPORT_WHATSAPP_FALLBACK): string {
  return waSendHref(supportMsisdn, OTP_HELP_TEXT)
}

/** The People filter row (param `mob`, stored tag `mob`). */
export const MOBILE_FILTER_PARAM = 'mob'
export const MOBILE_UNVERIFIED = 'unverified'
export const MOBILE_UNVERIFIED_LABEL = 'Mobile not verified'
export const MOBILE_UNVERIFIED_HINT = 'Members whose mobile number is not verified yet — newest sign-ups first. Staff can verify it with the manual mobile-verify action.'
export function mobileTag(mobileVerified: boolean): 'verified' | typeof MOBILE_UNVERIFIED {
  return mobileVerified ? 'verified' : MOBILE_UNVERIFIED
}

/** The template (Team inbox → Templates; migration 264). */
export const FU_MOBILE_VERIFY_KEY = 'fu_mobile_verify'
export const MOBILE_VERIFY_DEFAULT =
  'Assalam o Alaikum {first_name}, we can verify your TutorMint mobile for you. Please reply to this message to confirm this is your number.'
export function mobileVerifyMessage(body: string | null | undefined, firstName: string): string {
  const text = (body ?? '').trim() || MOBILE_VERIFY_DEFAULT
  return text.replace(/\{first_name\}/g, firstName.trim() || 'there')
}

// --------------------------------------------- "same as my mobile" ---

export const WHATSAPP_SAME_LABEL = 'My WhatsApp number is the same as my mobile'

/** Ticked by default: a verified mobile, and no WhatsApp number saved yet or
 *  the saved one is the same number. A different saved number starts unticked
 *  (shown as it is). No verified mobile → no box. */
export function whatsappSameDefault(f: { phoneVerified: boolean; phone: string | null | undefined; whatsapp: string | null | undefined }): boolean {
  const mobile = f.phoneVerified ? normalisePkMobile(f.phone ?? '') : null
  if (!mobile) return false
  const wa = normalisePkMobile(f.whatsapp ?? '')
  return !wa || wa === mobile
}

/** The number to save: ticked → the verified mobile; unticked → what was typed
 *  (null when it is not a valid Pakistani mobile — Next stays disabled). */
export function whatsappToSave(same: boolean, f: { phoneVerified: boolean; phone: string | null | undefined }, typed: string): string | null {
  if (same) return f.phoneVerified ? normalisePkMobile(f.phone ?? '') : null
  return normalisePkMobile(typed)
}
