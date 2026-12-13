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
import { STAFF_STATUS_COLS, isActiveStatus, isFormerStatus, type StaffStatusRow } from '@/lib/staffStatusCore'

// PR-31: status comes from lib/staffStatusCore (one source of truth).
export type StaffRow = StaffStatusRow & { full_name: string | null; role: string | null; admin_role: string | null }

export const ACTIVE_STAFF_COLS = STAFF_STATUS_COLS

/** The name every staff list shows — the Team page's. */
export function staffDisplayName(fullName: string | null | undefined, fallback = 'Staff'): string {
  return formatName(fullName ?? '') || fallback
}

/** May this account be picked / handed work? */
export function isActiveStaffRow(r: Partial<StaffRow> | null | undefined): boolean {
  return isActiveStatus(r as StaffStatusRow | null | undefined)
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
  const former = new Set(holders.filter((p) => isFormerStatus(p)).map((p) => p.id))
  return open.filter((c) => former.has(c.staff_id))
}
