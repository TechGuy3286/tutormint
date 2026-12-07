// lib/passwordResetCore.ts — PURE apart from node:crypto. PR-28 Part A (owner,
// 7 Dec 2026).
//
// THE BUG. A staff member (Salman, Backend Support) asked for a password reset.
// The email link signed him in and landed on /account/password — which only
// showed the form while `must_change_password` was set. His invite had already
// cleared it, so the page sent him straight on to /admin, where the two-factor
// gate asked for a Google Authenticator code. He never saw a password box. The
// same skip hit every member resetting by email. And for an account WITH an
// authenticator, Supabase refuses a password change from a session that has not
// entered the code (AAL1), so even the form would have failed.
//
// THE FIX. Arriving from an email link that is a password reset or a staff
// invite (/api/auth/callback: type recovery / invite, or the reset form's
// own next=/account/password) gives this browser a short-lived, server-signed
// "reset ticket" (cookie tm_pw_reset, "<user id>.<expires ms>.<hmac>"). While it
// is valid, /account/password always shows the form and the password is saved
// with the service role (no AAL2 needed). Then the person goes on to /admin,
// where the two-factor gate is unchanged: no authenticator → "Set up 2FA";
// one on file → "Enter the code". Admin access itself always needs the code.
//
// Without a ticket, a staff account with an authenticator cannot change its
// password from a session that has not entered the code — so a stolen password
// alone never changes the password either.

import { createHmac, timingSafeEqual } from 'node:crypto'

export const RESET_COOKIE = 'tm_pw_reset'
/** How long the ticket lasts after the link is opened. */
export const RESET_TICKET_MINUTES = 30
export const RESET_TICKET_MS = RESET_TICKET_MINUTES * 60_000

/** The email-link types that open the "choose a password" screen. */
export const RESET_LINK_TYPES = ['recovery', 'invite'] as const

export type ResetTicket = { userId: string; expiresAt: number }

function sign(body: string, secret: string): string {
  return createHmac('sha256', secret).update(`pw-reset:${body}`).digest('base64url')
}

export function makeResetTicket(t: ResetTicket, secret: string): string {
  const body = `${t.userId}.${t.expiresAt}`
  return `${body}.${sign(body, secret)}`
}

/** The ticket when it is genuine, unexpired and for this user; else null. */
export function readResetTicket(raw: string | null | undefined, secret: string | null | undefined, userId: string, nowMs: number): ResetTicket | null {
  if (!raw || !secret) return null
  const parts = raw.split('.')
  if (parts.length !== 3) return null
  const [id, exp, mac] = parts
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^\d{10,16}$/.test(exp)) return null
  const want = Buffer.from(sign(`${id}.${exp}`, secret))
  const got = Buffer.from(mac)
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null
  if (id.toLowerCase() !== userId.toLowerCase()) return null
  if (Number(exp) <= nowMs) return null
  return { userId: id, expiresAt: Number(exp) }
}

/**
 * Does this email link start a password reset? A staff invite and a recovery
 * link (the Owner's "Resend invite", Forgot password by email) do, and so does
 * the reset form's own link, which asks for /account/password.
 */
export function linkStartsReset(type: string | null | undefined, next: string | null | undefined): boolean {
  if (type && (RESET_LINK_TYPES as readonly string[]).includes(type)) return true
  return !!next && /^\/account\/password(?:[?#]|$)/.test(next)
}

/**
 * Does /account/password show the form? A temporary or invite password still
 * to replace, or a reset link opened in this browser. Otherwise the page moves
 * the person on (nothing to change).
 */
export function showPasswordForm(p: { mustChange: boolean; ticket: boolean }): boolean {
  return p.mustChange || p.ticket
}

/**
 * May this session change the password, and how?
 *   'session' — the ordinary way (supabase.auth.updateUser).
 *   'service' — saved with the service role: a reset ticket or a temporary
 *               password is what proves it, so an authenticator on file does
 *               not block it (Supabase would refuse an AAL1 session).
 *   'refuse'  — a staff account with an authenticator, signed in without the
 *               code, and no reset link: enter the code first, or use Forgot
 *               password.
 */
export function passwordChangeMode(p: { ticket: boolean; mustChange: boolean; hasFactor: boolean; aal2: boolean }): 'session' | 'service' | 'refuse' {
  if (p.ticket || p.mustChange) return 'service'
  if (p.hasFactor && !p.aal2) return 'refuse'
  return 'session'
}

export const ENTER_CODE_FIRST =
  'Enter the code from your authenticator app first, or use Forgot password to get a reset link.'

/** Where a staff member goes after choosing a password: the admin panel, whose
 *  two-factor gate then asks for setup or the code. */
export function afterPasswordNext(p: { isStaff: boolean; next: string | null; home: string }): string {
  if (p.isStaff) return '/admin'
  return p.next ?? p.home
}

/** The screen's words for a staff member. */
export function staffPasswordCopy(p: { firstPassword: boolean; hasFactor: boolean; roleLabel: string }): { heading: string; subtext: string } {
  const next = p.hasFactor
    ? 'Next, you will be asked for the 6-digit code from your authenticator app.'
    : 'Next, you will set up two-factor sign-in with an authenticator app (for example Google Authenticator). It takes a minute.'
  return p.firstPassword
    ? { heading: 'Welcome to the TutorMint team', subtext: `Set a password to finish setting up your ${p.roleLabel} account. ${next}` }
    : { heading: 'Choose a new password', subtext: `Set a new password for your ${p.roleLabel} account. ${next}` }
}
