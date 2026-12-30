// lib/tuitionDeckCore.ts
//
// PR-43 Part A: the daily tuition swipe deck (signed-in tutors, dashboard
// only). Pure rules — no server imports — shared by the loader
// (lib/tuitionDeck), the API (/api/tutor/deck), the deck component and
// test:pr43.
//
//   • Shown once a Pakistan day, the first time a signed-in tutor opens their
//     dashboard; never to a locked (paused for documents) or suspended account,
//     a parent or staff, and never with 0 matching open tuitions. Closing it
//     (X, Done or "Go to dashboard") hides it until the next day.
//   • Only GOOD matches: the shared teaser rule (lib/tutorTeasers matchingJobs:
//     a subject in common, same city or online, the gender preference), never
//     padded to 10 with weaker tuitions. Best first: the tutor's own area, then
//     their city (then online elsewhere), then more subjects in common, then
//     newest. At most 10 cards.
//   • N in "[N] tuitions are waiting for you" is the real count of open
//     matching tuitions the tutor has not applied to or skipped — never more.
//   • A skipped tuition never comes back in the deck (it stays in Browse).
//   • No amount anywhere: the limit offer names the plan only.

import type { Gate } from '@/lib/gate'

export const DECK_MAX_CARDS = 10

/** One card, already in words — the browser draws it, nothing to work out. */
export type DeckCard = {
  id: string
  title: string
  place: string
  mode: string | null
  fee: string | null
  subjects: { shown: string[]; more: number }
  postedAt: string
  href: string
  reasons: string[]
}

export type DeckData = {
  total: number
  cards: DeckCard[]
  paid: boolean
  /** PR-42 group, documents not uploaded: the first card asks for the CNIC. */
  cnicCard: { href: string } | null
  /** Unpaid only: the "Verify your account to apply" gate (no amount, no plan). */
  verifyGate: Gate | null
}

export type DeckCandidate = {
  id: string
  /** 0 = the tutor's own area, 1 = their city, 2 = elsewhere (online). */
  rank: 0 | 1 | 2
  /** How many of the tutor's subjects the tuition asks for. */
  subjectsInCommon: number
  createdAt: string
  online: boolean
}

/** Should the deck open today? Every reason it must not, in one place. */
export function deckShouldShow(f: {
  role: string | null | undefined
  isStaff: boolean
  docsLocked: boolean
  suspended: boolean
  shownToday: boolean
  matching: number
}): boolean {
  if (f.role !== 'tutor' || f.isStaff) return false
  if (f.docsLocked || f.suspended) return false
  if (f.shownToday) return false
  return f.matching > 0
}

/** The deck's cards: matches only, applied / skipped ones out, best first,
 *  at most 10. `total` = every remaining match (the header's N). */
export function pickDeck(
  matches: readonly DeckCandidate[],
  applied: ReadonlySet<string>,
  skipped: ReadonlySet<string>,
  max = DECK_MAX_CARDS,
): { total: number; cards: DeckCandidate[] } {
  const left = matches.filter((m) => !applied.has(m.id) && !skipped.has(m.id))
  const sorted = [...left].sort(
    (a, b) =>
      a.rank - b.rank ||
      b.subjectsInCommon - a.subjectsInCommon ||
      (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1),
  )
  return { total: left.length, cards: sorted.slice(0, Math.max(0, max)) }
}

/** Why it matches, in the tutor's words ("Your area", "Your subject"). */
export function deckReasons(c: Pick<DeckCandidate, 'rank' | 'subjectsInCommon' | 'online'>): string[] {
  const out: string[] = []
  if (c.rank === 0) out.push('Your area')
  else if (c.rank === 1) out.push('Your city')
  else if (c.online) out.push('Online')
  if (c.subjectsInCommon > 1) out.push('Your subjects')
  else if (c.subjectsInCommon === 1) out.push('Your subject')
  return out
}

/** "[N] tuitions are waiting for you" — N is never inflated. */
export function deckTitle(n: number): string {
  const k = Math.max(0, Math.floor(n))
  return `${k} ${k === 1 ? 'tuition is' : 'tuitions are'} waiting for you`
}

export const DECK_SKIP = 'Skip'
export const DECK_APPLY = 'Apply'
export const DECK_APPLIED = 'Applied ✓'
export const DECK_SEE_ALL = 'See all tuitions'
export const DECK_DONE = 'Done'
export const DECK_GO_DASHBOARD = 'Go to dashboard'
export const DECK_FEATURED_LIMIT = 'You have used all your applications for this month.'
export const DECK_CNIC_TITLE = 'Upload your CNIC to keep your account active'
export const DECK_CNIC_BUTTON = 'Upload now'
/** Browse opens on the tutor's own city + areas when signed in (PR71). */
export const DECK_SEE_ALL_HREF = '/browse/tuitions'

/** A swipe far enough sideways is a decision; a short one springs back. */
export const SWIPE_THRESHOLD_PX = 90
export type DeckAction = 'apply' | 'skip'
export function swipeAction(dx: number, threshold = SWIPE_THRESHOLD_PX): DeckAction | null {
  if (dx >= threshold) return 'apply'
  if (dx <= -threshold) return 'skip'
  return null
}
/** Arrow keys on desktop: → apply, ← skip. */
export function keyAction(key: string): DeckAction | null {
  if (key === 'ArrowRight') return 'apply'
  if (key === 'ArrowLeft') return 'skip'
  return null
}

