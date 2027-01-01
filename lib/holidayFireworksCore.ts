// PURE. PR-50 (owner, 1 Jan 2027): light New Year fireworks, mixed with the
// PR-41 holiday snowfall.
//
// Small, soft bursts — about one every 4–5 seconds at a random place in the
// upper half of the screen, 20–30 tiny sparks each, faded out within ~1.5 s —
// in gold, mint, brand red and white, semi-transparent, no sound. They play in
// the snow's own layer and animation loop (components/snow/holidaySnowEngine),
// from deploy until 2 January 2027 23:59 Pakistan time, then never again (a
// code-level end date — the snow keeps its own yearly 15 Dec – 2 Jan window).
// The Owner's switch "Holiday fireworks" (Settings → Tuition postings →
// Seasonal; app_settings 'seasonal.fireworks', no row = On) turns them off.
// Same places as the snow, and also never on /account/documents or a payment
// result page; never for prefers-reduced-motion or Save-Data.
//
// No imports except the snow's rules: scripts/test-pr50.ts tests every rule here.

import { snowExcludedPath } from './holidaySnowCore'

/** The app_settings key ('on' / 'off'). No row = On. */
export const FIREWORKS_KEY = 'seasonal.fireworks'

/** The first instant with NO fireworks: 3 Jan 2027 00:00 Pakistan time
 *  (= 2 Jan 2027 19:00 UTC). Everything before it, from deploy, may show them. */
export const FIREWORKS_END_MS = Date.UTC(2027, 0, 2, 19, 0, 0)

/** Seconds between bursts: 4 to 5. */
export const BURST_EVERY_MIN_S = 4
export const BURST_EVERY_MAX_S = 5
/** Sparks in one burst: 20 to 30. */
export const SPARKS_MIN = 20
export const SPARKS_MAX = 30
/** A spark is gone (opacity 0) this many seconds after its burst. */
export const SPARK_LIFE_S = 1.5
/** Brightest a spark ever is — semi-transparent, so text stays readable. */
export const SPARK_MAX_OPACITY = 0.7

/** Gold #F59E0B, mint #9AE899, brand red #C20202, white — the same values as
 *  lib/brand.ts (gold, mint, red), written as rgb() so no raw hex sits in
 *  components/. scripts/test-pr50.ts checks they match lib/brand.ts. */
export const SPARK_COLOURS: readonly string[] = ['rgb(245 158 11)', 'rgb(154 232 153)', 'rgb(194 2 2)', 'rgb(255 255 255)']

/** 'on' / 'off' as stored; anything else (no row, a typo) is the default On. */
export function parseFireworks(value: string | null | undefined): boolean {
  return (value ?? '').trim().toLowerCase() !== 'off'
}

/** Until 2 Jan 2027 23:59:59 Pakistan time; never after. */
export function isFireworksTime(nowMs: number): boolean {
  return nowMs < FIREWORKS_END_MS
}

/** Where the snow never falls (sign-in, sign-up, OTP, password reset,
 *  onboarding, /admin, /pay* — the payment result page /pay/return and the
 *  receipt page /pay/manual included — and /paypro*), plus the document upload
 *  screen. */
export const FIREWORKS_EXTRA_EXCLUDED: readonly string[] = ['/account/documents']

export function fireworksExcludedPath(pathname: string | null | undefined): boolean {
  if (snowExcludedPath(pathname)) return true
  const p = (pathname ?? '/').split(/[?#]/)[0].replace(/\/+$/, '') || '/'
  return FIREWORKS_EXTRA_EXCLUDED.some((x) => p === x || p.startsWith(`${x}/`))
}

/** Everything the browser decides before it asks the server. */
export function fireworksMayRun(p: {
  pathname: string | null | undefined
  nowMs: number
  reducedMotion: boolean
  saveData: boolean
}): boolean {
  return !p.reducedMotion && !p.saveData && isFireworksTime(p.nowMs) && !fireworksExcludedPath(p.pathname)
}

/** Seconds until the next burst: 4–5. */
export function nextBurstIn(rand: () => number): number {
  return BURST_EVERY_MIN_S + rand() * (BURST_EVERY_MAX_S - BURST_EVERY_MIN_S)
}

export type Spark = {
  /** burst centre */
  cx: number
  cy: number
  /** direction and speed (px/s) */
  vx: number
  vy: number
  size: number
  colour: string
  /** seconds since the burst */
  age: number
}

/** One burst: 20–30 sparks from one random point in the upper half (kept off
 *  the very top and edges so a burst is seen whole). */
export function makeBurst(rand: () => number, width: number, height: number): Spark[] {
  const n = SPARKS_MIN + Math.floor(rand() * (SPARKS_MAX - SPARKS_MIN + 1))
  const cx = width * (0.15 + rand() * 0.7)
  const cy = height * (0.08 + rand() * 0.37)
  const colour = SPARK_COLOURS[Math.floor(rand() * SPARK_COLOURS.length)]
  const second = SPARK_COLOURS[Math.floor(rand() * SPARK_COLOURS.length)]
  const out: Spark[] = []
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rand() * 0.3
    const speed = 45 + rand() * 45
    out.push({ cx, cy, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, size: 2 + rand() * 1.5, colour: i % 3 === 0 ? second : colour, age: 0 })
  }
  return out
}

/** Where a spark is after `age` seconds: flying out, slowing, drooping a little. */
export function sparkPos(s: Spark): { x: number; y: number } {
  const t = s.age
  // Slows down (drag) and falls slightly (gravity) — a soft burst, not a shot.
  const k = (1 - Math.exp(-2.2 * t)) / 2.2
  return { x: s.cx + s.vx * k, y: s.cy + s.vy * k + 18 * t * t }
}

/** Opacity over its life: a quick rise, then a fade to 0 by SPARK_LIFE_S. */
export function sparkOpacity(age: number): number {
  if (age <= 0 || age >= SPARK_LIFE_S) return 0
  const rise = Math.min(1, age / 0.12)
  const fall = 1 - age / SPARK_LIFE_S
  return SPARK_MAX_OPACITY * rise * fall
}
