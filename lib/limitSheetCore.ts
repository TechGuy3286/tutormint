// lib/limitSheetCore.ts
//
// PR-46 (pure, client-safe): the application LIMIT sheet and banner.
//
// At the limit a tutor's Apply / View number stay in their normal colour and
// stay tappable everywhere; a tap opens ONE shared sheet (UpgradeSheet's limit
// variant, the same overlay rules as the verify sheet — lib/overlayRouteCore)
// that offers the next package: Basic → Premium, Premium → Featured. Featured
// at its limit only waits for its renewal. No amount anywhere here: prices are
// only on Membership Plans and the payment pages.

import { packagesHref } from '@/lib/upgradePath'

export type LimitTier = 'basic' | 'premium' | 'featured'

export type LimitSheetText = { title: string; body: string; cta: string | null }

/** The sheet's words, exactly as the Owner wrote them. */
export function limitSheetText(tier: LimitTier, quota: number, offerName: string | null): LimitSheetText {
  if (tier === 'featured' || !offerName) {
    return { title: "You've used all your applications for this plan.", body: 'They renew when your plan renews.', cta: null }
  }
  if (tier === 'premium') {
    return { title: "You've used all your Premium applications", body: `Upgrade to ${offerName} to apply to this tuition now.`, cta: `See ${offerName}` }
  }
  return { title: `You've used all your ${quota || 10} applications`, body: `Upgrade to ${offerName} to apply to this tuition now.`, cta: `See ${offerName}` }
}

/** "See Premium" / "See Featured": Membership Plans with that plan
 *  highlighted, remembering the tuition (?next=) so the payment brings the
 *  tutor back to it and the application (or the number) continues. */
export function limitPlansHref(offerCode: string, returnTo: string | null | undefined): string {
  const base = packagesHref('tutor', offerCode)
  if (!returnTo || !returnTo.startsWith('/') || returnTo.startsWith('//')) return base
  return `${base}&next=${encodeURIComponent(returnTo)}`
}

/** The one banner at the top of Browse and the city tuition pages (replaces
 *  the grey line under every card). Basic and Premium only — Featured has no
 *  plan to upgrade to. */
export const LIMIT_BANNER_TEXT = "You've used all your applications. Upgrade to keep applying."
export const LIMIT_BANNER_CTA = 'See plans'

export type ApplyLimitState = { atLimit: boolean; tier: LimitTier | null; offerCode: string | null }

/** Should the banner show for this tutor? */
export function showLimitBanner(s: ApplyLimitState | null | undefined): boolean {
  return !!s && s.atLimit && (s.tier === 'basic' || s.tier === 'premium') && !!s.offerCode
}

/** The tutor's limit state from their entitlements (server side). */
export function applyLimitState(ent: { audience: string | null; plan: string | null; quotaLeft: number; suspended?: boolean }): ApplyLimitState {
  if (ent.audience !== 'tutor' || ent.suspended || !ent.plan || ent.quotaLeft > 0) return { atLimit: false, tier: null, offerCode: null }
  const tier: LimitTier = ent.plan === 'premium' ? 'premium' : ent.plan === 'featured' ? 'featured' : 'basic'
  return { atLimit: true, tier, offerCode: tier === 'basic' ? 'premium' : tier === 'premium' ? 'featured' : null }
}

// ---------------------------------------------------------------- Insights --

/** Activity-log events of the funnel (counts only, ids + tier). */
export const LIMIT_EVENTS = ['limit_sheet_shown', 'limit_sheet_see_plans'] as const
export type LimitEvent = { userId: string; event: (typeof LIMIT_EVENTS)[number]; at: string }
export type LimitFunnel = { shown: number; plansOpened: number; paid: number }

/**
 * "Limit reached": tutors who saw the limit sheet → tapped See Premium / See
 * Featured (Membership Plans opened) → paid an upgrade (an approved Premium or
 * Featured payment after their first sheet in the window). Each tutor once.
 */
export function limitFunnel(events: LimitEvent[], upgradesAt: Map<string, string[]>, sinceMs: number, nowMs: number): LimitFunnel {
  const inWin = events.filter((e) => {
    const t = Date.parse(e.at)
    return t >= sinceMs && t <= nowMs
  })
  const firstShown = new Map<string, number>()
  const opened = new Set<string>()
  for (const e of inWin) {
    const t = Date.parse(e.at)
    if (e.event === 'limit_sheet_shown') {
      if (!firstShown.has(e.userId) || t < (firstShown.get(e.userId) as number)) firstShown.set(e.userId, t)
    } else opened.add(e.userId)
  }
  let paid = 0
  for (const [id, t] of firstShown) if ((upgradesAt.get(id) ?? []).some((u) => Date.parse(u) >= t)) paid++
  return { shown: firstShown.size, plansOpened: opened.size, paid }
}
