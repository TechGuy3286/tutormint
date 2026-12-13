// lib/tuitionStatus.ts
//
// The public state of a tuition detail page, as a PURE function (PR28) — so the
// route, the metadata and the guard test all read the SAME rules and cannot
// drift. A tuition's URL never 404s because of status: the page always renders
// 200 while a job with that slug exists; only its state changes. 404 is reserved
// for a slug that does not exist.
//
// Only OPEN emits JobPosting JSON-LD and is in the sitemap. A PAUSED tuition
// stays indexable for 60 days after it was paused (owner, 16 Oct 2026) but is
// out of the sitemap at once (owner, 16 Nov 2026); it shows "This tuition is no
// longer open", similar open tuitions and its city page. After 60 days a paused page, and a closed/hired page
// always, is 200 + noindex + no JobPosting + not in the sitemap.
//
// Vocabulary stays paused/closed/hired to match the DB and admin. The word
// "expired" never appears in copy.

/**
 * How long a tuition stays live: it auto-pauses this many days after it is
 * posted or last reopened. PR-31 (owner, 13 Dec 2026): the number is ONE
 * setting in the database — app_settings 'tuitions.pause_after_days', Owner
 * only, Admin → Settings → Tuition postings — read on the server by
 * lib/tuitionPauseSetting loadPauseAfterDays(). Every rule below takes it as an
 * argument, so no screen, job or label carries its own copy of the number.
 * DEFAULT_PAUSE_AFTER_DAYS is only the fallback when the row cannot be read
 * (20 days since 21 Oct 2026; 15 from 13 Oct, 7 from 8 Oct).
 */
export const DEFAULT_PAUSE_AFTER_DAYS = 20
export const PAUSE_AFTER_MIN_DAYS = 3
export const PAUSE_AFTER_MAX_DAYS = 90
/** The Owner's per-tuition "Extend by N days". */
export const EXTEND_STEP_DAYS = 7

/** A stored setting value → a valid day count (fallback: the default). */
export function parsePauseAfterDays(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\s*\d+\s*$/.test(raw) ? Number(raw) : NaN
  return Number.isInteger(n) && n >= PAUSE_AFTER_MIN_DAYS && n <= PAUSE_AFTER_MAX_DAYS ? n : DEFAULT_PAUSE_AFTER_DAYS
}

/** "20 days" — for labels. */
export function liveDaysLabel(days: number): string {
  return `${days} day${days === 1 ? '' : 's'}`
}

/** The Owner's extension on one tuition (jobs.pause_extend_days / _base). */
export type PauseExtension = { days: number | null | undefined; base: string | null | undefined } | null | undefined

/** The extra days that apply to this clock: only while the tuition's clock
 *  base still equals the base the extension was granted against — a reopen
 *  moves the clock base and so restarts the count with no extension. */
export function extensionDays(clockBaseIso: string, ext: PauseExtension): number {
  if (!ext || !ext.days || ext.days <= 0 || !ext.base) return 0
  const a = new Date(clockBaseIso).getTime()
  const b = new Date(ext.base).getTime()
  return Number.isFinite(a) && a === b ? ext.days : 0
}

/**
 * The one-time floor of the move from 7 days to 15 (owner, 13 Oct 2026; the
 * later move to 20 days never needs it — it only lengthens the clock). A
 * tuition that was live on the day of the change and whose 15 days had already
 * run out (or would within 3 days) stays live until this instant, 3 days after
 * the change, so nothing disappeared on the day. A tuition posted or resumed
 * later is always due after it, so the floor never applies again.
 */
export const LIVE_FLOOR_MS = Date.parse('2026-10-16T09:00:00Z')

const DAY_MS = 86_400_000

/**
 * The instant an OPEN tuition auto-pauses: its clock base
 * (coalesce(resumed_at, created_at)) + the setting's days (+ the Owner's
 * extension on that clock), never before LIVE_FLOOR_MS. This is the ONE
 * expression the sweep (isPauseDue), the display (pauseCountdownLabel) and
 * JobPosting validThrough all derive from, so "pauses in N days" and "what the
 * sweep writes" can never drift (PR29 §B).
 */
export function pauseDueAtMs(clockBaseIso: string, days: number, ext?: PauseExtension): number {
  return Math.max(new Date(clockBaseIso).getTime() + (days + extensionDays(clockBaseIso, ext)) * DAY_MS, LIVE_FLOOR_MS)
}

