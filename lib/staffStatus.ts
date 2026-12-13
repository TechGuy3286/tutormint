import 'server-only'

// lib/staffStatus.ts — the loader behind every staff status (PR-31 Part B;
// rules in lib/staffStatusCore). Service role. Names, roles and dates only.

import { createAdminClient } from '@/lib/supabase/admin'
import { pageAllIn } from '@/lib/pageAll'
import { formatName } from '@/lib/formatName'
import {
  GRANT_ACTIONS,
  STAFF_STATUS_COLS,
  staffHistoryLine,
  staffStatusOf,
  type StaffStatus,
  type StaffStatusRow,
} from '@/lib/staffStatusCore'

type Admin = NonNullable<ReturnType<typeof createAdminClient>>

export type StaffPerson = StaffStatusRow & {
  id: string
  name: string
  status: StaffStatus
  history: string | null
  /** When a Paused member was paused (null when suspended or not paused). */
  pausedAt: string | null
}

/** Everyone who is or was staff, each with ONE status and their history line. */
export async function loadStaffPeople(client?: Admin | null): Promise<StaffPerson[]> {
  const admin = client ?? createAdminClient()
  if (!admin) return []
  const { data } = await admin.from('profiles').select(STAFF_STATUS_COLS).or('role.eq.admin,former_staff_at.not.is.null')
  const rows = ((data ?? []) as StaffStatusRow[]).filter((r) => staffStatusOf(r) !== null)
  const rejoined = rows.filter((r) => r.former_staff_at && staffStatusOf(r) !== 'former').map((r) => r.id)
  const grants = new Map<string, string[]>()
  if (rejoined.length) {
    const { data: ev } = await admin
      .from('admin_audit_log')
      .select('target_id, created_at')
      .in('target_id', rejoined)
      .in('action', [...GRANT_ACTIONS])
    for (const e of ev ?? []) {
      const l = grants.get(e.target_id as string) ?? []
      l.push(e.created_at as string)
      grants.set(e.target_id as string, l)
    }
  }
  return rows.map((r) => ({
    ...r,
    name: formatName(r.full_name ?? '') || '—',
    status: staffStatusOf(r) as StaffStatus,
    history: staffHistoryLine(r, grants.get(r.id) ?? []),
    pausedAt: staffStatusOf(r) === 'paused' ? r.staff_paused_at ?? null : null,
  }))
}

/** Status rows for the given ids (any account; never-staff come back null). */
export async function loadStatusRows(ids: readonly string[], client?: Admin | null): Promise<Map<string, StaffStatusRow>> {
  const admin = client ?? createAdminClient()
  const out = new Map<string, StaffStatusRow>()
  if (!admin || ids.length === 0) return out
  const rows = await pageAllIn([...new Set(ids)], (part, f, t) => admin.from('profiles').select(STAFF_STATUS_COLS).in('id', part).order('id').range(f, t))
  for (const r of rows as StaffStatusRow[]) out.set(r.id, r)
  return out
}

/** One account's status row. */
export async function loadStatusRow(id: string, client?: Admin | null): Promise<StaffStatusRow | null> {
  const admin = client ?? createAdminClient()
  if (!admin) return null
  const { data } = await admin.from('profiles').select(STAFF_STATUS_COLS).eq('id', id).maybeSingle()
  return (data as StaffStatusRow | null) ?? null
}
