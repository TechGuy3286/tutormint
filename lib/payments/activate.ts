// lib/payments/activate.ts
//
// The one place a plan starts.
//
// Reached from exactly two callers: a signature-verified webhook, and an
// audited admin approval on /admin/payments. Both end here so that a
// gateway purchase and a manually-approved bank transfer produce identical
// state -- the same subscription row, the same badge, the same notification,
// the same activity event. A member who paid by bank transfer must not end up
// with a subtly different account from one who paid by card.
//
// Idempotent by construction. An already-approved payment returns
// { alreadyActive: true } and changes nothing, so a replayed webhook -- which
// gateways do send, sometimes days later -- cannot mint a second month.
//
// Written through the service-role client: activation is a platform decision,
// not a member action, and `subscriptions` is deliberately not member-writable.

import { createAdminClient } from '@/lib/supabase/admin'
import { returnFromNotInterested } from '@/lib/followUpDismissals'
import { markOnboardedIfComplete } from '@/lib/onboardingDone'
import { afterFeeReturnPath } from '@/lib/returnTo'
import { isTutorListable } from '@/lib/payments/listable'
import { logActivity } from '@/lib/activityLog'
import { logAdminAction } from '@/lib/auditLog'
import { notify } from '@/lib/notifications'
import { deliverEmail } from '@/lib/notify'
import { sendPaymentAlert } from '@/lib/payments/paymentAlerts'
import type { AdminRole } from '@/lib/adminAuth'
import { formatDate } from '@/lib/datetime'
import { formatName } from '@/lib/formatName'
import { closeOtherCheckouts } from '@/lib/payments/closeOtherCheckouts'
import { planChange, planWindow } from '@/lib/planPurchaseCore'
import { runningPlanFor } from '@/lib/planPurchase'
import { NON_REFUNDABLE_RECEIPT_LINE } from '@/lib/nonRefundableCore'

export type ActivationResult =
  | { ok: true; alreadyActive: true; subscriptionId: string | null }
  // The one-time Rs 199 verification fee: no subscription, no expiry.
  | { ok: true; alreadyActive: false; feeRecorded: true }
  | { ok: true; alreadyActive: false; feeRecorded?: false; subscriptionId: string; planCode: string; expiresAt: string }
  | { ok: false; status: number; error: string }

// 'gateway' = a verified webhook; 'manual_submit' = the member submitting a
// transfer, which auto-activates now that there is no human approval (PR30);
// 'manual_approval' = the legacy admin Approve path, kept for old records / the
// webhook's reject path referencing this module.
export type ActivationSource = 'gateway' | 'manual_submit' | 'manual_approval'

/**
 * Turn the denormalised Featured flags on for a plan that has just started.
 *
 * `tutor_profiles.is_featured` and `jobs.is_featured` exist so the browse and
 * ranking queries do not have to join subscriptions on every row. They are a
 * cache of the plan, and the expiry sweep clears them.
 *
 * The jobs half matters because of an asymmetry that would otherwise be unfair:
 * a job's tag is stamped at post time, and expiry strips it. Without this, a
 * parent whose plan lapsed and who then renewed would have permanently lost the
 * promotion on jobs they had paid to feature. Only OPEN jobs are re-tagged --
 * a filled or closed job is not competing for anything.
 *
 * Shared with the admin grant path so a granted plan and a bought plan leave
 * the account in the same state.
 */
export async function applyPlanFlags(userId: string, planCode: string): Promise<void> {
  const admin = createAdminClient()
  if (!admin) return

  if (planCode === 'featured') {
    await admin.from('tutor_profiles').update({ is_featured: true }).eq('id', userId)
  }

  if (planCode === 'parent_featured') {
    await admin
      .from('jobs')
      .update({ is_featured: true })
      .eq('parent_id', userId)
      .eq('status', 'open')
  }
}

/**
 * Approve a payment and put the plan live.
 *
 * Upgrade path (CLAUDE.md: no proration, and the packages page says so):
 * whatever is active is cancelled and the new plan runs a fresh
 * plans.duration_days from now. Simple to explain, simple to audit, and it
 * cannot leave two active subscriptions fighting over which one
 * getEntitlements picks.
 */
