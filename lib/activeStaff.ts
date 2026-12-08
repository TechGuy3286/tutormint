import 'server-only'

// lib/activeStaff.ts — the one loader behind every staff picker (PR-30 Part B;
// rules in lib/activeStaffCore.ts). Service role. Names and roles only.

import { createAdminClient } from '@/lib/supabase/admin'
import { logAdminAction } from '@/lib/auditLog'
import type { AdminActor } from '@/lib/adminAuth'
import { ACTIVE_STAFF_COLS, activeStaffOptions, claimsToRelease, isActiveStaffRow, type StaffPick, type StaffRow } from '@/lib/activeStaffCore'

type Admin = NonNullable<ReturnType<typeof createAdminClient>>

/** Working staff, by name (the picker list). */
export async function loadActiveStaff(client?: Admin | null): Promise<StaffPick[]> {
  const admin = client ?? createAdminClient()
  if (!admin) return []
  const { data } = await admin.from('profiles').select(ACTIVE_STAFF_COLS).eq('role', 'admin').not('admin_role', 'is', null)
  return activeStaffOptions((data ?? []) as StaffRow[])
}

/** Is this account working staff right now (may it be handed work)? */
export async function isActiveStaff(staffId: string, client?: Admin | null): Promise<boolean> {
  const admin = client ?? createAdminClient()
  if (!admin) return false
  const { data } = await admin.from('profiles').select(ACTIVE_STAFF_COLS).eq('id', staffId).maybeSingle()
  return isActiveStaffRow(data as StaffRow | null)
}

/**
 * Release every open claim ("I'm on it" and follow-up mode holds) held by
 * staff who are no longer working (former staff), back to unassigned — reason
 * 'former_staff' (migration 252). `staffId` limits it to one account (Remove
 * from team); without it every non-working holder is swept. Audited once per
 * released claim set. Returns how many claims were released.
 */
export async function releaseFormerStaffClaims(actor: AdminActor, staffId?: string): Promise<number> {
  const admin = createAdminClient()
  if (!admin) return 0
  let q = admin.from('member_work_claims').select('id, staff_id, member_id, kind').is('released_at', null)
  if (staffId) q = q.eq('staff_id', staffId)
  const { data: open } = await q
  if (!open?.length) return 0
  const holders = [...new Set(open.map((c) => c.staff_id as string))]
  const { data: people } = await admin.from('profiles').select(ACTIVE_STAFF_COLS).in('id', holders)
  const release = claimsToRelease(open as { id: string; staff_id: string; kind: string }[], (people ?? []) as StaffRow[])
  const formerIds = new Set(release.map((c) => c.staff_id))
  if (release.length === 0) return 0
  const { error } = await admin
    .from('member_work_claims')
    .update({ released_at: new Date().toISOString(), released_by: actor.id, release_reason: 'former_staff' })
    .in('id', release.map((c) => c.id as string))
    .is('released_at', null)
  if (error) return 0
  for (const id of formerIds) {
    const mine = release.filter((c) => c.staff_id === id)
    if (!mine.length) continue
    await logAdminAction({
      actorId: actor.id,
      actorRole: actor.adminRole,
      actorEmail: actor.email,
      action: 'staff.claims_released',
      targetType: 'profile',
      targetId: id,
      detail: { reason: 'former_staff', onIt: mine.filter((c) => c.kind === 'on_it').length, sessions: mine.filter((c) => c.kind === 'session').length },
    })
  }
  return release.length
}
