import { NextResponse } from 'next/server'
import { serverError } from '@/lib/errorResponse'
import { refuseErasedMember } from '@/lib/erasedGuard'
import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'
import { refuseOwnerTarget, refuseUnlessOwnerModeration } from '@/lib/ownerGuard'
import { memberActionAllowed, OWNER_ONLY_MEMBER_ACTIONS, type MemberAction } from '@/lib/memberActionsCore'
import { warnMember, suspendMember, unsuspendMember, banMember, unbanMember } from '@/lib/moderation'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAdminAction } from '@/lib/auditLog'
import { logActivity } from '@/lib/activityLog'
import { activatePausedIfListed } from '@/lib/payments/goLive'
import { numberSavedElsewhere, NUMBER_TAKEN_MESSAGE } from '@/lib/phoneAccount'
import { normalisePkMobile, syntheticEmail, isSyntheticEmail } from '@/lib/phone'
import { parseBody, z, text, uuid } from '@/lib/validate'
import { requireFreshAuth } from '@/lib/reauth'
import { doNotUseRefusal } from '@/lib/contactWithdraw'

// Moderation from the member page, without a report in front of you.
//
// WHO (owner, 15 Nov 2026 — lib/memberActionsCore): warn is every role that
// works members, Backend Support included; verify a mobile manually is the
// Project Managers, Managers, Admin, Operations and Backend Support; suspend,
// reinstate, ban, lift a ban and change a mobile are the OWNER's alone — anyone
// else is refused with 403 and the Owner hears of the attempt.
//
// warn/suspend/unsuspend are the same implementation the reports queue uses, so
// the outcome does not depend on which screen the admin happened to be on. ban
// and unban are Part 4: a ban is permanent and owner/admin/Partner only. Lifting
// a ban is the Owner and the Partner (owner, 14 Oct 2026) — not an admin.

const MemberActionBody = z.object({
  userId: uuid,
  action: z.enum(['warn', 'suspend', 'unsuspend', 'ban', 'unban', 'verify-mobile', 'change-mobile'], {
    message: 'Choose a valid action.',
  }),
  reason: text({ min: 3, max: 1000, label: 'Reason' }),
  /** For change-mobile: the new number. */
  newMobile: z.string().optional(),
})

