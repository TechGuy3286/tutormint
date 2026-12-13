// lib/tuitionPauseSettingCore.ts — PURE (PR-31 Part A).
//
// The preview the Owner sees before saving "Pause open tuitions after N days":
//   lowering → "X open tuitions will pause on the next check" (open tuitions
//              due at the new number that are not due at the current one are
//              counted too — every open tuition due at N is counted);
//   raising  → "No open tuition reopens automatically" (raising never reopens
//              a paused tuition; it only gives open ones more time).
// Measured from each tuition's clock base: posted, or last reopened.

import { pauseDueAtMs, liveDaysLabel, type PauseExtension } from './tuitionStatus'

export type PausePreview = {
  direction: 'lower' | 'raise' | 'same'
  /** Open tuitions the next check would pause at the new number. */
  wouldPause: number
  message: string
}

export function previewPauseChange(
  current: number,
  next: number,
  open: readonly { clockBase: string; ext?: PauseExtension }[],
  nowMs = Date.now(),
): PausePreview {
  const wouldPause = open.filter((j) => pauseDueAtMs(j.clockBase, next, j.ext) <= nowMs).length
  if (next === current) {
    return { direction: 'same', wouldPause, message: `No change — open tuitions already pause after ${liveDaysLabel(current)}.` }
  }
  if (next > current) {
    return { direction: 'raise', wouldPause, message: 'No open tuition reopens automatically. Open tuitions get more time before they pause.' }
  }
  return {
    direction: 'lower',
    wouldPause,
    message: `${wouldPause} open ${wouldPause === 1 ? 'tuition' : 'tuitions'} will pause on the next check.`,
  }
}