/** True once the clock has run out — exactly what the sweep pauses on. */
export function isPauseDue(clockBaseIso: string, days: number, now = Date.now(), ext?: PauseExtension): boolean {
  return pauseDueAtMs(clockBaseIso, days, ext) <= now
}

/**
 * The countdown shown to the poster on an OPEN tuition. Derived at read time
 * from the same clock the sweep uses. NEVER renders 0 or a negative number
 * (PR29 §B): under a day left — and the past-due-but-not-yet-swept window (cron
 * runs 03:00, so a tuition can be past due yet still open and taking
 * applications) — reads "pauses today"; otherwise "pauses in N days".
 */
export function pauseCountdownLabel(clockBaseIso: string, days: number, now = Date.now(), ext?: PauseExtension): string {
  const remaining = pauseDueAtMs(clockBaseIso, days, ext) - now
  if (remaining < DAY_MS) return 'pauses today'
  const n = Math.floor(remaining / DAY_MS)
  return `pauses in ${n} day${n === 1 ? '' : 's'}`
}

/**
 * A PAUSED tuition keeps its page indexable and in the sitemap for this many
 * days after it was paused (owner, 16 Oct 2026); after that it is noindex and
 * out of the sitemap. The page itself stays live forever. Mirrored by the SQL
 * function indexable_tuitions() (migration 178).
 */
export const PAUSED_INDEXABLE_DAYS = 60

/** Paused, and paused within PAUSED_INDEXABLE_DAYS. A paused row with no
 *  paused_at is treated as old (not indexable). */
export function pausedStillIndexable(status: string | null | undefined, pausedAtIso: string | null | undefined, now = Date.now()): boolean {
  if ((status ?? '').trim() !== 'paused' || !pausedAtIso) return false
  const t = new Date(pausedAtIso).getTime()
  if (Number.isNaN(t)) return false
  return now - t < PAUSED_INDEXABLE_DAYS * DAY_MS
}

export type TuitionBanner = { tone: 'gold' | 'navy' | 'green'; text: string }

export type TuitionPublicState = {
  status: string
  isOpen: boolean
  /** Applications are accepted only while open (the server is the gate). */
  acceptsApplications: boolean
  /** Open, or paused within the last 60 days. A fixture is separately noindex. */
  indexable: boolean
  /** Emit JobPosting structured data — open only. */
  emitJobPosting: boolean
  /** Eligible for the sitemap — open only (owner, 16 Nov 2026). */
  inSitemap: boolean
  /** Apply, the contact line and the contact reveal — open only. */
  showContact: boolean
  /** The plain status banner, or null when open. */
  banner: TuitionBanner | null
}

/** The paused and closed banner (owner, 16 Nov 2026). */
export const PAUSED_BANNER_TEXT = 'This tuition is no longer open'

export function tuitionPublicState(
  status: string | null | undefined,
  pausedAtIso: string | null = null,
  now = Date.now(),
): TuitionPublicState {
  const s = (status ?? '').trim() || 'open'
  const isOpen = s === 'open'
  const indexable = isOpen || pausedStillIndexable(s, pausedAtIso, now)

  const banner: TuitionBanner | null =
    s === 'paused'
      ? { tone: 'gold', text: PAUSED_BANNER_TEXT }
      : s === 'closed'
        ? { tone: 'navy', text: PAUSED_BANNER_TEXT }
        : s === 'hired'
          ? { tone: 'green', text: 'A tutor has been hired for this tuition.' }
          : null

  return {
    status: s,
    isOpen,
    acceptsApplications: isOpen,
    indexable,
    emitJobPosting: isOpen,
    // The sitemap lists OPEN tuitions only (owner, 16 Nov 2026): a paused page
    // stays indexable for 60 days but leaves the sitemap the moment it pauses.
    inSitemap: isOpen,
    showContact: isOpen,
    banner,
  }
}

/** Paused for longer than PAUSED_INDEXABLE_DAYS — its page is noindex now, so
 *  Google is told URL_DELETED (owner, 16 Nov 2026). */
export function pausedPastIndexWindow(status: string | null | undefined, pausedAtIso: string | null | undefined, now = Date.now()): boolean {
  return (status ?? '').trim() === 'paused' && !pausedStillIndexable(status, pausedAtIso, now)
}
