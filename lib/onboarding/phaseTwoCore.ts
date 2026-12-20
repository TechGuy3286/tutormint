// lib/onboarding/phaseTwoCore.ts — PR-35 B.6. PURE (scripts/test-pr35.ts).
//
// The Phase 2 card's words and links: "Complete your profile: X%" and each
// item's button opening that one step alone (?only=1 — the flow returns to the
// dashboard after it). The items are lib/profileRequired phaseTwoItems.

/** "Complete your profile: 75%" */
export function phaseTwoTitle(percent: number): string {
  return `Complete your profile: ${Math.max(0, Math.min(100, Math.floor(percent)))}%`
}

/** The one step, alone. The level screen is the subjects step. */
export function phaseTwoHref(step: string): string {
  const s = step === 'level' ? 'subjects' : step
  return `/tutor/complete-profile?step=${encodeURIComponent(s)}&only=1`
}

/** Shown only to a tutor who has paid the fee, below 100%. */
export function showPhaseTwo(feePaid: boolean, percent: number, items: number): boolean {
  return feePaid && percent < 100 && items > 0
}
