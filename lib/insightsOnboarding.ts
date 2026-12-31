import 'server-only'

// lib/insightsOnboarding.ts
//
// PR-42 on Admin → Insights (Owner, Partner, the Insights grant):
//   • "Where unpaid tutors stopped" (Part D) — unpaid tutors who signed up
//     today / in the last 7 / 30 days (Pakistan days), the count stopped at
//     each onboarding step in step order, with %. Read from the stored People
//     list (admin_list_rows — the same "stop" tag the People "Stopped at"
//     filter matches, the People rule for who counts), so the two always agree.
//   • "Verify your account to apply" (Part B) — unpaid tutors who tapped Apply
//     or View number, saw the sheet, tapped "Verify now", then paid; today and
//     the last 7 days. Counts of tutors (each once), the People rule.
// Counts only — no names, numbers or amounts.

import { createAdminClient } from '@/lib/supabase/admin'
import { pageAll, pageAllIn } from '@/lib/pageAll'
import { peopleList } from '@/lib/adminSummaryCore'
import { DROPOFF_STEPS, dropoffReport, dropoffSince, DROPOFF_WINDOWS, type DropoffKey, type DropoffReport } from '@/lib/onboardingDropoffCore'
import { verifyFunnel, type VerifyFunnel } from '@/lib/verifyFunnelCore'
import { LIMIT_EVENTS, limitFunnel, type LimitFunnel } from '@/lib/limitSheetCore'

const STOP_KEYS = new Set<string>(DROPOFF_STEPS.map((s) => s.key))

/** Every counted tutor's stored stop, paid flag and sign-up time. */
async function storedTutorStops(): Promise<{ id: string; signedUpAt: string; feePaid: boolean; stop: DropoffKey | null }[]> {
  const admin = createAdminClient()
  if (!admin) return []
  const rows = await pageAll<{ member_id: string; tags: Record<string, unknown> }>((from, to) =>
    admin
      .from('admin_list_rows')
      .select('member_id, tags')
      .eq('list', peopleList('tutor'))
      .eq('tags->>excluded', 'false')
      .order('member_id')
      .range(from, to),
  )
  return rows.map((r) => {
    const t = r.tags ?? {}
    const stop = typeof t.stop === 'string' && STOP_KEYS.has(t.stop) ? (t.stop as DropoffKey) : null
    return { id: r.member_id, signedUpAt: String(t.joined_at ?? ''), feePaid: t.paid === 'paid', stop }
  })
}

export async function loadDropoffReports(nowMs: number): Promise<DropoffReport[] | null> {
  try {
    const tutors = (await storedTutorStops()).filter((t) => t.feePaid || t.stop)
    return DROPOFF_WINDOWS.map((w) => dropoffReport(tutors.map((t) => ({ signedUpAt: t.signedUpAt, feePaid: t.feePaid, stop: t.stop ?? 'fee_screen' })), w.key, nowMs))
  } catch {
    return null
  }
}

const FUNNEL_EVENTS = ['verify_sheet_tap', 'verify_sheet_shown', 'verify_sheet_verify_now'] as const

export async function loadVerifyFunnel(nowMs: number): Promise<{ today: VerifyFunnel; last7: VerifyFunnel } | null> {
  const admin = createAdminClient()
  if (!admin) return null
  try {
    const since = new Date(dropoffSince('last7', nowMs)).toISOString()
    const [events, tutors] = await Promise.all([
      pageAll<{ id: number; user_id: string; event: string; created_at: string }>((from, to) =>
        admin.from('user_activity_log').select('id, user_id, event, created_at').in('event', [...FUNNEL_EVENTS]).gte('created_at', since).order('id').range(from, to),
      ),
      storedTutorStops(),
    ])
    const counted = new Set(tutors.map((t) => t.id))
    const real = events.filter((e) => counted.has(e.user_id))
    const ids = [...new Set(real.map((e) => e.user_id))]
    const paidRows = ids.length
      ? await pageAllIn(ids, (part, from, to) => admin.from('tutor_profiles').select('id, verified_fee_paid_at').in('id', part).order('id').range(from, to))
      : []
    const paidAt = new Map<string, string>()
    for (const r of paidRows) if (r.verified_fee_paid_at) paidAt.set(r.id as string, r.verified_fee_paid_at as string)
    const input = real.map((e) => ({ userId: e.user_id, event: e.event as (typeof FUNNEL_EVENTS)[number], at: e.created_at }))
    return {
      today: verifyFunnel(input, paidAt, dropoffSince('today', nowMs), nowMs),
      last7: verifyFunnel(input, paidAt, dropoffSince('last7', nowMs), nowMs),
    }
  } catch {
    return null
  }
}

/**
 * PR-46 "Limit reached": paid tutors who saw the application-limit sheet →
 * opened Membership Plans from it → paid an upgrade (an approved Premium or
 * Featured payment after their first sheet). Today and the last 7 days; each
 * tutor once per step; the People rule for who counts. Counts only.
 */
export async function loadLimitFunnel(nowMs: number): Promise<{ today: LimitFunnel; last7: LimitFunnel } | null> {
  const admin = createAdminClient()
  if (!admin) return null
  try {
    const since = new Date(dropoffSince('last7', nowMs)).toISOString()
    const [events, tutors] = await Promise.all([
      pageAll<{ id: number; user_id: string; event: string; created_at: string }>((from, to) =>
        admin.from('user_activity_log').select('id, user_id, event, created_at').in('event', [...LIMIT_EVENTS]).gte('created_at', since).order('id').range(from, to),
      ),
      storedTutorStops(),
    ])
    const counted = new Set(tutors.map((t) => t.id))
    const real = events.filter((e) => counted.has(e.user_id))
    const ids = [...new Set(real.map((e) => e.user_id))]
    const paidRows = ids.length
      ? await pageAllIn(ids, (part, from, to) =>
          admin.from('payments').select('id, user_id, reviewed_at').in('user_id', part).eq('status', 'approved').in('plan_code', ['premium', 'featured']).gte('reviewed_at', since).order('id').range(from, to),
        )
      : []
    const upgradesAt = new Map<string, string[]>()
    for (const r of paidRows) {
      if (!r.reviewed_at) continue
      const id = r.user_id as string
      upgradesAt.set(id, [...(upgradesAt.get(id) ?? []), r.reviewed_at as string])
    }
    const input = real.map((e) => ({ userId: e.user_id, event: e.event as (typeof LIMIT_EVENTS)[number], at: e.created_at }))
    return {
      today: limitFunnel(input, upgradesAt, dropoffSince('today', nowMs), nowMs),
      last7: limitFunnel(input, upgradesAt, dropoffSince('last7', nowMs), nowMs),
    }
  } catch {
    return null
  }
}