export async function POST(request: Request) {
  const gate = await checkAdminRole(...SCREEN_ACCESS.users, ...SCREEN_ACCESS.memberWarn, ...SCREEN_ACCESS.memberVerifyMobile)
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status })

  const actor = { id: gate.actor.id, adminRole: gate.actor.adminRole, email: gate.actor.email }

  // Suspending somebody closes every door on the platform at once, and
  // reinstating restores a paid plan. Both are worth a password.
  const fresh = await requireFreshAuth(gate.actor.id)
  if (!fresh.ok) return fresh.response

  const parsed = await parseBody(request, MemberActionBody)
  if (!parsed.ok) return parsed.response
  const body = parsed.data

  const userId = body.userId ?? ''
  const action = body.action ?? ''
  const reason = (body.reason ?? '').trim()

  if (!userId) return NextResponse.json({ error: 'Missing member.' }, { status: 400 })
  // PR-23: an erased member's page is read-only.
  const erasedRefusal = await refuseErasedMember(userId)
  if (erasedRefusal) return erasedRefusal
  // Owner protection (owner, 13 Oct 2026): nobody but the Owner changes the
  // Owner account — warn, suspend, ban, or its mobile number.
  const tried =
    action === 'verify-mobile' ? 'verify the mobile number of the Owner account'
      : action === 'change-mobile' ? 'change the mobile number of the Owner account'
        : `${action || 'change'} the Owner account`
  const ownerRefusal = await refuseOwnerTarget(actor, userId, tried)
  if (ownerRefusal) return ownerRefusal
  if (!['warn', 'suspend', 'unsuspend', 'ban', 'unban', 'verify-mobile', 'change-mobile'].includes(action)) {
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
  }
  if (reason.length < 5) {
    return NextResponse.json({ error: 'Write a reason for the record.' }, { status: 400 })
  }

  // Owner-only actions first (owner, 15 Nov 2026): refused before any write,
  // and the Owner is told of the attempt.
  if ((OWNER_ONLY_MEMBER_ACTIONS as readonly string[]).includes(action)) {
    const refused = await refuseUnlessOwnerModeration(actor, `${action.replace('-', ' ')} a member`, userId)
    if (refused) return refused
  }
  if (!memberActionAllowed(actor.adminRole, action as MemberAction)) {
    return NextResponse.json({ error: 'Your admin role cannot perform this action.' }, { status: 403 })
  }

  // PR17 §3.2 — change a member's mobile from the drawer. Owner/admin only, reason
  // required, logged. The change CLEARS verification, so the member re-verifies
  // the new number (in settings/onboarding). Duplicate check applies; a
  // synthetic (mobile-first) login address moves with the number.
  if (action === 'change-mobile') {
    const admin = createAdminClient()
    if (!admin) return NextResponse.json({ error: 'Temporarily unavailable.' }, { status: 503 })
    const newMobile = normalisePkMobile(body.newMobile ?? '')
    if (!newMobile) {
      return NextResponse.json({ error: 'Enter a valid Pakistani mobile number.' }, { status: 400 })
    }
    {
      const listed = await doNotUseRefusal([newMobile])
      if (listed) return NextResponse.json({ error: listed }, { status: 400 })
    }
    if (await numberSavedElsewhere(admin, newMobile, userId)) {
      return NextResponse.json({ error: NUMBER_TAKEN_MESSAGE }, { status: 409 })
    }
    const { data: prof } = await admin
      .from('profiles')
      .select('phone_number, email')
      .eq('id', userId)
      .maybeSingle()
    if (!prof) return NextResponse.json({ error: 'Member not found.' }, { status: 404 })

    // Move the login address for a synthetic (mobile-first) account.
    if (isSyntheticEmail(prof.email as string)) {
      const wanted = syntheticEmail(newMobile)
      if (wanted !== prof.email) {
        await admin.auth.admin.updateUserById(userId, { email: wanted, email_confirm: true })
      }
    }
    const { error: upErr } = await admin
      .from('profiles')
      .update({
        phone_number: newMobile,
        ...(isSyntheticEmail(prof.email as string) ? { email: syntheticEmail(newMobile) } : {}),
        // Clear verification — the member verifies the NEW number.
        phone_verified_at: null,
        phone_verified: false,
        phone_verified_via: null,
      })
      .eq('id', userId)
    if (upErr) return serverError(upErr, 'admin/members')

    // Invalidate any outstanding code for the old and new numbers.
    await admin.from('phone_otps').update({ consumed_at: new Date().toISOString() }).eq('user_id', userId).is('consumed_at', null)

    await logAdminAction({
      actorId: actor.id,
      actorRole: actor.adminRole,
      actorEmail: actor.email,
      action: 'member.change_mobile',
      targetType: 'profile',
      targetId: userId,
      detail: { reason },
    })
    await logActivity({ userId, event: 'profile_updated', targetType: 'profile', targetId: userId, meta: { changed: 'mobile_by_admin' } })
    return NextResponse.json({ success: true, action })
  }


  // PR16 §3.5 — verify a member's mobile MANUALLY when the SMS could not reach
  // them (or their code is locked). Owner/admin only, reason required, logged.
  // Sets phone_verified_via='admin' so it is distinguishable from 'otp'/'bridge'
  // in admin and the CSV, and starts any paused paid plan.
  if (action === 'verify-mobile') {
    const admin = createAdminClient()
    if (!admin) return NextResponse.json({ error: 'Temporarily unavailable.' }, { status: 503 })

    const { data: prof } = await admin
      .from('profiles')
      .select('phone_number, phone_verified_at')
      .eq('id', userId)
      .maybeSingle()
    if (!prof) return NextResponse.json({ error: 'Member not found.' }, { status: 404 })
    if (!prof.phone_number) {
      return NextResponse.json({ error: 'This account has no mobile number on file to verify.' }, { status: 400 })
    }
    if (prof.phone_verified_at) {
      return NextResponse.json({ success: true, action, alreadyInState: true })
    }

    const { error: upErr } = await admin
      .from('profiles')
      .update({
        phone_verified_at: new Date().toISOString(),
        phone_verified: true,
        phone_verified_via: 'admin',
        phone_gate_required: false,
      })
      .eq('id', userId)
    if (upErr) return serverError(upErr, 'admin/members')

    // Any locked/outstanding code for this number is now moot — consume it.
    await admin
      .from('phone_otps')
      .update({ consumed_at: new Date().toISOString() })
      .eq('phone', prof.phone_number as string)
      .is('consumed_at', null)

    await activatePausedIfListed(userId)
    await logAdminAction({
      actorId: actor.id,
      actorRole: actor.adminRole,
      actorEmail: actor.email,
      action: 'member.verify_mobile',
      targetType: 'profile',
      targetId: userId,
      detail: { reason },
    })
    await logActivity({ userId, event: 'otp_verified', targetType: 'profile', targetId: userId, meta: { via: 'admin' } })

    return NextResponse.json({ success: true, action })
  }

  const result =
    action === 'warn'
      ? await warnMember({ userId, reason, actor })
      : action === 'suspend'
        ? await suspendMember({ userId, reason, actor })
        : action === 'unsuspend'
          ? await unsuspendMember({ userId, reason, actor })
          : action === 'ban'
            ? await banMember({ userId, reason, actor })
            : await unbanMember({ userId, reason, actor })

  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })

  return NextResponse.json({ success: true, action, alreadyInState: !!result.alreadyInState })
}