/** What the deck shows when the monthly limit is reached (from the server's
 *  quota gate): the next package by NAME, never an amount — Basic → Premium,
 *  Premium → Featured; a Featured tutor gets the plain line, no upsell. */
export type LimitView =
  | { kind: 'offer'; title: string; body: string; cta: string; href: string; paused: boolean }
  | { kind: 'featured'; title: string }
export function limitView(
  gate: { kind: string; title: string; body: string; href: string; ctaLabel: string; actionable: boolean; plan?: { code: string; name: string } | null },
  paused: boolean,
): LimitView {
  if (!gate.plan || !gate.actionable) return { kind: 'featured', title: DECK_FEATURED_LIMIT }
  return { kind: 'offer', title: gate.title, body: stripAmounts(gate.body), cta: gate.ctaLabel, href: gate.href, paused }
}
/** Belt and braces: no "Rs 1,000" ever reaches the deck. */
export function stripAmounts(text: string): string {
  return text.replace(/\s*(?:Rs\.?|PKR)\s*[\d,]+(?:\s*\/\s*month)?/gi, '').replace(/\s{2,}/g, ' ').trim()
}

// ------------------------------------------------------------ tracking -----

/** The deck events (user_activity_log, counts only — ids, no text). */
export const DECK_EVENTS = ['deck_shown', 'deck_closed', 'deck_swipe_apply', 'deck_swipe_skip', 'deck_sheet', 'deck_applied', 'deck_limit'] as const
export type DeckEvent = (typeof DECK_EVENTS)[number]

export type DeckEventRow = { userId: string; event: DeckEvent; at: string; paid: boolean | null }

export type DeckFunnel = {
  shown: number
  closed: number
  swipedRight: number
  swipedLeft: number
  /** Unpaid tutors (each once): swiped right → saw the sheet → paid within 24 h. */
  unpaidRight: number
  unpaidSheet: number
  unpaidPaid24h: number
  /** Applications sent from the deck by paid tutors. */
  paidApplies: number
  /** Paid tutors who hit the monthly limit in the deck → bought a higher plan after it. */
  limitReached: number
  upgraded: number
}

const DAY_MS = 86_400_000

export function deckFunnel(
  events: readonly DeckEventRow[],
  feePaidAt: ReadonlyMap<string, string>,
  /** Approved Premium / Featured purchases (tutor id → approval times). */
  upgradesAt: ReadonlyMap<string, readonly string[]>,
  sinceMs: number,
  nowMs: number,
): DeckFunnel {
  const inWin = events.filter((e) => {
    const t = Date.parse(e.at)
    return t >= sinceMs && t <= nowMs
  })
  const count = (ev: DeckEvent) => inWin.filter((e) => e.event === ev).length
  const people = (ev: DeckEvent, paid?: boolean) =>
    new Set(inWin.filter((e) => e.event === ev && (paid === undefined || e.paid === paid)).map((e) => e.userId))
  const firstAt = (ev: DeckEvent, paid?: boolean) => {
    const m = new Map<string, number>()
    for (const e of inWin)
      if (e.event === ev && (paid === undefined || e.paid === paid)) {
        const t = Date.parse(e.at)
        if (!m.has(e.userId) || t < (m.get(e.userId) as number)) m.set(e.userId, t)
      }
    return m
  }
  let unpaidPaid24h = 0
  for (const [id, t] of firstAt('deck_sheet')) {
    const p = feePaidAt.get(id)
    const pt = p ? Date.parse(p) : NaN
    if (Number.isFinite(pt) && pt >= t && pt <= t + DAY_MS) unpaidPaid24h++
  }
  let upgraded = 0
  for (const [id, t] of firstAt('deck_limit')) if ((upgradesAt.get(id) ?? []).some((u) => Date.parse(u) >= t)) upgraded++
  return {
    shown: count('deck_shown'),
    closed: count('deck_closed'),
    swipedRight: count('deck_swipe_apply'),
    swipedLeft: count('deck_swipe_skip'),
    unpaidRight: people('deck_swipe_apply', false).size,
    unpaidSheet: people('deck_sheet').size,
    unpaidPaid24h,
    paidApplies: count('deck_applied'),
    limitReached: people('deck_limit').size,
    upgraded,
  }
}

/** Parents' side: applications per tuition per Pakistan day — the average and
 *  the highest, over the tuitions that got at least one that day. */
export type FloodStat = { tuitionDays: number; applications: number; average: number; highest: number }
export function applicationsPerTuitionDay(apps: readonly { jobId: string; day: string }[]): FloodStat {
  const per = new Map<string, number>()
  for (const a of apps) {
    const k = `${a.jobId}|${a.day}`
    per.set(k, (per.get(k) ?? 0) + 1)
  }
  const n = per.size
  const total = apps.length
  return {
    tuitionDays: n,
    applications: total,
    average: n ? Math.round((total / n) * 10) / 10 : 0,
    highest: n ? Math.max(...per.values()) : 0,
  }
}
