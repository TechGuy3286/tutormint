import { NextResponse } from 'next/server'
import { serverError } from '@/lib/errorResponse'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logActivity } from '@/lib/activityLog'
import { parseBody, z } from '@/lib/validate'
import { rateLimit, callerIp, tooManyRequests } from '@/lib/rateLimit'
import { clearResetTicket, hasResetTicket } from '@/lib/passwordReset'
import { ENTER_CODE_FIRST, passwordChangeMode } from '@/lib/passwordResetCore'
import { hasVerifiedFactor, mfaState } from '@/lib/adminMfa'

// Replace a temporary password.
//
// Used by two kinds of account, which is why it lives here rather than inside
// either flow: staff invited from /admin/team when the project has no SMTP,
// and tutors created by the bulk import. Both arrive with a credential that
// somebody else generated and, in the import's case, sent over WhatsApp.
//
// must_change_password is cleared with the service role. If a member could
// clear it themselves the flag would be advisory, and the whole point is that
// the shared credential stops working after one use.

const PasswordBody = z.object({
  password: z
    .string()
    .min(8, 'Choose a password of at least 8 characters.')
    .max(200, 'That password is too long.'),
})

export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Please sign in first, then try again.' }, { status: 401 })

  const limit = await rateLimit('password_change', user.id)
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds, 'attempts')

  const parsed = await parseBody(request, PasswordBody)
  if (!parsed.ok) return parsed.response
  const body = parsed.data

  const password = body.password ?? ''

  // Deliberately a length rule and nothing else. Composition rules push people
  // towards Password1! and away from a long phrase; Supabase's own leaked
  // password protection is the check that actually helps, and it is turned on
  // in T8.
  if (password.length < 10) {
    return NextResponse.json(
      { error: 'Choose a password of at least 10 characters.' },
      { status: 400 },
    )
  }

  const admin = createAdminClient()
  if (!admin) {
    return NextResponse.json({ error: 'This is not working right now. Please try again in a few minutes, or message us on WhatsApp 0321 5872222.' }, { status: 503 })
  }

  // PR-28 Part A: how this session may change the password. A reset/invite
  // link opened in this browser (the reset ticket) or a temporary password is
  // saved with the service role — Supabase refuses an AAL1 session once an
  // authenticator is on file, which is what stopped a staff reset. A staff
  // account with an authenticator, signed in without its code and with no reset
  // link, is refused.
  const { data: prof } = await admin.from('profiles').select('role, admin_role, must_change_password').eq('id', user.id).maybeSingle()
  const isStaff = prof?.role === 'admin' && !!prof?.admin_role
  const ticket = await hasResetTicket(user.id)
  const mode = passwordChangeMode({
    ticket,
    mustChange: !!prof?.must_change_password,
    hasFactor: isStaff ? await hasVerifiedFactor(user.id) : false,
    aal2: isStaff ? (await mfaState(supabase)) === 'verified' : false,
  })
  if (mode === 'refuse') return NextResponse.json({ error: ENTER_CODE_FIRST }, { status: 403 })

  if (mode === 'service') {
    const { error } = await admin.auth.admin.updateUserById(user.id, { password })
    if (error) return serverError(error, 'account/password')
  } else {
    const { error } = await supabase.auth.updateUser({ password })
    if (error) {
      // "New password should be different from the old password" is the common
      // one and is worth passing through: it is actionable and reveals nothing.
      return serverError(error, 'account/password')
    }
  }

  await admin.from('profiles').update({ must_change_password: false }).eq('id', user.id)

  await logActivity({ userId: user.id, event: 'password_changed', meta: ticket ? { via: 'reset_link' } : undefined })

  const res = NextResponse.json({ success: true })
  if (ticket) clearResetTicket(res)
  return res
}
