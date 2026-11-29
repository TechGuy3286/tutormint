import { NextResponse } from 'next/server'
import { serverError } from '@/lib/errorResponse'
import { refuseErasedMember } from '@/lib/erasedGuard'

import { checkAdminRole } from '@/lib/adminAuth'
import { refuseOwnerTarget, refuseUnlessOwnerModeration } from '@/lib/ownerGuard'
import { ALL_STAFF_ROLES, canClearMobileVerification } from '@/lib/adminAccessCore'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAdminAction } from '@/lib/auditLog'
import { recomputeCompletion } from '@/lib/completion'
import { parseBody, z } from '@/lib/validate'

// Clear a mobile number's verification from ONE chosen account (owner PR8 §1.5).
// This is how the owner resolves a number verified on more than one account
// (§1.4): pick the losing account and clear it here, then the held unique index
// (migration 90) can be applied. Owner ONLY (owner, 16 Nov 2026 — the Project
// Manager no longer may: under the one-SMS-code-for-life rule clearing can lock
// a member out), refused on the server for every other staff role with the
// Owner's blocked-attempt alert, and audit-logged.
//
// It clears only the verification fields — the number itself, and everything
// else, is left as-is, so the account can re-verify a (different) number later.

export const runtime = 'nodejs'

const Body = z.object({ tutorId: z.string().min(1) })

export async function POST(request: Request) {
  // Every staff role passes the gate so a non-Owner is refused WITH the alert.
  const gate = await checkAdminRole(...ALL_STAFF_ROLES)
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status })

  const parsed = await parseBody(request, Body)
  // PR-23: an erased member's page is read-only.
  const erasedRefusal = await refuseErasedMember(parsed.ok ? parsed.data.tutorId : null)
  if (erasedRefusal) return erasedRefusal
  if (!parsed.ok) return parsed.response

  if (!canClearMobileVerification(gate.actor.adminRole)) {
    const refused = await refuseUnlessOwnerModeration(gate.actor, "clear a member's mobile verification", parsed.data.tutorId)
    if (refused) return refused
  }

  const ownerRefusal = await refuseOwnerTarget(gate.actor, parsed.data.tutorId, "clear the Owner account's mobile number")
  if (ownerRefusal) return ownerRefusal

  const admin = createAdminClient()
  if (!admin) return NextResponse.json({ error: 'Temporarily unavailable.' }, { status: 503 })

  const { data: profile } = await admin
    .from('profiles')
    .select('id, phone_number, phone_verified_at')
    .eq('id', parsed.data.tutorId)
    .maybeSingle()

  if (!profile) return NextResponse.json({ error: 'Account not found.' }, { status: 404 })
  if (!profile.phone_verified_at) {
    return NextResponse.json({ error: "This account's number is not verified." }, { status: 400 })
  }

  // Return the updated row so the client can confirm success ONLY when the
  // number really is no longer verified (owner PR11 §2.3) — not on a bare
  // `success: true` that could mask a write that did not take.
  const { data: updated, error } = await admin
    .from('profiles')
    .update({ phone_verified_at: null, phone_verified: false, phone_verified_via: null })
    .eq('id', parsed.data.tutorId)
    .select('id, phone_verified_at')
    .maybeSingle()
  if (error) return serverError(error, 'admin/tutors/clear-mobile')
  if (!updated || updated.phone_verified_at !== null) {
    return NextResponse.json(
      { error: 'The clear did not take effect. Please try again.' },
      { status: 500 },
    )
  }

  await recomputeCompletion(parsed.data.tutorId)

  await logAdminAction({
    actorId: gate.actor.id,
    actorRole: gate.actor.adminRole,
    actorEmail: gate.actor.email,
    action: 'mobile.clear_verification',
    targetType: 'tutor',
    targetId: parsed.data.tutorId,
    // The number itself is not written to the audit detail — the account already
    // holds it, and the timeline does not need to carry a mobile number.
    detail: { cleared: 'phone_verification' },
  })

  return NextResponse.json({
    success: true,
    cleared: { id: updated.id as string, phoneVerifiedAt: updated.phone_verified_at as string | null },
  })
}
