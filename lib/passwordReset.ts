import 'server-only'

// lib/passwordReset.ts — the server half of lib/passwordResetCore (PR-28 Part
// A): issue, read and clear the reset ticket cookie. Signed with the service
// key, like the View as ticket, so a browser cannot make or stretch one.

import { cookies } from 'next/headers'
import type { NextResponse } from 'next/server'
import { RESET_COOKIE, RESET_TICKET_MS, makeResetTicket, readResetTicket } from '@/lib/passwordResetCore'

const secret = () => process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''

const COOKIE_OPTS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
}

/** Give this browser a reset ticket for `userId` (on the callback's redirect). */
export function setResetTicket(res: NextResponse, userId: string, nowMs = Date.now()): void {
  const s = secret()
  if (!s) return
  res.cookies.set(RESET_COOKIE, makeResetTicket({ userId, expiresAt: nowMs + RESET_TICKET_MS }, s), {
    ...COOKIE_OPTS,
    maxAge: Math.floor(RESET_TICKET_MS / 1000),
  })
}

/** Is there a valid reset ticket for this signed-in user? */
export async function hasResetTicket(userId: string, nowMs = Date.now()): Promise<boolean> {
  const jar = await cookies()
  return !!readResetTicket(jar.get(RESET_COOKIE)?.value, secret(), userId, nowMs)
}

/** The ticket is used once: cleared after the password is saved. */
export function clearResetTicket(res: NextResponse): void {
  res.cookies.set(RESET_COOKIE, '', { ...COOKIE_OPTS, maxAge: 0 })
}
