// lib/staffStatusCore.ts — PURE. THE one source of truth for a staff member's
// status (PR-31 Part B, owner 13 Dec 2026).
//
// Every person who is or was staff is in exactly ONE group:
//   Active  — holds a staff role now (role 'admin' + an admin_role), not
//             paused, not suspended;
//   Paused  — holds a staff role now but is paused (staff_paused_at) or
//             suspended: no admin access, kept on the team;
//   Former  — holds no staff role and has left (former_staff_at).
// The LATEST role event wins: a role granted after a leave makes the person
// Active again (the grant writes role/admin_role after the leave stamp, so a
// current role always outranks an older former_staff_at — Mahnoor Amin, left
// 16 Nov 2026, re-granted 9 Dec 2026). The leave stamp is never deleted: it
// becomes the history line "Left 16 Nov 2026 · Rejoined 9 Dec 2026".
//
// Every screen, dropdown, report and check reads status from here
// (lib/staffStatus loads it). `npm run check:staffstatus` fails when a file
// outside the allow-list reads the raw columns, or when anyone falls into two
// groups.

export type StaffStatus = 'active' | 'paused' | 'former'

/** The columns the rule reads — select these, never the raw names. */
export const STAFF_STATUS_COLS = 'id, full_name, role, admin_role, former_staff_at, former_staff_role, staff_paused_at, is_suspended'
/** The status-only columns, for a select that already reads id, full_name,
 *  role, admin_role and is_suspended. */
export const STAFF_STATUS_EXTRA_COLS = 'former_staff_at, former_staff_role, staff_paused_at'

export type StaffStatusRow = {
  id: string
  full_name?: string | null
  role?: string | null
  admin_role?: string | null
  former_staff_at?: string | null
  former_staff_role?: string | null
  staff_paused_at?: string | null
  is_suspended?: boolean | null
}

/** Active / Paused / Former, or null for someone who never was staff. */
export function staffStatusOf(r: StaffStatusRow | null | undefined): StaffStatus | null {
  if (!r) return null
  if (r.role === 'admin' && r.admin_role) return r.staff_paused_at || r.is_suspended ? 'paused' : 'active'
  if (r.former_staff_at) return 'former'
  return null
}

export const isActiveStatus = (r: StaffStatusRow | null | undefined) => staffStatusOf(r) === 'active'
export const isFormerStatus = (r: StaffStatusRow | null | undefined) => staffStatusOf(r) === 'former'
/** Holds a staff role now (Active or Paused). */
export const holdsStaffRole = (r: StaffStatusRow | null | undefined) => {
  const s = staffStatusOf(r)
  return s === 'active' || s === 'paused'
}

/** The role they hold now, else the role they left with. */
export function staffRoleOfRow(r: StaffStatusRow): string | null {
  return (r.role === 'admin' && r.admin_role) || r.former_staff_role || null
}

/** When they left, for a Former member (the stored stamp). */
export function leftAt(r: StaffStatusRow): string | null {
  return staffStatusOf(r) === 'former' ? r.former_staff_at ?? null : null
}

/** "Javeria Fiaz (former staff)" — only for a Former member. */
export function nameWithStatus(name: string, r: StaffStatusRow | null | undefined): string {
  return staffStatusOf(r) === 'former' ? `${name} (former staff)` : name
}

/** Split rows into the three groups (and drop never-staff). */
export function groupByStatus<T extends StaffStatusRow>(rows: readonly T[]): Record<StaffStatus, T[]> {
  const out: Record<StaffStatus, T[]> = { active: [], paused: [], former: [] }
  for (const r of rows) {
    const s = staffStatusOf(r)
    if (s) out[s].push(r)
  }
  return out
}

/** The audit actions that grant a staff role (a join or a rejoin). */
export const GRANT_ACTIONS = ['staff.create', 'staff.grant_existing', 'staff.restore'] as const

function pkDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' })
}

/**
 * The one history line on a card:
 *   Former              → "Left 16 Nov 2026"
 *   Active/Paused, left before and granted again
 *                       → "Left 16 Nov 2026 · Rejoined 9 Dec 2026"
 *   never left          → null
 * `grants` are the grant audit times for this person (any order).
 */
export function staffHistoryLine(r: StaffStatusRow, grants: readonly string[] = []): string | null {
  const s = staffStatusOf(r)
  if (!r.former_staff_at || !s) return null
  const left = `Left ${pkDate(r.former_staff_at)}`
  if (s === 'former') return left
  const leftMs = Date.parse(r.former_staff_at)
  const rejoin = [...grants].filter((g) => Date.parse(g) > leftMs).sort()[0]
  return rejoin ? `${left} · Rejoined ${pkDate(rejoin)}` : `${left} · Rejoined`
}
