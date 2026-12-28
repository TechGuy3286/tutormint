// PURE. PR-41 Part A (owner, 28 Dec 2026): the holiday snowfall.
//
// A light snowfall over public pages and the member dashboards, every year
// from 15 December 00:00 to 2 January 23:59, Pakistan time, unless the Owner
// switched it Off (Admin → Settings → Tuition postings → Seasonal; default On,
// set here in code — app_settings 'seasonal.snowfall' only exists once the
// Owner changes it). It never shows under /admin (outside the site chrome), on
// sign-in / sign-up / OTP / password reset, the onboarding steps or the
// payment screens. The browser also skips it for prefers-reduced-motion and
// Save-Data, and pauses it while the tab is hidden.
//
// No imports: scripts/test-pr41.ts tests every rule here.

/** The app_settings key ('on' / 'off'). No row = On. */
export const SNOWFALL_KEY = 'seasonal.snowfall'

/** About 25–30 small flakes. */
export const SNOW_FLAKES = 28

/** Frames a second the flakes move at (battery: never the display's 60/120). */
export const SNOW_FPS = 30

/** Under every positioned control: card Apply buttons and hearts (z-10), the
 *  sticky filter bar (z-30), the bottom bars and the Messages dock (z-40), the
 *  site header (z-50) and every dialog and sheet (z-100+). */
export const SNOW_Z_INDEX = 5

/** 'on' / 'off' as stored; anything else (no row, a typo) is the default On. */
export function parseSnowfall(value: string | null | undefined): boolean {
  return (value ?? '').trim().toLowerCase() !== 'off'
}

/** The Pakistan-time month (1–12) and day of an instant. */
export function pktMonthDay(nowMs: number): { month: number; day: number } {
  // Pakistan is UTC+5 all year (no daylight saving).
  const d = new Date(nowMs + 5 * 3_600_000)
  return { month: d.getUTCMonth() + 1, day: d.getUTCDate() }
}

/** 15 Dec 00:00 – 2 Jan 23:59 Pakistan time, every year. */
export function isSnowSeason(nowMs: number): boolean {
  const { month, day } = pktMonthDay(nowMs)
  return (month === 12 && day >= 15) || (month === 1 && day <= 2)
}

/** Screens that never snow, by path prefix (the site chrome's pages; /admin
 *  has its own shell and never loads the snow at all). */
export const SNOW_EXCLUDED_PREFIXES: readonly string[] = [
  // sign-in, sign-up, OTP, password reset
  '/login',
  '/register',
  '/forgot-password',
  '/verify-phone',
  '/verify-email',
  '/account/password',
  '/auth',
  '/join',
  '/tutor/login',
  '/tutor/register',
  '/tutor/verify',
  '/tutor/claim',
  '/parent/login',
  '/parent/verify',
  // onboarding steps (incl. a Phase 2 step opened alone)
  '/tutor/onboarding',
  '/tutor/complete-profile',
  // payment screens
  '/pay',
  '/paypro',
  // and never under the admin
  '/admin',
]

export function snowExcludedPath(pathname: string | null | undefined): boolean {
  const p = (pathname ?? '/').split(/[?#]/)[0].replace(/\/+$/, '') || '/'
  return SNOW_EXCLUDED_PREFIXES.some((x) => p === x || p.startsWith(`${x}/`))
}

/** Everything the browser decides before it asks the server. */
export function snowMayRun(p: {
  pathname: string | null | undefined
  nowMs: number
  reducedMotion: boolean
  saveData: boolean
}): boolean {
  return !p.reducedMotion && !p.saveData && isSnowSeason(p.nowMs) && !snowExcludedPath(p.pathname)
}

export type Flake = { x: number; y: number; size: number; speed: number; drift: number; phase: number; opacity: number }

/** One flake at a random place: 3–7 px, slow (18–45 px/s), a slight sway. */
export function makeFlake(rand: () => number, width: number, height: number, top = false): Flake {
  return {
    x: rand() * width,
    y: top ? -10 - rand() * 40 : rand() * height,
    size: 3 + rand() * 4,
    speed: 18 + rand() * 27,
    drift: 6 + rand() * 14,
    phase: rand() * Math.PI * 2,
    opacity: 0.55 + rand() * 0.35,
  }
}

/** Move a flake on by `dt` seconds; one that leaves the bottom starts again at the top. */
export function stepFlake(f: Flake, dt: number, width: number, height: number, rand: () => number): Flake {
  const y = f.y + f.speed * dt
  if (y > height + 10) return makeFlake(rand, width, height, true)
  return { ...f, y }
}

/** Where a flake is drawn: its column plus a slow sideways sway. */
export function flakeX(f: Flake, tSec: number): number {
  return f.x + Math.sin(tSec * 0.6 + f.phase) * f.drift
}
