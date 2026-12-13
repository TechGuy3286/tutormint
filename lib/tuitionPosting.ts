import 'server-only'

// lib/tuitionPosting.ts
//
// The Tuition posting activity board (owner, 15 Oct 2026). One row per staff
// member who posts tuitions, plus a Team total. Read from admin_audit_log by
// ACTOR ('job.post'), because a team tuition belongs to the team account — the
// audit log is what records who posted it (the same reasoning as Staff
// activity). The maths is pure in lib/tuitionPostingCore.

import { createAdminClient } from '@/lib/supabase/admin'
import { pageAll } from '@/lib/pageAll'
import { formatName } from '@/lib/formatName'
import { loadStaffPeople } from '@/lib/staffStatus'
import { POSTING_STAFF_ROLES } from '@/lib/adminAccessCore'
import { recentRepeats } from '@/lib/duplicates'
import { consentFor } from '@/lib/tuitionConsent'
import { isRecorded } from '@/lib/tuitionConsentCore'
import {
  countConsent,
  countPosts,
  formerRow,
  pausedRow,
  postingWindows,
  sortPostingRows,
  totalRow,
  type PostingRow,
} from '@/lib/tuitionPostingCore'

export type TuitionPostingBoard = {
  /** Active staff (lib/staffStatusCore). */
  rows: PostingRow[]
  /** Paused staff, each with their own counts (PR-31). */
  paused: PostingRow[]
  /** The collapsed "Paused" row (null when nobody paused shows). */
  pausedTotal: PostingRow | null
  /** Former staff (staff access removed), each with their own counts. */
  former: PostingRow[]
  /** The collapsed "Former staff" row (null when nobody former ever posted). */
  formerTotal: PostingRow | null
  /** Everyone: Active, Paused AND Former staff. */
  total: PostingRow
}

/** Roles whose members post tuitions; all of them appear even with zero.
 *  Derived (owner, 4 Nov 2026): Backend Support was missing from a hand-written
 *  list, so a new role that may post now appears without a code change. */
const POSTING_ROLES = new Set<string>(POSTING_STAFF_ROLES)

export async function loadTuitionPosting(nowMs = Date.now()): Promise<TuitionPostingBoard> {
  const empty: TuitionPostingBoard = { rows: [], paused: [], pausedTotal: null, former: [], formerTotal: null, total: totalRow([]) }
  const admin = createAdminClient()
  if (!admin) return empty

  const w = postingWindows(nowMs)
  // PR-31: ONE status per person (lib/staffStatusCore) — a person is in exactly
  // one group: Active rows, the collapsed Paused group, or Former staff.
  const people = await loadStaffPeople(admin)
  const emails = new Map<string, string | null>()
  if (people.length) {
    const { data } = await admin.from('profiles').select('id, email').in('id', people.map((p) => p.id))
    for (const e of data ?? []) emails.set(e.id as string, (e.email as string | null) ?? null)
  }
  const staffRows = people.map((p) => ({ id: p.id, full_name: p.full_name ?? null, email: emails.get(p.id) ?? null, admin_role: p.admin_role ?? null, status: p.status }))
  if (staffRows.length === 0) return empty

  const ids = staffRows.map((s) => s.id as string)
  const posts = await pageAll((from, to) =>
    admin
      .from('admin_audit_log')
      .select('id, actor_id, created_at, target_id')
      .eq('action', 'job.post')
      .in('actor_id', ids)
      .order('id')
      .range(from, to),
  )
  const timesBy = new Map<string, number[]>()
  for (const p of posts) {
    const k = p.actor_id as string
    const list = timesBy.get(k) ?? []
    list.push(Date.parse(p.created_at as string))
    timesBy.set(k, list)
  }
  // Parent consent per posted tuition (owner, 27 Oct 2026).
  const consent = await consentFor(posts.map((p) => p.target_id as string).filter(Boolean))
  const consentBy = new Map<string, { at: number; recorded: boolean }[]>()
  for (const p of posts) {
    const k = p.actor_id as string
    const list = consentBy.get(k) ?? []
    list.push({ at: Date.parse(p.created_at as string), recorded: isRecorded(consent.get(p.target_id as string)) })
    consentBy.set(k, list)
  }

  // Repeats this week, attributed by the poster's name or email (the
  // Duplicates view's own count).
  const repeats = await recentRepeats(new Date(nowMs - 7 * 86_400_000)).catch(() => [])
  const repeatsBy = new Map<string, number>()
  for (const r of repeats) {
    const k = (r.repeat.postedBy ?? '').trim().toLowerCase()
    if (k) repeatsBy.set(k, (repeatsBy.get(k) ?? 0) + 1)
  }

  const rows: PostingRow[] = []
  const paused: PostingRow[] = []
  const former: PostingRow[] = []
  for (const s of staffRows) {
    const id = s.id as string
    const times = timesBy.get(id) ?? []
    const rawName = ((s.full_name as string | null) ?? '').trim()
    const email = ((s.email as string | null) ?? '').trim().toLowerCase()
    const reps = (repeatsBy.get(rawName.toLowerCase()) ?? 0) + (email ? repeatsBy.get(email) ?? 0 : 0)
    const row = { id, name: formatName(rawName) || '—', counts: countPosts(times, w), repeats: reps, consent: countConsent(consentBy.get(id) ?? [], w) }
    if (s.status === 'former') {
      if (times.length > 0 || reps > 0) former.push(row)
      continue
    }
    const posts = times.length > 0 || reps > 0
    if (s.status === 'paused') {
      if (posts || POSTING_ROLES.has(s.admin_role as string)) paused.push(row)
      continue
    }
    // An Active member whose role does not post appears only when they
    // actually posted (any time) or have repeats this week.
    if (!posts && !POSTING_ROLES.has(s.admin_role as string)) continue
    rows.push(row)
  }
  const sorted = sortPostingRows(rows)
  const pausedSorted = sortPostingRows(paused)
  const formerSorted = sortPostingRows(former)
  return {
    rows: sorted,
    paused: pausedSorted,
    pausedTotal: pausedSorted.length > 0 ? pausedRow(pausedSorted) : null,
    former: formerSorted,
    formerTotal: formerSorted.length > 0 ? formerRow(formerSorted) : null,
    total: totalRow(sorted, formerSorted, pausedSorted),
  }
}
