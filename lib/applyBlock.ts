// lib/applyBlock.ts
//
// WHY Apply is inactive (owner, 5 Oct 2026). Wherever the Apply button is
// disabled — Browse cards, the tuition page, the dashboard lists — one small
// line under it gives the actual reason. The decision is this ONE pure
// function, so the card, the page and the API windows cannot disagree, and the
// order is fixed: when several reasons apply only the FIRST shows.
//
//   1. applied   — "You applied on <date>"
//   2. doc       — a staff rejection paused the badge: re-upload to apply again
//   3. closed    — the tuition is paused / closed / hired
//
// PR-46: the application LIMIT is no longer a block. At the limit Apply stays
// in its normal colour and stays tappable; the tap opens the limit sheet (the
// server's tutor_apply_quota gate), and Browse / the city pages show one
// banner at the top instead of a grey line under every card.
//
// The SERVER still enforces every rule (/api/applications re-checks all of
// them); this only explains the disabled button. Pure, client-safe.

export type ApplyBlock =
  | { kind: 'applied'; appliedAt: string | null }
  | { kind: 'doc'; href: string }
  | { kind: 'closed' }

export type ApplyBlockFacts = {
  /** When this tutor applied to THIS job (ISO), or null/undefined if never. */
  appliedAt?: string | null
  /** Already applied but the date is unknown (older callers) — still "applied". */
  applied?: boolean
  /** Kept for callers; the limit no longer blocks Apply (PR-46). */
  hasPlan?: boolean
  quotaLeft?: number
  quota?: number
  unlimitedDisplay?: boolean
  docRejected: boolean
  reuploadHref?: string | null
  jobStatus: string | null | undefined
}

export function applyBlockFor(f: ApplyBlockFacts): ApplyBlock | null {
  if (f.appliedAt || f.applied) return { kind: 'applied', appliedAt: f.appliedAt ?? null }
  if (f.docRejected) return { kind: 'doc', href: f.reuploadHref || '/tutor/dashboard/settings#identity' }
  if (f.jobStatus && f.jobStatus !== 'open') return { kind: 'closed' }
  return null
}
