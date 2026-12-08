// lib/joinedFilterCore.ts — PURE. The "Joined" filter and sort on People →
// Tutors / Parents and My day's follow-ups (owner, 8 Dec 2026 — PR-30 Part C).
//
//   Joined: Today · Yesterday · Last 7 days · This month · Last month ·
//           Custom dates — each with its count.
//   Sort:   Newest first · Oldest first (by sign-up time); none = the list's
//           usual order (each stage keeps its own).
//
// The windows are the lib/counts ones (lib/countsCore countSpan — Pakistan
// time; Last 7 days = today and the six full days before). Last month is the
// whole Pakistan calendar month before this one; Custom is From–To inclusive,
// whole Pakistan days. A member's "joined" time is their sign-up (the stored
// People row's joined_at = profiles.created_at).
//
// Everything lives in the address (?joined=, ?jfrom=, ?jto=, ?sort=) so Back,
// Export CSV and "Start follow-ups" carry it.

import { countSpan, type Span } from '@/lib/countsCore'

export const JOINED_KEYS = ['today', 'yesterday', 'last7', 'month', 'lastmonth', 'custom'] as const
export type JoinedKey = (typeof JOINED_KEYS)[number]
export const JOINED_LABEL: Record<JoinedKey, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  last7: 'Last 7 days',
  month: 'This month',
  lastmonth: 'Last month',
  custom: 'Custom dates',
}

export type JoinedSel = { key: Exclude<JoinedKey, 'custom'> } | { key: 'custom'; from: string; to: string }
export type JoinSort = 'newest' | 'oldest'
export const SORT_LABEL: Record<JoinSort, string> = { newest: 'Newest first', oldest: 'Oldest first' }

/** The address keys of this filter (Export CSV, Start follow-ups and every chip link keep them). */
export const JOINED_PARAMS = ['joined', 'jfrom', 'jto', 'sort'] as const

const PK_MS = 5 * 3_600_000
const DAY_MS = 86_400_000
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

type Sp = Record<string, string | string[] | undefined>
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)

/** A real calendar date (YYYY-MM-DD), else null. */
export function parseDay(v: string | null | undefined): string | null {
  if (!v || !DAY_RE.test(v)) return null
  const t = Date.parse(`${v}T00:00:00Z`)
  if (!Number.isFinite(t)) return null
  return new Date(t).toISOString().slice(0, 10) === v ? v : null
}

/** The Joined choice in the address, or null (no filter). A Custom range
 *  needs both dates; they are swapped when given backwards. */
export function parseJoined(sp: Sp): JoinedSel | null {
  const key = one(sp.joined)
  if (!key || !(JOINED_KEYS as readonly string[]).includes(key)) return null
  if (key !== 'custom') return { key: key as Exclude<JoinedKey, 'custom'> }
  const a = parseDay(one(sp.jfrom))
  const b = parseDay(one(sp.jto))
  if (!a || !b) return null
  return a <= b ? { key: 'custom', from: a, to: b } : { key: 'custom', from: b, to: a }
}

export function parseSort(sp: Sp): JoinSort | null {
  const v = one(sp.sort)
  return v === 'newest' || v === 'oldest' ? v : null
}

/** The PKT midnight starting a YYYY-MM-DD day. */
function dayStart(day: string): number {
  return Date.parse(`${day}T00:00:00Z`) - PK_MS
}

/** The whole Pakistan calendar month before the one `nowMs` is in. */
export function lastMonthSpan(nowMs: number): Span {
  const d = new Date(nowMs + PK_MS)
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1) - PK_MS
  const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - PK_MS
  return { start, end }
}

/** The span of a Joined choice (end exclusive). */
export function joinedSpan(sel: JoinedSel, nowMs: number): Span {
  switch (sel.key) {
    case 'today':
    case 'yesterday':
    case 'last7':
    case 'month':
      return countSpan(sel.key, nowMs)
    case 'lastmonth':
      return lastMonthSpan(nowMs)
    case 'custom':
      return { start: dayStart(sel.from), end: dayStart(sel.to) + DAY_MS }
  }
}

