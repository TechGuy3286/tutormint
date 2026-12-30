import 'server-only'

// lib/plansScreen.ts — PR-45 Part A: the server half of Admin → Plans. Reads
// only. Every paid-plan subscription (Premium, Featured, Parent Featured — paid
// or granted), the members behind them, and who is erased. The rules are
// lib/plansScreenCore. Phones and emails leave here MASKED only; the search
// runs here, on the full values. No rupee amount is read.

import { createAdminClient } from '@/lib/supabase/admin'
import { pageAll, pageAllIn } from '@/lib/pageAll'
import { loadErasedAt } from '@/lib/memberAvatars'
import { maskEmailDisplay, maskPhoneDisplay } from '@/lib/contactMaskCore'
import {
  matchesPlanSearch,
  memberPlans,
  PAID_PLAN_CODES,
  sortForTab,
  tabCounts,
  type PaidPlanCode,
  type PlanScreenRow,
  type PlanTab,
  type PlanWho,
  type SubRow,
} from '@/lib/plansScreenCore'

export type { PlanScreenRow } from '@/lib/plansScreenCore'

export type PlansScreen = {
  rows: PlanScreenRow[]
  counts: Record<PlanTab, number>
}

export async function loadPlansScreen(opts: { tab: PlanTab; plan: PaidPlanCode | 'all'; who: PlanWho; q: string; nowMs: number }): Promise<PlansScreen | null> {
  const admin = createAdminClient()
  if (!admin) return null
  const subs = await pageAll<Record<string, unknown>>((from, to) =>
    admin
      .from('subscriptions')
      .select('id, user_id, plan_code, status, starts_at, expires_at, source, created_at')
      .in('plan_code', [...PAID_PLAN_CODES])
      .order('id')
      .range(from, to),
  )
  const rows: SubRow[] = subs.map((s) => ({
    id: s.id as string,
    userId: s.user_id as string,
    planCode: s.plan_code as string,
    status: s.status as string,
    startsAt: (s.starts_at as string | null) ?? null,
    expiresAt: (s.expires_at as string | null) ?? null,
    source: (s.source as string | null) ?? null,
    createdAt: (s.created_at as string | null) ?? null,
  }))
  const plans = memberPlans(rows, opts.nowMs)
  const ids = plans.map((p) => p.userId)
  const [profiles, erased] = await Promise.all([
    ids.length
      ? pageAllIn(ids, (part, from, to) => admin.from('profiles').select('id, full_name, email, phone_number').in('id', part).order('id').range(from, to))
      : Promise.resolve([] as Record<string, unknown>[]),
    loadErasedAt(ids),
  ])
  const byId = new Map(profiles.map((p) => [p.id as string, p]))

  const scoped = plans.filter((p) => {
    if (opts.plan !== 'all' && p.planCode !== opts.plan) return false
    if (opts.who === 'tutor' && p.who !== 'Tutor') return false
    if (opts.who === 'parent' && p.who !== 'Parent') return false
    const prof = byId.get(p.userId)
    const gone = !!erased[p.userId]
    return matchesPlanSearch(
      {
        name: gone ? null : ((prof?.full_name as string | null) ?? null),
        email: gone ? null : ((prof?.email as string | null) ?? null),
        phone: gone ? null : ((prof?.phone_number as string | null) ?? null),
      },
      opts.q,
    )
  })

  const shown = sortForTab(scoped, opts.tab).map((p): PlanScreenRow => {
    const prof = byId.get(p.userId)
    const gone = erased[p.userId] ?? null
    return {
      ...p,
      name: gone ? '' : ((prof?.full_name as string | null) ?? '').trim() || 'Unnamed member',
      phoneMasked: gone ? null : maskPhoneDisplay((prof?.phone_number as string | null) ?? null),
      emailMasked: gone ? null : maskEmailDisplay((prof?.email as string | null) ?? null),
      erasedAt: gone,
    }
  })
  return { rows: shown, counts: tabCounts(scoped) }
}

/** "Grant a plan": a search over every tutor and parent (name, email or
 *  mobile), masked — up to 20. */
export async function searchMembersForGrant(q: string): Promise<{ id: string; name: string; role: string; phoneMasked: string | null; emailMasked: string | null; activePlan: string | null; expiresAt: string | null }[]> {
  const admin = createAdminClient()
  const term = (q ?? '').trim()
  if (!admin || term.length < 2) return []
  const escaped = term.replace(/[%,()"'\\]/g, '')
  if (!escaped) return []
  const digits = escaped.replace(/\D/g, '')
  const local = digits.startsWith('92') ? digits.slice(2) : digits.startsWith('0') ? digits.slice(1) : digits
  const clauses = [`full_name.ilike.%${escaped}%`, `email.ilike.%${escaped}%`]
  if (local.length >= 4) clauses.push(`phone_number.ilike.%${local}%`)
  const { data } = await admin
    .from('profiles')
    .select('id, full_name, email, phone_number, role')
    .in('role', ['tutor', 'parent'])
    .or(clauses.join(','))
    .order('full_name')
    .limit(20)
  const list = data ?? []
  const ids = list.map((p) => p.id as string)
  const [erased, subs] = await Promise.all([
    loadErasedAt(ids),
    ids.length
      ? admin.from('subscriptions').select('user_id, plan_code, expires_at').in('user_id', ids).eq('status', 'active')
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
  ])
  const subBy = new Map(((subs.data ?? []) as Record<string, unknown>[]).map((s) => [s.user_id as string, s]))
  return list
    .filter((p) => !erased[p.id as string])
    .map((p) => {
      const s = subBy.get(p.id as string)
      return {
        id: p.id as string,
        name: ((p.full_name as string | null) ?? '').trim() || 'Unnamed member',
        role: p.role as string,
        phoneMasked: maskPhoneDisplay((p.phone_number as string | null) ?? null),
        emailMasked: maskEmailDisplay((p.email as string | null) ?? null),
        activePlan: (s?.plan_code as string | null) ?? null,
        expiresAt: (s?.expires_at as string | null) ?? null,
      }
    })
}
