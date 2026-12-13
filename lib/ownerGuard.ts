import 'server-only'

// lib/ownerGuard.ts
//
// OWNER PROTECTION on the server (owner, 13 Oct 2026). Every admin route that
// changes a member account calls refuseOwnerTarget() before it writes: nobody
// except the Owner may edit, pause, suspend, warn, ban or remove the Owner
// account, or change its password, email, mobile number or two-factor. The rule
// itself is pure (lib/adminAccessCore.ownerProtection); this file only reads the
// target's role and answers 403.

import { NextResponse } from 'next/server'

import { createAdminClient } from '@/lib/supabase/admin'
import { canApprove, canModerateAccounts, OWNER_ONLY_APPROVAL, OWNER_ONLY_MODERATION, ownerProtection, type AdminRole } from '@/lib/adminAccessCore'
import { alertOwnerBlocked } from '@/lib/ownerAlerts'
import { mayManageTargets, OWNER_ONLY_TARGETS } from '@/lib/staffTargetsCore'

/**
 * OWNER-ONLY APPROVALS (owner, 15 Oct 2026). Every approval route calls this
 * after its view gate and before it writes: a 403 for anyone but the Owner,
 * and the Owner is told of the attempt (bell + email + Audit). `what` says what
 * was tried, in words: "approve a tutor's CNIC".
 */
export async function refuseUnlessOwnerApproval(
  actor: { id: string; adminRole: AdminRole; email?: string | null },
  what: string,
  targetId?: string | null,
): Promise<NextResponse | null> {
  if (canApprove(actor.adminRole)) return null
  await alertOwnerBlocked({
    actor: { id: actor.id, adminRole: actor.adminRole, email: actor.email ?? null },
    problem: OWNER_ONLY_APPROVAL,
    what,
    targetId,
  })
  return NextResponse.json({ error: OWNER_ONLY_APPROVAL }, { status: 403 })
}

/**
 * OWNER-ONLY MODERATION (owner, 15 Nov 2026): suspend, reinstate, ban, lift a
 * ban, change a member's mobile. A 403 for anyone but the Owner, and the Owner
 * is told of the attempt (bell + email + Audit). Every route that does one of
 * these calls it before it writes.
 */
export async function refuseUnlessOwnerModeration(
  actor: { id: string; adminRole: AdminRole; email?: string | null },
  what: string,
  targetId?: string | null,
): Promise<NextResponse | null> {
  if (canModerateAccounts(actor.adminRole)) return null
  await alertOwnerBlocked({
    actor: { id: actor.id, adminRole: actor.adminRole, email: actor.email ?? null },
    problem: OWNER_ONLY_MODERATION,
    what,
    targetId,
  })
  return NextResponse.json({ error: OWNER_ONLY_MODERATION }, { status: 403 })
}

/**
 * STRICTLY OWNER-ONLY (PR-31): the single Owner account and nobody else — the
 * Project Managers included (roleSatisfies admits them to every screen, so a
 * route that must refuse them calls this). 403 + the Owner is told of the
 * attempt (bell + email + Audit).
 */
export async function refuseUnlessOwner(
  actor: { id: string; adminRole: AdminRole; email?: string | null },
  what: string,
  targetId?: string | null,
): Promise<NextResponse | null> {
  if (actor.adminRole === 'owner') return null
  await alertOwnerBlocked({
    actor: { id: actor.id, adminRole: actor.adminRole, email: actor.email ?? null },
    problem: OWNER_ONLY_MODERATION,
    what,
    targetId,
  })
  return NextResponse.json({ error: OWNER_ONLY_MODERATION }, { status: 403 })
}

/**
 * OWNER-ONLY TARGETS (owner, 16 Oct 2026): setting monthly targets and the
 * target list. A 403 for anyone but the Owner, and the Owner is told of the
 * attempt (bell + email + Audit).
 */
export async function refuseUnlessOwnerTargets(
  actor: { id: string; adminRole: AdminRole; email?: string | null },
  what: string,
): Promise<NextResponse | null> {
  if (mayManageTargets(actor.adminRole)) return null
  await alertOwnerBlocked({
    actor: { id: actor.id, adminRole: actor.adminRole, email: actor.email ?? null },
    problem: OWNER_ONLY_TARGETS,
    what,
  })
  return NextResponse.json({ error: OWNER_ONLY_TARGETS }, { status: 403 })
}

/** The target's staff role, or null for an ordinary member / unknown id. */
export async function staffRoleOf(userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null
  const admin = createAdminClient()
  if (!admin) return null
  const { data } = await admin.from('profiles').select('role, admin_role').eq('id', userId).maybeSingle()
  return data?.role === 'admin' ? ((data.admin_role as string | null) ?? null) : null
}

/** The refusal in words, or null when this actor may change that account. */
export async function ownerTargetProblem(
  actor: { id: string; adminRole: AdminRole },
  targetId: string | null | undefined,
): Promise<string | null> {
  if (!targetId || actor.adminRole === 'owner') return null
  return ownerProtection(actor.adminRole, await staffRoleOf(targetId))
}

/**
 * A 403 response when the target is the Owner and the actor is not; else null.
 * A refusal also tells the Owner (bell + email + Audit; owner, 15 Oct 2026) —
 * `what` says what was tried, in words.
 */
export async function refuseOwnerTarget(
  actor: { id: string; adminRole: AdminRole; email?: string | null },
  targetId: string | null | undefined,
  what = 'change the Owner account',
): Promise<NextResponse | null> {
  const problem = await ownerTargetProblem(actor, targetId)
  if (!problem) return null
  await alertOwnerBlocked({ actor: { id: actor.id, adminRole: actor.adminRole, email: actor.email ?? null }, problem, what, targetId })
  return NextResponse.json({ error: problem }, { status: 403 })
}
