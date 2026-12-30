// lib/plansScreenCore.ts
//
// PR-45 Part A (pure; test:pr45): Admin → Plans lists ONLY members with a paid
// plan, current or past — tutor Premium, tutor Featured, parent Featured —
// whether paid or granted by admin. Never the free Basic plan, the parent's
// free tier or the one-time Verification Fee. No rupee amount anywhere.
//
//   • One row per member: their current plan when they have one, else their
//     latest past plan (shown once).
//   • Tabs: Active (every current plan; a paid plan waiting to start is current
//     too) · Expiring in 7 days (current, ending within 7 days — a part of
//     Active) · Expired (no current plan; their latest plan).
//   • Active and Expiring: expiry soonest first. Expired: most recently ended
//     first.

export const PAID_PLAN_CODES = ['premium', 'featured', 'parent_featured'] as const
export type PaidPlanCode = (typeof PAID_PLAN_CODES)[number]

export function isPaidPlanCode(code: string | null | undefined): code is PaidPlanCode {
  return (PAID_PLAN_CODES as readonly string[]).includes(code ?? '')
}

export const PLAN_LABEL: Readonly<Record<PaidPlanCode, string>> = Object.freeze({
  premium: 'Premium',
  featured: 'Featured',
  parent_featured: 'Parent Featured',
})

export type PlanTab = 'active' | 'expiring' | 'expired'
export const PLAN_TABS: readonly { key: PlanTab; label: string }[] = [
  { key: 'active', label: 'Active' },
  { key: 'expiring', label: 'Expiring in 7 days' },
  { key: 'expired', label: 'Expired' },
]
export function parsePlanTab(v: string | null | undefined): PlanTab {
  return v === 'expiring' || v === 'expired' ? v : 'active'
}

export type PlanWho = 'all' | 'tutor' | 'parent'
export function parsePlanWho(v: string | null | undefined): PlanWho {
  return v === 'tutor' || v === 'parent' ? v : 'all'
}
export function parsePlanFilter(v: string | null | undefined): PaidPlanCode | 'all' {
  return isPaidPlanCode(v) ? v : 'all'
}

export const EXPIRING_DAYS = 7
const DAY_MS = 86_400_000

/** A subscriptions row (ids and times only). */
export type SubRow = {
  id: string
  userId: string
  planCode: string
  status: string
  startsAt: string | null
  expiresAt: string | null
  source: string | null
  createdAt: string | null
}

export type PlanRowState = 'current' | 'waiting' | 'ended' | 'revoked'

export type MemberPlan = {
  userId: string
  planCode: PaidPlanCode
  plan: string
  /** Tutor or Parent — from the plan's audience. */
  who: 'Tutor' | 'Parent'
  startsAt: string | null
  expiresAt: string | null
  source: 'Paid' | 'Admin grant'
  state: PlanRowState
  /** current with an end in the next 7 days. */
  expiring: boolean
  /** The end used for the Expired order (null = not known). */
  endedAt: string | null
  subscriptionId: string
}

/** A row as the screen shows it — the phone and email already masked. */
export type PlanScreenRow = MemberPlan & {
  name: string
  phoneMasked: string | null
  emailMasked: string | null
  erasedAt: string | null
}

const t = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : NaN)

/** Is this subscription the member's plan right now? A paid plan waiting to
 *  start (paused, no clock yet) counts as current. */
export function isCurrent(s: SubRow, nowMs: number): boolean {
  if (s.status === 'paused') return true
  if (s.status !== 'active') return false
  const e = t(s.expiresAt)
  return !Number.isFinite(e) || e > nowMs
}

function toPlan(s: SubRow & { planCode: PaidPlanCode }, nowMs: number): MemberPlan {
  const current = isCurrent(s, nowMs)
  const e = t(s.expiresAt)
  const state: PlanRowState = current
    ? s.status === 'paused'
      ? 'waiting'
      : 'current'
    : s.status === 'cancelled' && Number.isFinite(e) && e > nowMs
      ? 'revoked'
      : 'ended'
  return {
    userId: s.userId,
    planCode: s.planCode,
    plan: PLAN_LABEL[s.planCode],
    who: s.planCode === 'parent_featured' ? 'Parent' : 'Tutor',
    startsAt: s.status === 'paused' ? null : s.startsAt,
    expiresAt: s.expiresAt,
    source: s.source === 'admin_grant' ? 'Admin grant' : 'Paid',
    state,
    expiring: state === 'current' && Number.isFinite(e) && e - nowMs <= EXPIRING_DAYS * DAY_MS,
    // A revoked plan's end is not stored; its start orders it.
    endedAt: state === 'ended' ? (Number.isFinite(e) ? new Date(Math.min(e, nowMs)).toISOString() : s.startsAt) : null,
    subscriptionId: s.id,
  }
}

