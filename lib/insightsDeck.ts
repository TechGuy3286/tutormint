import 'server-only'

// lib/insightsDeck.ts — PR-43 on Admin → Insights → "Tuition deck" (Owner,
// Partner, the Insights grant), today and the last 7 days (Pakistan days):
//   • decks shown and closed, cards swiped right / left; PR-45: decks closed
//     without any swipe (count and % of shown) — the deck now opens per visit;
//   • unpaid tutors: swiped right → saw the verify sheet → paid within 24 h;
//   • paid tutors: applications sent from the deck; reached the monthly
//     limit → then bought a higher plan;
//   • parents' side: applications per tuition per day (average and highest)
//     in the window and in the 7 days before the deck started, to see whether
//     parents get flooded.
// Members count by the People rule (the stored People list). Counts only — no
// names, numbers or amounts.

import { createAdminClient } from '@/lib/supabase/admin'
import { pageAll, pageAllIn } from '@/lib/pageAll'
import { peopleList } from '@/lib/adminSummaryCore'
import { dropoffSince } from '@/lib/onboardingDropoffCore'
import { pkDayKey } from '@/lib/datetime'
import { applicationsPerTuitionDay, deckFunnel, DECK_EVENTS, type DeckEvent, type DeckFunnel, type FloodStat } from '@/lib/tuitionDeckCore'

const DAY_MS = 86_400_000

export type DeckReport = {
  today: DeckFunnel
  last7: DeckFunnel
  flood: { today: FloodStat; last7: FloodStat; before: FloodStat | null; startedOn: string | null }
}

async function countedTutors(admin: NonNullable<ReturnType<typeof createAdminClient>>): Promise<Set<string>> {
  const rows = await pageAll<{ member_id: string }>((from, to) =>
    admin.from('admin_list_rows').select('member_id').eq('list', peopleList('tutor')).eq('tags->>excluded', 'false').order('member_id').range(from, to),
  )
  return new Set(rows.map((r) => r.member_id))
}

export async function loadDeckReport(nowMs: number): Promise<DeckReport | null> {
  const admin = createAdminClient()
  if (!admin) return null
  try {
    const since7 = dropoffSince('last7', nowMs)
    const [events, counted, first] = await Promise.all([
      pageAll<{ id: number; user_id: string; event: string; created_at: string; meta: Record<string, unknown> | null }>((from, to) =>
        admin
          .from('user_activity_log')
          .select('id, user_id, event, created_at, meta')
          .in('event', [...DECK_EVENTS])
          .gte('created_at', new Date(since7).toISOString())
          .order('id')
          .range(from, to),
      ),
      countedTutors(admin),
      admin.from('user_activity_log').select('created_at').eq('event', 'deck_shown').order('created_at', { ascending: true }).limit(1).maybeSingle(),
    ])
    const real = events.filter((e) => counted.has(e.user_id))
    const ids = [...new Set(real.map((e) => e.user_id))]
    const [paidRows, plans] = ids.length
      ? await Promise.all([
          pageAllIn(ids, (part, from, to) => admin.from('tutor_profiles').select('id, verified_fee_paid_at').in('id', part).order('id').range(from, to)),
          pageAllIn(ids, (part, from, to) =>
            admin
              .from('payments')
              .select('id, user_id, reviewed_at, updated_at')
              .in('user_id', part)
              .neq('plan_code', 'verified')
              .eq('status', 'approved')
              .order('id')
              .range(from, to),
          ),
        ])
      : [[], []]
    const feePaidAt = new Map<string, string>()
    for (const r of paidRows) if (r.verified_fee_paid_at) feePaidAt.set(r.id as string, r.verified_fee_paid_at as string)
    const upgradesAt = new Map<string, string[]>()
    for (const p of plans) {
      const k = p.user_id as string
      upgradesAt.set(k, [...(upgradesAt.get(k) ?? []), String(p.reviewed_at ?? p.updated_at)])
    }
    const rows = real.map((e) => ({
      userId: e.user_id,
      event: e.event as DeckEvent,
      at: e.created_at,
      paid: typeof e.meta?.paid === 'boolean' ? (e.meta.paid as boolean) : null,
    }))

    // Parents' side: applications per tuition per Pakistan day.
    const startedMs = first.data?.created_at ? Date.parse(first.data.created_at as string) : null
    const beforeFrom = startedMs !== null ? startedMs - 7 * DAY_MS : null
    const appsFrom = Math.min(since7, beforeFrom ?? since7)
    const apps = await pageAll<{ id: string; job_id: string; created_at: string }>((from, to) =>
      admin.from('applications').select('id, job_id, created_at').gte('created_at', new Date(appsFrom).toISOString()).order('id').range(from, to),
    )
    const within = (a: number, b: number) =>
      apps
        .filter((x) => {
          const t = Date.parse(x.created_at)
          return t >= a && t < b
        })
        .map((x) => ({ jobId: x.job_id, day: pkDayKey(x.created_at) }))
    return {
      today: deckFunnel(rows, feePaidAt, upgradesAt, dropoffSince('today', nowMs), nowMs),
      last7: deckFunnel(rows, feePaidAt, upgradesAt, since7, nowMs),
      flood: {
        today: applicationsPerTuitionDay(within(dropoffSince('today', nowMs), nowMs + 1)),
        last7: applicationsPerTuitionDay(within(since7, nowMs + 1)),
        before: startedMs !== null && beforeFrom !== null ? applicationsPerTuitionDay(within(beforeFrom, startedMs)) : null,
        startedOn: startedMs !== null ? pkDayKey(startedMs) : null,
      },
    }
  } catch {
    return null
  }
}
