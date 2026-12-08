// lib/activeStaffCore.ts — PURE. Who may be picked in a staff dropdown
// (owner, 8 Dec 2026 — PR-30 Part B).
//
// EVERY staff picker — My day "Staff member", "Hand to…" (I'm on it), the
// Applications owner and bulk owner choosers, City owners, the credit
// Reassign — lists exactly the WORKING staff:
//   role 'admin' with an admin_role, not former staff (Team → Former staff),
//   not suspended, not paused (a paused member has no admin access — their
//   cities and tuitions are with the Owner).
// The name is the Team page's own: formatName(profiles.full_name) — one helper
// (staffDisplayName) so a picker can never spell a name differently from the
// Team page. Routes that hand or assign work refuse anyone else
// (isActiveStaffRow). Former staff keep their history: reports name them with
// "(former staff)" (lib/formerStaffCore formerStaffName).

import { formatName } from '@/lib/formatName'

export type StaffRow = {
  id: string
  full_name: string | null
  role: string | null
  admin_role: string | null
  former_staff_at?: string | null
  is_suspended?: boolean | null
  staff_paused_at?: string | null
}

export const ACTIVE_STAFF_COLS = 'id, full_name, role, admin_role, former_staff_at, is_suspended, staff_paused_at'

/** The name every staff list shows — the Team page's. */
export function staffDisplayName(fullName: string | null | undefined, fallback = 'Staff'): string {
  return formatName(fullName ?? '') || fallback
}

/** May this account be picked / handed work? */
export function isActiveStaffRow(r: Partial<StaffRow> | null | undefined): boolean {
  if (!r) return false
  return r.role === 'admin' && !!r.admin_role && !r.former_staff_at && !r.is_suspended && !r.staff_paused_at
}

export type StaffPick = { id: string; name: string; adminRole: string }

/** The picker list: working staff only, by name. */
export function activeStaffOptions(rows: readonly StaffRow[]): StaffPick[] {
  return rows
    .filter(isActiveStaffRow)
    .map((r) => ({ id: r.id, name: staffDisplayName(r.full_name), adminRole: r.admin_role as string }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

/** The open claims to release: those held by former staff (Team → Former
 *  staff), never a working staff member's. */
export function claimsToRelease<C extends { staff_id: string }>(open: readonly C[], holders: readonly StaffRow[]): C[] {
  const former = new Set(holders.filter((p) => !!p.former_staff_at && !isActiveStaffRow(p)).map((p) => p.id))
  return open.filter((c) => former.has(c.staff_id))
}
