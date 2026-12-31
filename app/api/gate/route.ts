import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getEntitlements } from '@/lib/entitlements'
import { parentHireAllowance } from '@/lib/parentHire'
import { buildGate, type GateReason } from '@/lib/gate'
import { planRank } from '@/lib/upsell'
import { parseBody, z } from '@/lib/validate'
import { tutorApplyOffer } from '@/lib/upgradePath'

// POST /api/gate  ->  { gate }
//
// For gated surfaces that are not an API call: the locked contact row, and the
// disabled Hire and Send Message buttons. Those have nothing to POST to, so
// without this they would each need the price rendered into the page in order
// to show a sheet -- and that price would then sit in the HTML of a PUBLIC
// tutor profile, readable before anybody clicked anything.
//
// CLAUDE.md's rule is that a price appears only after the member reaches for
// something. Fetching the gate on the click is what makes that literally true:
// the page ships with no price in it, and the request that creates one is the
// member's own tap.
//
// REQUIRES A SESSION. A signed-out visitor gets the sign-in modal instead --
// showing prices to someone who has not signed up is the exact thing the
// conversion rules forbid.
//
// Suspension is resolved here too, and first, so a suspended member pressing a
// locked row is told they are suspended rather than sold a plan.

export const dynamic = 'force-dynamic'

// EVERY REASON AN <UpgradeTrigger> CAN CARRY MUST BE LISTED HERE. The trigger
// swallows a failed gate on purpose -- a locked row already says it is locked,
// and an error banner over it is noise -- so a reason missing from this list
// does not fail loudly: the button simply does nothing, forever, and looks
// fine. That is exactly what happened to `tutor_viewer_identity`, which
// shipped on the profile-view teaser and on /tutor/dashboard/views with no
// entry here, so "See who" was a no-op from the day it was added.
//
// The check is one line: `grep -ro 'reason="[a-z_]*"' components app | sort -u`
// against this array.
const ALLOWED: GateReason[] = [
  'tutor_contact',
  'tutor_message',
  'tutor_viewer_identity',
  'cv_download',
  'parent_contact',
  'parent_hire',
  'parent_verify',
]

const Body = z.object({
  reason: z.enum(ALLOWED as [GateReason, ...GateReason[]]),
})

export async function POST(request: Request) {
  const parsed = await parseBody(request, Body)
  if (!parsed.ok) return parsed.response

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  // Not an error the member should see as a failure -- the caller shows the
  // sign-in modal on a 401, which is the right next step for a guest.
  if (!user) return NextResponse.json({ error: 'Sign in to continue.' }, { status: 401 })

  const ent = await getEntitlements(user.id)

  // Suspension outranks whatever the surface asked for.
  if (ent.suspended) {
    return NextResponse.json({ gate: await buildGate('suspended', ent) })
  }

  // A member who already has the power should never have reached a locked
  // surface; if they do, say nothing rather than sell them what they own.
  const reason = parsed.data.reason
  if (
    (reason === 'parent_contact' && ent.canViewContact) ||
    (reason === 'tutor_contact' && ent.canViewContact) ||
    // PR-17 Part D: a free parent hires up to 5 tutors (lifetime); the sheet
    // appears only once those are used.
    (reason === 'parent_hire' && (ent.canHire || (ent.audience === 'parent' && (await parentHireAllowance(user.id, false)).allowed))) ||
    (reason === 'tutor_message' && ent.canInitiateMessage) ||
    // CV download is free to every tutor tier (Basic included), so any tutor who
    // has paid the one-time fee (i.e. holds a plan) already owns it; the gate is
    // only for an unverified, no-plan tutor.
    (reason === 'cv_download' && ent.audience === 'tutor' && !!ent.plan)
  ) {
    return NextResponse.json({ gate: null })
  }

  // PR-46: the application-limit sheet offers the NEXT plan from where the
  // tutor is (Basic → Premium, Premium → Featured, Featured none).
  const gate = reason === 'tutor_apply_quota' ? await buildGate(reason, ent, tutorApplyOffer(ent.plan)) : await buildGate(reason, ent)

  // Belt-and-braces on the "never offer a held or lower plan" rule (lib/upsell):
  // a gate keyed to a fixed unlocking plan must not pitch a plan at or below
  // what the member already holds. In practice the UI keeps a paying member off
  // these surfaces, but the offer itself is guarded here too rather than trusted
  // to the caller.
  if (gate?.plan?.code && ent.audience) {
    const held = planRank(ent.audience, ent.plan)
    const offered = planRank(ent.audience, gate.plan.code)
    if (offered > 0 && offered <= held) {
      return NextResponse.json({ gate: null })
    }
  }

  return NextResponse.json({ gate })
}
