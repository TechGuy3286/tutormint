// lib/planFeaturesCore.ts
//
// The plan-card lines, from the `plans` rows (pure, client-safe). Moved out
// of components/PackagesTable.tsx in PR-46 so Membership Plans (the source of
// truth for plan features) and the "limit" sheet name the same benefits from
// the same data — the sheet shows the next plan's first lines, never an amount.
//
// THE DELTA MODEL (owner PR13 §1.4/§1.5). The free card lists its own
// features; every paid card leads with "Everything in <free>, plus:" and lists
// ONLY what it adds over the free tier, computed from the columns.
//
// PR-46 (Owner's rule): Basic's 10 applications are ONE TIME (given with the
// Verification Fee, never monthly); Premium's and Featured's come with each
// paid 30-day plan and renew only when the plan is paid again.

import { FEATURED_HIRE_LINE, FREE_HIRE_LINE } from '@/lib/parentHireCore'

export type PlanRow = {
  code: string
  name: string
  price_pkr: number
  monthly_quota: number
  displayed_quota: string | null
  can_view_contact: boolean
  can_whatsapp: boolean
  can_initiate_message: boolean
  can_hire: boolean
  can_see_viewer_identity: boolean
  search_rank: number
  badges: string[] | null
  tag_label: string | null
}

// A comparable feature. `level` is a magnitude read from the plan row; a paid
// plan lists a feature when its level exceeds the free plan's.
type Feature = { label: (p: PlanRow) => string; level: (p: PlanRow) => number }

export const quotaLabel = (p: PlanRow) => p.displayed_quota ?? String(p.monthly_quota)
export const isUnlimitedPlan = (p: PlanRow) => (p.displayed_quota ?? '').toLowerCase() === 'unlimited'

// The order here IS the order the paid cards render (Premium keeps 1-4, 6, 7;
// Featured all eight — PR55). The applications line belongs to the plan's own
// 30 days (PR-46): "for your plan".
export const TUTOR_FEATURES: Feature[] = [
  { label: (p) => (isUnlimitedPlan(p) ? 'Unlimited applications' : `${quotaLabel(p)} applications for your plan`), level: (p) => p.monthly_quota },
  { label: (p) => (p.code === 'premium' ? 'See parent phone & email — 100' : 'See parent phone & email — unlimited'), level: (p) => (p.can_view_contact ? 1 : 0) },
  { label: (p) => (p.code === 'premium' ? 'WhatsApp parents with one tap — 100' : 'WhatsApp parents with one tap'), level: (p) => (p.can_whatsapp ? 1 : 0) },
  { label: () => 'See who viewed your profile', level: (p) => (p.can_see_viewer_identity ? 1 : 0) },
  { label: () => 'Top of search results', level: (p) => (p.search_rank >= 3 ? 3 : 0) },
  { label: (p) => (p.code === 'premium' ? '100 hiring & demo requests' : isUnlimitedPlan(p) ? 'Unlimited hiring & demo requests' : `Incoming hiring & demo requests — ${quotaLabel(p)} a month`), level: (p) => p.monthly_quota },
  { label: () => 'Matched tuitions on your email', level: (p) => (p.can_view_contact ? 1 : 0) },
  { label: () => 'Matched tuitions on your WhatsApp', level: (p) => (p.search_rank >= 3 ? 3 : 0) },
]

export const PARENT_FEATURES: Feature[] = [
  { label: (p) => (isUnlimitedPlan(p) ? 'Unlimited tuition posts' : `Post ${quotaLabel(p)} tuitions a month`), level: (p) => p.monthly_quota },
  { label: () => 'Message any tutor', level: (p) => (p.can_initiate_message ? 1 : 0) },
  { label: () => 'See tutor phone & WhatsApp', level: (p) => (p.can_view_contact ? 1 : 0) },
  { label: () => 'WhatsApp tutors with one tap', level: (p) => (p.can_whatsapp ? 1 : 0) },
  { label: () => FEATURED_HIRE_LINE, level: (p) => (p.can_hire ? 1 : 0) },
  { label: () => 'Your jobs shown first', level: (p) => (p.search_rank >= 3 ? 3 : 0) },
]

/** The tutor free (Basic) card — a FIXED list (owner PR14 §4.1). PR-46: the
 *  applications are one time, given with the Verification Fee. The incoming
 *  request limit is a separate monthly limit and keeps its wording. */
export function tutorFreeRows(p: PlanRow): string[] {
  return [
    'Browse tuitions',
    `Apply to ${quotaLabel(p)} tuitions — one time, with the Verification Fee`,
    // PR91: one shared pool — viewing a number spends one application.
    'View Contact Number = 1 Apply',
    'Message parents in the app',
    `See parent phone & email — ${quotaLabel(p)}`,
    'Download your CV',
    `Incoming hiring & demo requests — ${quotaLabel(p)} a month`,
  ]
}

export const PARENT_BASE = ['Browse tutors', 'Request a demo', FREE_HIRE_LINE]

/** A card's lines: the free card its own list, a paid card its additions. */
export function planRows(p: PlanRow, audience: 'tutor' | 'parent', free: PlanRow | null): string[] {
  const features = audience === 'tutor' ? TUTOR_FEATURES : PARENT_FEATURES
  const isFree = p.price_pkr === 0
  if (isFree && audience === 'tutor') return tutorFreeRows(p)
  if (isFree || !free) return [...PARENT_BASE, ...features.filter((f) => f.level(p) > 0).map((f) => f.label(p))]
  return features.filter((f) => f.level(p) > f.level(free)).map((f) => f.label(p))
}

/** The limit sheet's 2–3 benefit lines for the plan offered: the plan card's
 *  own first lines, with no amount in any of them. */
export function offerBenefitLines(offered: PlanRow, free: PlanRow | null, max = 3): string[] {
  return planRows(offered, 'tutor', free)
    .filter((l) => !/\bRs\.?\s*\d/i.test(l))
    .slice(0, Math.max(2, Math.min(3, max)))
}

/** The footnote under the tutor cards (PR-46: when applications renew). */
export const TUTOR_PLANS_FOOTNOTE =
  '*Premium and Featured run for 30 days from the day you’re verified and your profile is complete. Their applications come with each paid plan and renew only when you pay for the plan again — unused applications do not carry over. Basic’s 10 applications are one time, given with the Verification Fee. Non-refundable.'