/** One row per member with a paid plan, current or past. */
export function memberPlans(subs: readonly SubRow[], nowMs: number): MemberPlan[] {
  const byUser = new Map<string, (SubRow & { planCode: PaidPlanCode })[]>()
  for (const s of subs) {
    if (!isPaidPlanCode(s.planCode)) continue
    byUser.set(s.userId, [...(byUser.get(s.userId) ?? []), s as SubRow & { planCode: PaidPlanCode }])
  }
  const out: MemberPlan[] = []
  for (const list of byUser.values()) {
    const current = list.filter((s) => isCurrent(s, nowMs))
    if (current.length > 0) {
      // The current plan that runs longest (a waiting one only when nothing runs).
      const pick = [...current].sort((a, b) => {
        const ea = a.status === 'paused' ? -1 : (Number.isFinite(t(a.expiresAt)) ? t(a.expiresAt) : Infinity)
        const eb = b.status === 'paused' ? -1 : (Number.isFinite(t(b.expiresAt)) ? t(b.expiresAt) : Infinity)
        return eb - ea
      })[0]
      out.push(toPlan(pick, nowMs))
      continue
    }
    // Past only: the latest plan (by start, then created).
    const latest = [...list].sort((a, b) => (t(b.startsAt) || 0) - (t(a.startsAt) || 0) || (t(b.createdAt) || 0) - (t(a.createdAt) || 0))[0]
    out.push(toPlan(latest, nowMs))
  }
  return out
}

export function inTab(p: MemberPlan, tab: PlanTab): boolean {
  if (tab === 'active') return p.state === 'current' || p.state === 'waiting'
  if (tab === 'expiring') return p.expiring
  return p.state === 'ended' || p.state === 'revoked'
}

/** The tab's rows, in its order. */
export function sortForTab(rows: readonly MemberPlan[], tab: PlanTab): MemberPlan[] {
  const list = rows.filter((r) => inTab(r, tab))
  if (tab === 'expired') {
    const key = (r: MemberPlan) => t(r.endedAt ?? r.startsAt)
    return list.sort((a, b) => (Number.isFinite(key(b)) ? key(b) : -Infinity) - (Number.isFinite(key(a)) ? key(a) : -Infinity))
  }
  const key = (r: MemberPlan) => (r.state === 'waiting' ? Infinity : Number.isFinite(t(r.expiresAt)) ? t(r.expiresAt) : Infinity)
  return list.sort((a, b) => key(a) - key(b))
}

export function tabCounts(rows: readonly MemberPlan[]): Record<PlanTab, number> {
  return {
    active: rows.filter((r) => inTab(r, 'active')).length,
    expiring: rows.filter((r) => inTab(r, 'expiring')).length,
    expired: rows.filter((r) => inTab(r, 'expired')).length,
  }
}

/** "12 days left" / "1 day left" / "Ends today" / "Expired 3 Dec 2026" /
 *  "Revoked" / "Starts when they go live" / "No end date". */
export function daysLeftLabel(p: Pick<MemberPlan, 'state' | 'expiresAt' | 'endedAt'>, nowMs: number, fmt: (iso: string) => string): string {
  if (p.state === 'waiting') return 'Starts when they go live'
  if (p.state === 'revoked') return 'Revoked'
  if (p.state === 'ended') return p.endedAt ? `Expired ${fmt(p.endedAt)}` : 'Expired'
  const e = t(p.expiresAt)
  if (!Number.isFinite(e)) return 'No end date'
  const days = Math.ceil((e - nowMs) / DAY_MS)
  if (days <= 0) return 'Ends today'
  return `${days} ${days === 1 ? 'day' : 'days'} left`
}

/** Typed mobile → the digits to look for in a stored number ("0321 58…" →
 *  "32158…"; "+92 321…" → "321…"). Fewer than 4 digits → null (no phone search). */
export function phoneSearchDigits(q: string): string | null {
  let d = (q ?? '').replace(/\D/g, '')
  if (d.startsWith('92')) d = d.slice(2)
  else if (d.startsWith('0')) d = d.slice(1)
  return d.length >= 4 ? d : null
}

/** Name / email / mobile search over the loaded members (server side — the
 *  mobile never reaches the browser unmasked). */
export function matchesPlanSearch(m: { name: string | null; email: string | null; phone: string | null }, q: string): boolean {
  const needle = (q ?? '').trim().toLowerCase()
  if (!needle) return true
  if ((m.name ?? '').toLowerCase().includes(needle)) return true
  if ((m.email ?? '').toLowerCase().includes(needle)) return true
  const digits = phoneSearchDigits(needle)
  if (digits && (m.phone ?? '').replace(/\D/g, '').includes(digits)) return true
  return false
}
