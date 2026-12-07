import { NextResponse } from 'next/server'
import { restoreSelfPauseOnSignIn } from '@/lib/selfPause'
import type { NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliverEmail } from '@/lib/notify'
import { logActivity } from '@/lib/activityLog'
import { homeForRole, type Role } from '@/lib/authRoutes'
import { needsOnboarding } from '@/lib/onboardingGate'
import { recentOpenTuitionsForWelcome } from '@/lib/welcomeTuitions'
import { isSyntheticEmail } from '@/lib/phone'
import { linkStartsReset } from '@/lib/passwordResetCore'
import { setResetTicket } from '@/lib/passwordReset'

// Supabase email-confirmation callback.
//
// This path previously held the YouTube OAuth handler, which has moved to
// /api/auth/youtube/callback. CLAUDE.md assigns /api/auth/callback to the
// Supabase code exchange, and the YouTube flow is a one-off developer tool for
// minting a refresh token.
// ACTION REQUIRED: update YOUTUBE_REDIRECT_URI and the Authorised redirect URI
// in the Google Cloud console to the new path before using that flow again.

// The email OTP types verifyOtp accepts on a link. Kept as a small set rather
// than importing the SDK union, so an unexpected `type` on the URL falls through
// to the safe error rather than being trusted.
const OTP_TYPES = ['invite', 'recovery', 'signup', 'magiclink', 'email', 'email_change'] as const
type LinkOtpType = (typeof OTP_TYPES)[number]

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl
  const code = searchParams.get('code')
  // A token_hash + type is how an ADMIN-ISSUED link (a staff invite, a recovery
  // resend) is verified. Those links are generated server-side, so the
  // recipient's browser holds no PKCE code_verifier and exchangeCodeForSession
  // cannot work — verifyOtp does, because it verifies the hashed token directly.
  // A browser-initiated flow (email signup, self-service password reset) carries
  // a `code` and takes the exchange path below.
  const tokenHash = searchParams.get('token_hash')
  const rawType = searchParams.get('type')
  const otpType = OTP_TYPES.includes(rawType as LinkOtpType) ? (rawType as LinkOtpType) : null
  // An EXPLICIT, same-origin next only (password-reset and the staff invite send
  // one). A signup confirmation link carries none, so this is null there and the
  // role decides.
  const explicitNext = searchParams.get('next')
  const safeExplicit =
    explicitNext && explicitNext.startsWith('/') && !explicitNext.startsWith('//')
      ? explicitNext
      : null

  if (!tokenHash && !code) {
    return NextResponse.redirect(`${origin}/login?error=missing_code`)
  }

  const supabase = await createClient()
  const { error } =
    tokenHash && otpType
      ? await supabase.auth.verifyOtp({ type: otpType, token_hash: tokenHash })
      : code
        ? await supabase.auth.exchangeCodeForSession(code)
        : { error: { message: 'invalid_link' } as { message: string } }

  if (error) {
    return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(error.message)}`)
  }

  // The welcome email is sent here rather than at sign-up, and once only.
  //
  // At sign-up we do not yet know the address is real -- that is exactly what
  // the confirmation link proves -- and mailing unconfirmed addresses is how a
  // sending domain's reputation gets spent. Sending it from a route the user
  // reaches by clicking a link in their own inbox also means it cannot be
  // triggered by anyone else on their behalf.
  //
  // welcomed_at makes it once-only: this callback also runs on a magic-link or
  // password-recovery exchange, and a second welcome to someone who has been a
  // member for a month reads as a bug, because it is one. The return value is
  // true only on the FIRST confirmation, which is exactly the email verification
  // we want to confirm on screen (see ?verified=email below).
  // A member who added an email in Settings (PR29 §4) confirms it by clicking
  // the link that lands here (type email_change / email). Sync profiles.email to
  // the now-confirmed auth email BEFORE the welcome runs — so a mobile-signup
  // account that just added its first real email both stops being unmailable and
  // gets its welcome (welcomed_at is still null for it).
  await syncConfirmedEmail()

  const firstConfirmation = await sendWelcomeOnce()

  // The email path chose a role at /register; it must drive the landing page,
  // not silently fall to '/'. When the link carried no explicit next, route by
  // the role written at signup (ensureProfile). A role-less profile would be a
  // bug — fall back to the neutral homepage rather than silently picking parent.
  let dest = safeExplicit
  if (!dest) {
    const role = await currentRole()
    try {
      dest = homeForRole(role)
    } catch {
      dest = '/'
    }
    // Email-path tutor signups land in onboarding too (owner, 14 Sep 2026) —
    // the same predicate the dashboard gate uses, so a materially-empty tutor
    // is not dropped on the old checklist. One hop instead of dashboard→gate.
    if (role === 'tutor') {
      const { data: { user } } = await supabase.auth.getUser()
      if (user && (await needsOnboarding(user.id))) dest = '/tutor/onboarding'
    }
  }

  // No silent transitions (owner, 9 Sep): the confirmation link is the moment
  // the email is verified, and clicking it used to drop the member on a
  // dashboard with nothing said. On the genuine first confirmation of a signup
  // (no explicit next — a password reset carries one), hand the dashboard a
  // one-time flag so it toasts "Your email is confirmed". Not added on a magic
  // link or a repeat click (firstConfirmation is false then).
  const verifiedParam = !safeExplicit && firstConfirmation
  const url = new URL(`${origin}${dest}`)
  if (verifiedParam) url.searchParams.set('verified', 'email')
  // A link sign-in (magic link, password-recovery email) brings a self-paused
  // member back too (owner, 8 Oct 2026) — never a staff-suspended one.
  const { data: { user: linkUser } } = await supabase.auth.getUser()
  if (linkUser && (await restoreSelfPauseOnSignIn(linkUser.id))) url.searchParams.set('welcome', 'back')

  const res = NextResponse.redirect(url.toString())
  // PR-28 Part A: a password-reset or staff-invite link always lets this browser
  // choose a password next (/account/password), whatever must_change_password
  // says and whether or not an authenticator is on file — the two-factor gate
  // comes AFTER, on /admin.
  if (linkUser && linkStartsReset(otpType ?? rawType, safeExplicit)) setResetTicket(res, linkUser.id)
  return res
}

/** Sync profiles.email to the confirmed auth email when they differ and the auth
 *  email is a real (non-synthetic) address — the moment an added email becomes
 *  usable for sending (PR29 §4). A no-op for an email-signup account (already in
 *  sync) and for a synthetic mobile account that has not added one. */
async function syncConfirmedEmail(): Promise<void> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user?.email || isSyntheticEmail(user.email)) return

    const admin = createAdminClient()
    if (!admin) return
    const { data: profile } = await admin
      .from('profiles')
      .select('email')
      .eq('id', user.id)
      .maybeSingle()
    if (profile && (profile.email as string | null) !== user.email) {
      // email_verified mirrors the confirmed auth email (the column the old
      // pre-confirmed flow set); now it is only set when the link is clicked.
      // The new address was confirmed by this link, so it is no longer pending.
      await admin.from('profiles').update({ email: user.email, email_verified: true, email_pending_confirm: false }).eq('id', user.id)
    }
  } catch (e) {
    console.error('[auth/callback] email sync failed', e instanceof Error ? e.message : String(e))
  }
}

/** The signed-in member's role, read through the service role, or null. */
async function currentRole(): Promise<Role | null> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return null
    const admin = createAdminClient()
    if (!admin) return null
    const { data } = await admin.from('profiles').select('role').eq('id', user.id).maybeSingle()
    return (data?.role as Role) ?? null
  } catch {
    return null
  }
}

/** True only on the FIRST confirmation (welcome just sent); false on a repeat
 *  callback (magic link, password recovery, an already-welcomed member). */
async function sendWelcomeOnce(): Promise<boolean> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return false

    const admin = createAdminClient()
    if (!admin) return false

    const { data: profile } = await admin
      .from('profiles')
      .select('full_name, role, welcomed_at')
      .eq('id', user.id)
      .maybeSingle()

    if (!profile || profile.welcomed_at) return false

    // Stamped before sending, not after. A retry storm here would mail the
    // same person repeatedly; one lost welcome is a far smaller problem than
    // ten delivered ones. welcomed_at is what makes it once per account (§1.1).
    await admin.from('profiles').update({ welcomed_at: new Date().toISOString() }).eq('id', user.id)

    const role = (profile.role as 'tutor' | 'parent' | 'admin' | null) ?? null

    // A tutor's welcome carries 3–5 recently posted open tuitions from a live
    // query (§1.2). Never for a parent (§1.4). recentOpenTuitionsForWelcome
    // returns [] when nothing is open, and the template then omits the section
    // (§1.3). Kept off the critical path — a query wobble must not stop a member
    // reaching their account.
    let tuitions: { title: string; city: string; budget: string; href: string }[] = []
    if (role === 'tutor') {
      try {
        tuitions = await recentOpenTuitionsForWelcome(4)
      } catch (e) {
        console.error('[auth/callback] welcome tuition query failed', e instanceof Error ? e.message : String(e))
      }
    }

    await deliverEmail(
      { userId: user.id },
      {
        id: 'welcome',
        name: (profile.full_name as string) ?? 'there',
        role,
        tuitions,
      },
    )

    await logActivity({ userId: user.id, event: 'email_confirmed' })
    return true
  } catch (e) {
    // Never let a welcome email stop somebody from getting into their account.
    console.error('[auth/callback] welcome email failed', e instanceof Error ? e.message : String(e))
    return false
  }
}