/** The spans counted for the chips (the custom one only when chosen). */
export function joinedChipSpans(sel: JoinedSel | null, nowMs: number): { key: JoinedKey; since: string; until: string }[] {
  const keys = JOINED_KEYS.filter((k) => k !== 'custom') as Exclude<JoinedKey, 'custom'>[]
  const out = keys.map((key) => {
    const s = joinedSpan({ key }, nowMs)
    return { key: key as JoinedKey, since: new Date(s.start).toISOString(), until: new Date(s.end).toISOString() }
  })
  if (sel?.key === 'custom') {
    const s = joinedSpan(sel, nowMs)
    out.push({ key: 'custom', since: new Date(s.start).toISOString(), until: new Date(s.end).toISOString() })
  }
  return out
}

/** Did this member join inside the span? */
export function inJoined(createdAt: string | null | undefined, span: Span | null): boolean {
  if (!span) return true
  const t = Date.parse(createdAt ?? '')
  return Number.isFinite(t) && t >= span.start && t < span.end
}

/** Newest / oldest sign-up first; ties keep their order. Unknown dates last. */
export function sortByJoined<T>(rows: readonly T[], sort: JoinSort | null, at: (r: T) => string | null | undefined): T[] {
  if (!sort) return [...rows]
  const t = (r: T) => {
    const n = Date.parse(at(r) ?? '')
    return Number.isFinite(n) ? n : null
  }
  return rows
    .map((r, i) => ({ r, i, t: t(r) }))
    .sort((a, b) => {
      if (a.t == null || b.t == null) return a.t == null && b.t == null ? a.i - b.i : a.t == null ? 1 : -1
      return (sort === 'newest' ? b.t - a.t : a.t - b.t) || a.i - b.i
    })
    .map((x) => x.r)
}

/** The address pieces of the current choice (for links that must keep it). */
export function joinedParams(sel: JoinedSel | null, sort: JoinSort | null): Record<string, string | undefined> {
  return {
    joined: sel?.key,
    jfrom: sel?.key === 'custom' ? sel.from : undefined,
    jto: sel?.key === 'custom' ? sel.to : undefined,
    sort: sort ?? undefined,
  }
}

/** The same, appended to a path (skips empty values). */
export function withJoined(path: string, sel: JoinedSel | null, sort: JoinSort | null): string {
  const p = Object.entries(joinedParams(sel, sort)).filter(([, v]) => !!v) as [string, string][]
  if (!p.length) return path
  const q = new URLSearchParams(p).toString()
  return `${path}${path.includes('?') ? '&' : '?'}${q}`
}

/** "Joined: Last month" / "Joined 1 Nov – 8 Nov" for headings. */
export function joinedLabel(sel: JoinedSel): string {
  if (sel.key !== 'custom') return JOINED_LABEL[sel.key]
  const f = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  return sel.from === sel.to ? f(sel.from) : `${f(sel.from)} – ${f(sel.to)}`
}

/** The admin_list_page order for a sort (null keeps the list's own order). */
export function listOrderFor(sort: JoinSort | null): 'joined_desc' | 'joined_asc' | null {
  return sort === 'newest' ? 'joined_desc' : sort === 'oldest' ? 'joined_asc' : null
}

// ---------------------------------------------------- Start follow-ups ---

/** What "Start follow-ups" (and My day's due lists) narrow the queue by: the
 *  Joined window, the sort and the People search on screen. */
export type FollowFilter = { joined: JoinedSel | null; sort: JoinSort | null; q: string }
export const NO_FOLLOW_FILTER: FollowFilter = { joined: null, sort: null, q: '' }

export function parseFollowFilter(sp: Sp): FollowFilter {
  return { joined: parseJoined(sp), sort: parseSort(sp), q: (one(sp.q) ?? '').slice(0, 100) }
}

/** The People list's search rule (admin_list_page): the words anywhere in the
 *  stored search text, or 4+ typed digits anywhere in the stored digits. */
export function matchesListSearch(q: string, row: { search?: string | null; digits?: string | null }): boolean {
  const needle = q.trim().toLowerCase()
  if (!needle) return true
  const digits = needle.replace(/\D/g, '')
  if ((row.search ?? '').includes(needle)) return true
  return digits.length >= 4 && (row.digits ?? '').includes(digits)
}

/** The filter as the follow-up mode API takes it. */
export function followFilterBody(f: FollowFilter): Record<string, string> {
  const out: Record<string, string> = {}
  if (f.joined) out.joined = f.joined.key
  if (f.joined?.key === 'custom') {
    out.jfrom = f.joined.from
    out.jto = f.joined.to
  }
  if (f.sort) out.sort = f.sort
  if (f.q) out.q = f.q
  return out
}