export async function activatePayment(params: {
  paymentId: string
  source: ActivationSource
  /** Present when a finance admin approved a manual transfer. */
  actor?: { id: string; adminRole: AdminRole; email: string | null }
}): Promise<ActivationResult> {
  const admin = createAdminClient()
  if (!admin) {
    return { ok: false, status: 503, error: 'Server is not configured to activate payments.' }
  }

  const { data: payment } = await admin
    .from('payments')
    .select('id, user_id, plan_code, amount_pkr, status, provider, provider_ref, return_to')
    .eq('id', params.paymentId)
    .maybeSingle()

  if (!payment) return { ok: false, status: 404, error: 'Payment not found.' }

  if (payment.status === 'approved') {
    const { data: existing } = await admin
      .from('subscriptions')
      .select('id')
      .eq('payment_id', payment.id)
      .maybeSingle()
    return { ok: true, alreadyActive: true, subscriptionId: (existing?.id as string) ?? null }
  }

  if (payment.status === 'rejected') {
    return { ok: false, status: 409, error: 'That payment was rejected and cannot be activated.' }
  }

  const planCode = payment.plan_code as string | null
  if (!planCode) return { ok: false, status: 400, error: 'That payment has no plan attached.' }

  const { data: plan } = await admin
    .from('plans')
    .select('code, name, audience, duration_days, search_rank')
    .eq('code', planCode)
    .maybeSingle()
  if (!plan) return { ok: false, status: 400, error: 'Unknown plan code.' }

  const userId = payment.user_id as string
  const { data: profile } = await admin
    .from('profiles')
    .select('id, role, phone_verified_via')
    .eq('id', userId)
    .maybeSingle()
  if (!profile) return { ok: false, status: 404, error: 'Account not found.' }

  // The BRIDGE lock (owner, Part 5): an account whose number was proved only by
  // the BRIDGE_OTP stopgap cannot ACTIVATE a paid plan. The payment is still
  // accepted and recorded — refusing it would lose the money — but the
  // subscription is paused (clock stopped) until they re-verify with a real
  // code, so no month is spent while getEntitlements withholds every power.
  const bridgeLocked = (profile.phone_verified_via as string | null) === 'bridge'

  // A tutor plan on a parent account grants nonsense: getEntitlements filters
  // subscriptions by audience, so the member would pay and get nothing. Refuse
  // loudly instead, and leave the payment pending for a human to sort out.
  const audience = profile.role === 'tutor' ? 'tutor' : 'parent'
  if (plan.audience !== audience) {
    return {
      ok: false,
      status: 400,
      error: `"${plan.name}" is a ${plan.audience} plan; this account is a ${audience}.`,
    }
  }

  // THE ONE-TIME VERIFICATION FEE (owner, 15 Sep 2026). plan_code 'verified' is
  // no longer a subscription tier — it is the Rs 199 fee that lists a tutor on
  // the free Basic tier. It creates NO subscription (so it can never count as a
  // renewal or a re-subscription), stamps the fee flag, and is logged as a
  // DISTINCT event from a plan purchase — revenue counts it, the re-subscription
  // metric does not. It never cancels an existing plan (a tutor already on
  // Premium who somehow pays the fee keeps Premium).
  if (planCode === 'verified') {
    await admin
      .from('tutor_profiles')
      .update({ verified_fee_paid_at: new Date().toISOString() })
      .eq('id', userId)

    const { error: feePayError } = await admin
      .from('payments')
      .update({
        status: 'approved',
        reviewed_by: params.actor?.id ?? null,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', payment.id)
    if (feePayError) return { ok: false, status: 400, error: feePayError.message }

    // Paid: any other open checkout for the fee is closed "Paid by another method".
    await closeOtherCheckouts(admin, { userId, paymentId: payment.id as string, planCode, actorId: params.actor?.id ?? null })
    await returnFromNotInterested(userId, 'payment_approved')

    // Defensive: if the tutor had bought Premium/Featured BEFORE paying the fee,
    // that plan is paused waiting to be listable. The fee is what lists them, so
    // start any paused plan now. Dynamic import breaks the activate↔goLive cycle.
    const { activatePausedIfListed } = await import('@/lib/payments/goLive')
    await activatePausedIfListed(userId)

    // A tutor who finished every onboarding step and then paid: "Onboarding
    // done" is stamped here too (owner, 15 Oct 2026; never with a step missing).
    await markOnboardedIfComplete(userId, 'fee_paid')

    // PR-42: a tutor who signed up on or after 1 Jan 2027 gets the document
    // period now — the due date stored once (paid time + the Owner's days) —
    // and the Verified badge at once (the stored flag, refreshed here).
    const { startDocPeriod } = await import('@/lib/docPeriod')
    await startDocPeriod(userId)
    const { refreshOnboardingStateSoon } = await import('@/lib/onboardingState')
    await refreshOnboardingStateSoon(userId)

    // PR-28 Part C: the staff conversion credit for this paid tutor (referral
    // link → last real follow-up within 14 days → organic), stored on the
    // payment once. Never blocks the activation; the 5-minute cron catches up.
    const { creditPayment } = await import('@/lib/conversionCredit')
    await creditPayment(payment.id as string)

    await notify({
      userId,
      kind: 'verification_fee_paid',
      title: 'You are verified',
      body:
        'Your Verification Fee is paid and your profile is now shown to parents. Complete your ' +
        'profile to appear higher in search. This fee is non-refundable.',
      // Started from a tuition (a bank transfer approved hours later): the
      // notification takes the tutor back to it, Apply ready (owner, 15 Oct 2026).
      href: afterFeeReturnPath(payment.return_to as string | null, 'paid') ?? '/tutor/dashboard',
    })

    const { data: feeBuyer } = await admin
      .from('profiles')
      .select('full_name')
      .eq('id', userId)
      .maybeSingle()
    const feeMailed = await deliverEmail(
      { userId },
      {
        id: 'verification_fee_paid',
        name: formatName(feeBuyer?.full_name as string | null) || 'there',
        amountPkr: (payment.amount_pkr as number) ?? 0,
      },
    )

    // STAFF alert (PR106-H1 §2) — once per payment (this branch runs only on a
    // fresh activation; a replayed callback returned alreadyActive above).
    await sendPaymentAlert({
      memberName: formatName(feeBuyer?.full_name as string | null) || 'A member',
      role: 'Tutor',
      what: 'Verification Fee',
      amountPkr: (payment.amount_pkr as number) ?? 0,
      via: payment.provider === 'paypro' ? 'PayPro' : 'bank transfer',
    })

    await logActivity({
      userId,
      event: 'verification_fee_paid',
      targetType: 'payment',
      targetId: payment.id as string,
      meta: { amountPkr: payment.amount_pkr, provider: payment.provider, source: params.source },
    })

    if (params.actor) {
      await logAdminAction({
        actorId: params.actor.id,
        actorRole: params.actor.adminRole,
        actorEmail: params.actor.email,
        action: 'payment.approve',
        targetType: 'payment',
        targetId: payment.id as string,
        detail: {
          userId,
          planCode,
          fee: true,
          amountPkr: payment.amount_pkr,
          provider: payment.provider,
          reference: payment.provider_ref,
        },
      })
    }

    return { ok: true, alreadyActive: false, feeRecorded: true }
  }

  // PR-13 (21 Nov 2026): what this purchase is against the plan running now
  // (lib/planPurchaseCore). The same plan EXTENDS it by 30 days from its end
  // date; a higher plan replaces it with a fresh 30 days; a LOWER plan is never
  // applied over a higher one — the routes refuse it, and if an old receipt
  // gets here anyway the payment stays pending for the Owner to decide.
  const running = await runningPlanFor(userId, audience)
  const change = planChange(running, { code: planCode, rank: (plan.search_rank as number) ?? 0 })
  if (change === 'downgrade') {
    return {
      ok: false,
      status: 409,
      error: `This member already has a higher plan running until ${running?.expiresAt ? formatDate(running.expiresAt) : 'its end date'}. Approving would replace it with a lower one, so it was not approved.`,
    }
  }

  // One active subscription at a time. A paused one is cancelled too -- a fresh
  // purchase supersedes an earlier paused buy.
  await admin
    .from('subscriptions')
    .update({ status: 'cancelled' })
    .eq('user_id', userId)
    .in('status', ['active', 'paused'])

  // THE MONTH STARTS AT GO-LIVE. A tutor who buys while not yet LISTABLE
  // (verification not yet passed, or mobile not verified) gets an
  // activated-but-PAUSED subscription: paid for, but the 30 days do not begin
  // until they qualify. lib/payments/goLive.ts flips it to active on that day. A
  // tutor who is already listable activates immediately. Since 10 Sep listing
  // requires an active plan, we ask the PRECONDITION (listing minus the plan) —
  // asking tutor_directory would deadlock, as the plan being created is exactly
  // what it waits on.
  // An EXTENSION never pauses: the plan is already running, and pausing would
  // throw away the days left on it.
  let paused = false
  if (audience === 'tutor' && change !== 'extend') {
    paused = !(await isTutorListable(userId))
  }
  // A bridge-locked account pauses regardless of audience or listing.
  if (bridgeLocked) paused = true

  const days = (plan.duration_days as number) || 30
  const { startsAt, expiresAt } = planWindow(new Date(), days, change, running?.expiresAt ?? null)

  const { data: sub, error: subError } = await admin
    .from('subscriptions')
    .insert({
      user_id: userId,
      plan_code: planCode,
      // A paused plan has no CLOCK: expires_at stays NULL until go-live, so the
      // sweep (which filters expires_at) and getEntitlements both leave it be.
      // starts_at is NOT NULL, so it records the purchase instant and is reset
      // to the real start on the day the plan goes live.
      starts_at: startsAt.toISOString(),
      expires_at: paused ? null : expiresAt.toISOString(),
      status: paused ? 'paused' : 'active',
      source: 'purchase',
      payment_id: payment.id,
    })
    .select('id')
    .single()

  if (subError) return { ok: false, status: 400, error: subError.message }

  const { error: payError } = await admin
    .from('payments')
    .update({
      status: 'approved',
      reviewed_by: params.actor?.id ?? null,
      reviewed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', payment.id)

  if (payError) {
    // The subscription is live but the payment still reads pending, which
    // would let an admin approve it a second time and grant another month.
    // Roll the subscription back rather than leave that door open.
    await admin.from('subscriptions').delete().eq('id', sub.id)
    return { ok: false, status: 400, error: payError.message }
  }

  // Paid: any other open checkout for this plan is closed "Paid by another method".
  await closeOtherCheckouts(admin, { userId, paymentId: payment.id as string, planCode, actorId: params.actor?.id ?? null })
  await returnFromNotInterested(userId, 'payment_approved')

  // Featured flags are a cache of a RUNNING plan. A paused plan is not running,
  // so it is not tagged until go-live (goLive.ts calls applyPlanFlags then).
  if (!paused) await applyPlanFlags(userId, planCode)

  await notify({
    userId,
    kind: 'plan_activated',
    title: paused ? `${plan.name} plan is ready` : `${plan.name} plan is active`,
    body: paused
      ? bridgeLocked
        ? `Your ${plan.name} plan is paid for. It starts the day you verify your mobile number with a real code — until then it is on hold, so no time is used. ${NON_REFUNDABLE_RECEIPT_LINE}`
        : `Your ${plan.name} plan is paid for. Your month starts the day you go live — verify your identity and mobile number and it begins automatically. ${NON_REFUNDABLE_RECEIPT_LINE}`
      : change === 'extend'
        ? `Your ${plan.name} plan now runs until ${formatDate(expiresAt)} — 30 days were added. ${NON_REFUNDABLE_RECEIPT_LINE}`
        : `Your ${plan.name} plan runs until ${formatDate(expiresAt)}. ${NON_REFUNDABLE_RECEIPT_LINE}`,
    // PR-46: an upgrade bought from the application-limit sheet takes the
    // tutor back to that tuition; the application (or the number) continues
    // by itself — the PR-42 return flow. Not while the plan waits to start.
    href:
      audience === 'tutor'
        ? (!paused ? afterFeeReturnPath(payment.return_to as string | null, 'paid') : null) ?? '/tutor/dashboard'
        : '/parent/dashboard',
  })

  // The receipt. Essential mail: it is the only record a member has of what
  // they paid and when the plan runs out, and it states the no-refund rule
  // where they will actually read it.
  const { data: buyer } = await admin
    .from('profiles')
    .select('full_name')
    .eq('id', userId)
    .maybeSingle()

  const mailed = await deliverEmail(
    { userId },
    {
      id: 'plan_activated',
      name: formatName(buyer?.full_name as string | null) || 'there',
      planName: plan.name as string,
      expiresAt: formatDate(expiresAt),
      amountPkr: (payment.amount_pkr as number) ?? 0,
    },
  )

  // STAFF alert (PR106-H1 §2) — fresh activation only, so one per payment.
  await sendPaymentAlert({
    memberName: formatName(buyer?.full_name as string | null) || 'A member',
    role: audience === 'tutor' ? 'Tutor' : 'Parent',
    what: `${plan.name} plan`,
    amountPkr: (payment.amount_pkr as number) ?? 0,
    via: payment.provider === 'paypro' ? 'PayPro' : 'bank transfer',
  })

  await logActivity({
    userId,
    event: 'plan_purchased',
    targetType: 'subscription',
    targetId: sub.id as string,
    meta: {
      planCode,
      amountPkr: payment.amount_pkr,
      provider: payment.provider,
      source: params.source,
      change,
      expiresAt: expiresAt.toISOString(),
    },
  })

  // Only the human decision is an admin action. A gateway activation has no
  // actor, and inventing one would make the audit log lie.
  if (params.actor) {
    await logAdminAction({
      actorId: params.actor.id,
      actorRole: params.actor.adminRole,
      actorEmail: params.actor.email,
      action: 'payment.approve',
      targetType: 'payment',
      targetId: payment.id as string,
      detail: {
        userId,
        planCode,
        amountPkr: payment.amount_pkr,
        provider: payment.provider,
        reference: payment.provider_ref,
        subscriptionId: sub.id,
        expiresAt: expiresAt.toISOString(),
      },
    })
  }

  return {
    ok: true,
    alreadyActive: false,
    subscriptionId: sub.id as string,
    planCode,
    expiresAt: expiresAt.toISOString(),
  }
}

/**
 * Record a failed or refused payment. Never touches the member's plan --
 * a failed upgrade leaves the plan they already had exactly as it was.
 */
export async function rejectPayment(params: {
  paymentId: string
  reason: string
  actor?: { id: string; adminRole: AdminRole; email: string | null }
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now. Please try again in a few minutes, or message us on WhatsApp 0321 5872222.' }

  const { data: payment } = await admin
    .from('payments')
    .select('id, user_id, plan_code, status')
    .eq('id', params.paymentId)
    .maybeSingle()

  if (!payment) return { ok: false, status: 404, error: 'Payment not found.' }
  if (payment.status === 'approved') {
    return { ok: false, status: 409, error: 'That payment is already approved.' }
  }
  if (payment.status === 'rejected') return { ok: true }

  await admin
    .from('payments')
    .update({
      status: 'rejected',
      rejection_reason: params.reason,
      reviewed_by: params.actor?.id ?? null,
      reviewed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', payment.id)

  const { data: profile } = await admin
    .from('profiles')
    .select('role')
    .eq('id', payment.user_id as string)
    .maybeSingle()

  await notify({
    userId: payment.user_id as string,
    kind: 'payment_rejected',
    title: 'We could not confirm your payment',
    body: params.reason,
    // A refused bank-transfer receipt (a staff decision) goes back to the choice
    // screen, which shows the reason and takes a new receipt.
    href: params.actor && payment.plan_code
      ? `/pay/choose?plan=${encodeURIComponent(payment.plan_code as string)}`
      : profile?.role === 'tutor' ? '/membership-plans?for=tutors' : '/membership-plans?for=parents',
  })

  if (params.actor) {
    await logAdminAction({
      actorId: params.actor.id,
      actorRole: params.actor.adminRole,
      actorEmail: params.actor.email,
      action: 'payment.reject',
      targetType: 'payment',
      targetId: payment.id as string,
      detail: { userId: payment.user_id, planCode: payment.plan_code, reason: params.reason },
    })
  }

  return { ok: true }
}
