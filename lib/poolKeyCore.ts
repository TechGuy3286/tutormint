// lib/poolKeyCore.ts
//
// PR-46 (pure, client-safe): WHICH allowance a tutor's applications and
// number views are counted against (the shared pool, lib/pool.ts) — the
// Owner's rule:
//   * Basic — 10 in total, ONE TIME, given with the Verification Fee. Key
//     'basic' (one counter row per tutor, never reset).
//   * Premium / Featured — the allowance belongs to each PAID subscription
//     period. Key 'sub:<subscription id>'; a renewal is a new subscription row,
//     so a new key that starts at 0 (unused applications do not roll over).
// Parents keep the calendar month (job posts): currentPeriod() in
// lib/entitlements. Migration 266 gives a new key its starting figure from
// what was already used (no stored usage is changed).

export const BASIC_POOL_KEY = 'basic'

/** The tutor's pool key for the plan in force, or null when there is none. */
export function tutorPoolKey(plan: string | null | undefined, subscriptionId: string | null | undefined): string | null {
  if (plan === 'basic') return BASIC_POOL_KEY
  if ((plan === 'premium' || plan === 'featured') && subscriptionId) return `sub:${subscriptionId}`
  return null
}

/** A monthly key ("2026-12") — the old rule, now parents only. */
export function isMonthKey(period: string): boolean {
  return /^\d{4}-\d{2}$/.test(period)
}

/** Does this allowance ever renew by itself? Never for a tutor (PR-46). */
export function poolRenewsMonthly(audience: 'tutor' | 'parent' | null): boolean {
  return audience === 'parent'
}
