// lib/seasonalThemesCore.ts — PR-51 Part C (owner, 1 Jan 2027). PURE.
//
// SEASONAL THEMES (Owner only — Admin → Settings → Tuition postings →
// "Seasonal themes"). Six themes; Default (the brand colours) whenever none is
// active. Each theme: On / Off, a start and end (Pakistan time), a greeting
// strip and its effect switches. Defaults live HERE in code (no setting row is
// written until the Owner saves one — app_settings 'seasonal.themes').
//
//   Winter & New Year   15 Dec 00:00 – 2 Jan 23:59, every year
//   Ramadan, Eid ul Fitr, Eid ul Adha   no default dates (they move — the
//                       Owner enters them each year); with no dates a theme
//                       never turns on
//   Pakistan Day        23 Mar 00:00 – 23:59, every year
//   Independence Day    1 Aug 00:00 – 14 Aug 23:59, every year
//   Overlap order       Eid, Ramadan, Independence Day, Pakistan Day, Winter.
//
// What a theme changes (and nothing else): the colours of the main action
// buttons (class .tm-cta: Find Tutors/Teachers, Find Tuitions, Join free,
// Apply, Post a tuition — PR-52: two per theme, primary and secondary, the
// secondary on .tm-cta-2 = Find Tuitions; every part of the button); an optional thin greeting strip at the top
// of public pages and member dashboards (closable for the day); light effects
// (Winter: the PR-41 snow + PR-50 fireworks with their own switches and end
// dates; Eid: a soft gold sparkle; Independence Day: static flag bunting).
// Never under /admin, sign-in / sign-up / OTP / password reset, onboarding,
// /pay*, /paypro* or /account/documents.
//
// HOW IT REACHES A CACHED PAGE WITHOUT A FLASH: the page HTML never changes.
// A small stylesheet (/api/seasonal/theme, CDN-cached a few minutes) carries
// the active theme's CSS variables and rules (themeCss below); it is linked in
// the root <head>, so it applies before first paint. A tiny inline head script
// (SEASON_HEAD_SCRIPT) marks an excluded screen (data-tm-season-off), the
// Owner's preview (data-tm-preview) and a strip closed today
// (data-tm-strip-closed) before paint. Effects stay lazy (the snow gate).
//
// PR-53 (owner, 1 Jan 2027): its own Owner-only page (Admin → Seasonal
// themes). The date boxes show the real current / next run (yearlyOccurrence;
// "Repeats every year" rolls an Owner window forward); Ramadan and the Eids
// read "Off until dates are set" with the switch disabled. Every theme and the
// new Default (everyday) row pick their button colours — a preset
// (PRESET_PAIR, exact tuned values) or two custom colours made into every
// button part by deriveButton — refused when hard to read or too similar
// (pairProblem). Default (everyday) colours only the two homepage buttons
// (.tm-cta.tm-gloss) when no theme is active; at its starting value (today's
// green / navy) nothing is written, so the page is pixel-identical.
//
// No server imports: scripts/test-pr51.ts / test-pr53.ts test every rule here.

import { isFireworksTime } from './holidayFireworksCore'
import { numberSpans } from './postRedactCore'
import { PREVIEW_ATTR, PREVIEW_COOKIE, SEASON_EXCLUDED_PREFIXES, SEASON_OFF_ATTR, STRIP_CLOSED_ATTR } from './seasonScreensCore'

export { PREVIEW_ATTR, PREVIEW_COOKIE, SEASON_EXCLUDED_PREFIXES, SEASON_OFF_ATTR, STRIP_CLOSED_ATTR, seasonExcludedPath } from './seasonScreensCore'

export const THEMES_KEY = 'seasonal.themes'

export const THEME_IDS = ['winter', 'ramadan', 'eid_fitr', 'eid_adha', 'pakistan_day', 'independence_day'] as const
export type ThemeId = (typeof THEME_IDS)[number]

export const THEME_LABEL: Record<ThemeId, string> = {
  winter: 'Winter & New Year',
  ramadan: 'Ramadan',
  eid_fitr: 'Eid ul Fitr',
  eid_adha: 'Eid ul Adha',
  pakistan_day: 'Pakistan Day',
  independence_day: 'Independence Day',
}

/** When two themes overlap, the first here wins. */
export const THEME_PRIORITY: readonly ThemeId[] = ['eid_fitr', 'eid_adha', 'ramadan', 'independence_day', 'pakistan_day', 'winter']

export const isThemeId = (v: unknown): v is ThemeId => typeof v === 'string' && (THEME_IDS as readonly string[]).includes(v)

// -------------------------------------------------------------------- dates

/** [month 1–12, day, hour, minute] in Pakistan time. */
export type MonthDayTime = readonly [number, number, number, number]
/** A yearly window, inclusive to the minute (may cross the new year). */
export type Yearly = { from: MonthDayTime; to: MonthDayTime }

export const DEFAULT_YEARLY: Partial<Record<ThemeId, Yearly>> = {
  winter: { from: [12, 15, 0, 0], to: [1, 2, 23, 59] },
  pakistan_day: { from: [3, 23, 0, 0], to: [3, 23, 23, 59] },
  independence_day: { from: [8, 1, 0, 0], to: [8, 14, 23, 59] },
}

/** An Owner-entered window: 'YYYY-MM-DDTHH:mm' Pakistan time, the end minute included. */
export type ThemeWindow = { start: string; end: string }

const PK_OFFSET_MS = 5 * 3_600_000
const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/

/** 'YYYY-MM-DDTHH:mm' (Pakistan time) → the instant; null when not a real time. */
export function pktLocalToMs(local: string | null | undefined): number | null {
  const m = LOCAL_RE.exec(String(local ?? '').trim())
  if (!m) return null
  const [y, mo, d, h, mi] = m.slice(1).map(Number)
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null
  const ms = Date.UTC(y, mo - 1, d, h, mi) - PK_OFFSET_MS
  // Reject 31 Feb and the like (Date.UTC rolls them over).
  const back = new Date(ms + PK_OFFSET_MS)
  if (back.getUTCDate() !== d || back.getUTCMonth() !== mo - 1) return null
  return ms
}

/** An instant → 'YYYY-MM-DDTHH:mm' in Pakistan time. */
export function msToPktLocal(ms: number): string {
  return new Date(ms + PK_OFFSET_MS).toISOString().slice(0, 16)
}

/** Minute-of-year key in Pakistan time (month-major, so a window can wrap). */
function yearKey(month: number, day: number, hour: number, minute: number): number {
  return ((month * 32 + day) * 24 + hour) * 60 + minute
}

export function yearlyActive(y: Yearly, nowMs: number): boolean {
  const d = new Date(nowMs + PK_OFFSET_MS)
  const cur = yearKey(d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes())
  const from = yearKey(...y.from)
  const to = yearKey(...y.to)
  return from <= to ? cur >= from && cur <= to : cur >= from || cur <= to
}

/** An Owner window: from its start minute through the whole end minute. */
export function windowActive(w: ThemeWindow | null | undefined, nowMs: number): boolean {
  if (!w) return false
  const s = pktLocalToMs(w.start)
  const e = pktLocalToMs(w.end)
  if (s == null || e == null || e < s) return false
  return nowMs >= s && nowMs < e + 60_000
}

// -------------------------------------------------------------- the setting

export const STRIP_ICONS = ['none', 'snowflake', 'crescent', 'star', 'sparkle', 'flag'] as const
export type StripIcon = (typeof STRIP_ICONS)[number]
export const STRIP_ICON_LABEL: Record<StripIcon, string> = {
  none: 'No icon',
  snowflake: 'Snowflake',
  crescent: 'Crescent',
  star: 'Star',
  sparkle: 'Sparkle',
  flag: 'Flag',
}

/** The effects a theme offers. Winter's two keep their own PR-41 / PR-50
 *  switches (app_settings 'seasonal.snowfall' / 'seasonal.fireworks'). */
export type EffectId = 'snow' | 'fireworks' | 'sparkle' | 'bunting'
export const THEME_EFFECTS: Record<ThemeId, readonly EffectId[]> = {
  winter: ['snow', 'fireworks'],
  ramadan: [],
  eid_fitr: ['sparkle'],
  eid_adha: ['sparkle'],
  pakistan_day: [],
  independence_day: ['bunting'],
}
export const EFFECT_LABEL: Record<EffectId, string> = {
  snow: 'Holiday snowfall',
  fireworks: 'Holiday fireworks',
  sparkle: 'Gold sparkle',
  bunting: 'Flag bunting',
}

export type ThemeSetting = {
  on: boolean
  /** null = the default dates (every year), or none for Ramadan / the Eids. */
  window: ThemeWindow | null
  /** PR-53: the window repeats every year (its month / day / time, the year
   *  rolled forward). Default dates always repeat. */
  repeat: boolean
  /** PR-53: the button colours (a preset, or two custom colours). */
  buttons: ButtonChoice
  strip: { on: boolean; text: string; icon: StripIcon }
  /** sparkle / bunting switches (default On). */
  effects: { sparkle?: boolean; bunting?: boolean }
}
/** Every theme's setting + PR-53's Default (everyday) pair for the two
 *  homepage buttons whenever no theme is active. */
export type ThemeSettings = Record<ThemeId, ThemeSetting> & { everyday: ButtonChoice }

export const DEFAULT_STRIP: Record<ThemeId, { text: string; icon: StripIcon }> = {
  winter: { text: 'Happy New Year from TutorMint', icon: 'snowflake' },
  ramadan: { text: 'Ramadan Mubarak from TutorMint', icon: 'crescent' },
  eid_fitr: { text: 'Eid Mubarak from TutorMint', icon: 'crescent' },
  eid_adha: { text: 'Eid Mubarak from TutorMint', icon: 'crescent' },
  pakistan_day: { text: 'Happy Pakistan Day', icon: 'flag' },
  independence_day: { text: 'Happy Independence Day', icon: 'flag' },
}

export function defaultThemeSetting(id: ThemeId): ThemeSetting {
  return {
    on: true,
    window: null,
    repeat: !!DEFAULT_YEARLY[id],
    buttons: presetChoice(DEFAULT_PRESET[id]),
    strip: { on: true, ...DEFAULT_STRIP[id] },
    effects: {},
  }
}

export function defaultThemeSettings(): ThemeSettings {
  const themes = Object.fromEntries(THEME_IDS.map((id) => [id, defaultThemeSetting(id)])) as Record<ThemeId, ThemeSetting>
  return { ...themes, everyday: presetChoice(EVERYDAY_PRESET) }
}

export const STRIP_TEXT_MAX = 60
/** Plain English words: letters, digits, spaces and . , ! ? ' ’ & - : ( ) */
const STRIP_TEXT_OK = /^[A-Za-z0-9 .,!?'’&:()-]+$/

export function cleanStripText(raw: unknown): string {
  return String(raw ?? '').replace(/\s+/g, ' ').trim()
}

export function stripTextProblem(raw: unknown): string | null {
  const t = cleanStripText(raw)
  if (!t) return 'Write the greeting.'
  if (t.length > STRIP_TEXT_MAX) return `Keep the greeting under ${STRIP_TEXT_MAX} characters.`
  if (!STRIP_TEXT_OK.test(t)) return 'Use plain English letters, numbers and simple punctuation only.'
  if (numberSpans(t).length > 0) return "Please don't put a phone or CNIC number in the greeting."
  return null
}

/** The Owner's window: both times real, the end after the start, at most 120 days. */
export function windowProblem(w: { start?: unknown; end?: unknown } | null | undefined): string | null {
  if (!w) return null
  const s = pktLocalToMs(typeof w.start === 'string' ? w.start : null)
  const e = pktLocalToMs(typeof w.end === 'string' ? w.end : null)
  if (s == null || e == null) return 'Enter both a start and an end date and time.'
  if (e <= s) return 'The end must be after the start.'
  if (e - s > 120 * 86_400_000) return 'A theme can run for at most 120 days.'
  return null
}

/** The stored JSON → every theme's setting (defaults for anything missing or broken). */
export function parseThemeSettings(text: string | null | undefined): ThemeSettings {
  const out = defaultThemeSettings()
  let raw: unknown = null
  try {
    raw = text ? JSON.parse(text) : null
  } catch {
    raw = null
  }
  const everyday = raw && typeof raw === 'object' ? parseButtonChoice((raw as { everyday?: unknown }).everyday) : null
  if (everyday) out.everyday = everyday
  const themes = raw && typeof raw === 'object' ? (raw as { themes?: Record<string, unknown> }).themes : null
  if (!themes || typeof themes !== 'object') return out
  for (const id of THEME_IDS) {
    const t = themes[id] as Partial<ThemeSetting> | undefined
    if (!t || typeof t !== 'object') continue
    const d = out[id]
    if (typeof t.on === 'boolean') d.on = t.on
    if (t.window && typeof t.window === 'object' && !windowProblem(t.window)) {
      d.window = { start: t.window.start, end: t.window.end }
      // A window saved before PR-53 had no tick: it was a one-off.
      d.repeat = typeof t.repeat === 'boolean' ? t.repeat : false
    }
    const b = parseButtonChoice(t.buttons)
    if (b) d.buttons = b
    if (t.strip && typeof t.strip === 'object') {
      if (typeof t.strip.on === 'boolean') d.strip.on = t.strip.on
      if (!stripTextProblem(t.strip.text)) d.strip.text = cleanStripText(t.strip.text)
      if ((STRIP_ICONS as readonly string[]).includes(String(t.strip.icon))) d.strip.icon = t.strip.icon as StripIcon
    }
    if (t.effects && typeof t.effects === 'object') {
      for (const k of ['sparkle', 'bunting'] as const) if (typeof t.effects[k] === 'boolean') d.effects[k] = t.effects[k]
    }
  }
  return out
}

export function serialiseThemeSettings(s: ThemeSettings): string {
  const { everyday, ...themes } = s
  return JSON.stringify({ v: 2, themes, everyday })
}

// ------------------------------------------------------------- what is on

/** A window's month / day / time as a yearly window (PR-53 "Repeats every year"). */
export function yearlyOf(w: ThemeWindow): Yearly | null {
  const a = LOCAL_RE.exec(w.start)
  const b = LOCAL_RE.exec(w.end)
  if (!a || !b) return null
  const p = (m: RegExpExecArray): MonthDayTime => [Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])]
  return { from: p(a), to: p(b) }
}

/** The yearly window a theme follows (its own repeating dates, else the
 *  default), or null = a one-off window / no dates. */
export function themeYearly(id: ThemeId, t: ThemeSetting): Yearly | null {
  if (t.window) return t.repeat ? yearlyOf(t.window) : null
  return DEFAULT_YEARLY[id] ?? null
}

/** Does this theme have any dates at all? (Ramadan and the Eids start without.) */
export function themeHasDates(id: ThemeId, t: ThemeSetting): boolean {
  return !!t.window || !!DEFAULT_YEARLY[id]
}

/** Is this theme's window open now (its own dates, else the yearly default)? */
export function themeInWindow(id: ThemeId, t: ThemeSetting, nowMs: number): boolean {
  const y = themeYearly(id, t)
  if (y) return yearlyActive(y, nowMs)
  return t.window ? windowActive(t.window, nowMs) : false
}

/** A yearly window's current or next run as real dates (Pakistan time) — the
 *  one running now, else the next to start. The year rolls forward by itself. */
export function yearlyOccurrence(y: Yearly, nowMs: number): ThemeWindow {
  const year = new Date(nowMs + PK_OFFSET_MS).getUTCFullYear()
  const wraps = yearKey(...y.from) > yearKey(...y.to)
  const at = (yr: number, p: MonthDayTime) => Date.UTC(yr, p[0] - 1, p[1], p[2], p[3]) - PK_OFFSET_MS
  for (const yr of [year - 1, year, year + 1]) {
    const e = at(wraps ? yr + 1 : yr, y.to)
    if (nowMs < e + 60_000) return { start: msToPktLocal(at(yr, y.from)), end: msToPktLocal(e) }
  }
  return { start: msToPktLocal(at(year + 2, y.from)), end: msToPktLocal(at(wraps ? year + 3 : year + 2, y.to)) }
}

/** The dates a theme's Start / End boxes show: the real current or next run
 *  (PR-53 — never empty while the theme has dates). */
export function shownWindow(id: ThemeId, t: ThemeSetting, nowMs: number): ThemeWindow | null {
  const y = themeYearly(id, t)
  if (y) return yearlyOccurrence(y, nowMs)
  return t.window
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "15 Dec 2026 00:00 – 2 Jan 2027 23:59". */
export function windowText(w: ThemeWindow): string {
  const f = (s: string) => {
    const m = LOCAL_RE.exec(s)
    return m ? `${Number(m[3])} ${MON[Number(m[2]) - 1]} ${m[1]} ${m[4]}:${m[5]}` : s
  }
  return `${f(w.start)} – ${f(w.end)}`
}

export type ThemeStatus = { kind: 'active' | 'scheduled' | 'off' | 'unset' | 'ended'; text: string }

/** PR-53: "Active now" / "Scheduled: <dates>" / "Off" / "Off until dates are set". */
export function themeStatus(id: ThemeId, t: ThemeSetting, active: ThemeId | null, nowMs: number): ThemeStatus {
  if (!themeHasDates(id, t)) return { kind: 'unset', text: 'Off until dates are set' }
  if (!t.on) return { kind: 'off', text: 'Off' }
  if (active === id) return { kind: 'active', text: 'Active now' }
  const yearly = themeYearly(id, t)
  if (!yearly && t.window && (pktLocalToMs(t.window.end) ?? 0) + 60_000 <= nowMs) return { kind: 'ended', text: 'Off: its dates have passed' }
  const w = shownWindow(id, t, nowMs)
  return { kind: 'scheduled', text: `Scheduled: ${w ? windowText(w) : ''}${yearly ? ', every year' : ''}` }
}

/** Save-time tidy: a repeating window that is exactly the default dates is
 *  stored as "the default dates" (null). */
export function normaliseWindow(id: ThemeId, w: ThemeWindow | null, repeat: boolean): { window: ThemeWindow | null; repeat: boolean } {
  const d = DEFAULT_YEARLY[id]
  if (!w) return { window: null, repeat: !!d }
  if (repeat && d && JSON.stringify(yearlyOf(w)) === JSON.stringify(d)) return { window: null, repeat: true }
  return { window: { start: w.start, end: w.end }, repeat }
}

/** The active theme right now (the overlap order), or null = Default. */
export function activeTheme(settings: ThemeSettings, nowMs: number): ThemeId | null {
  for (const id of THEME_PRIORITY) {
    const t = settings[id]
    if (t.on && themeInWindow(id, t, nowMs)) return id
  }
  return null
}

/** The effects a theme shows right now. Winter reads the PR-41 / PR-50 switches
 *  (and the fireworks' own end date). */
export function themeEffects(
  id: ThemeId | null,
  settings: ThemeSettings,
  winter: { snowOn: boolean; fireworksOn: boolean },
  nowMs: number,
): EffectId[] {
  if (!id) return []
  const out: EffectId[] = []
  const t = settings[id]
  for (const e of THEME_EFFECTS[id]) {
    if (e === 'snow' && winter.snowOn) out.push(e)
    if (e === 'fireworks' && winter.fireworksOn && isFireworksTime(nowMs)) out.push(e)
    if ((e === 'sparkle' || e === 'bunting') && t.effects[e] !== false) out.push(e)
  }
  return out
}

/** "15 Dec 00:00 – 2 Jan 23:59, every year" / "1 Mar 2027 18:00 – …" / null (no dates). */
export function windowLabel(id: ThemeId, t: ThemeSetting): string | null {
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const two = (n: number) => String(n).padStart(2, '0')
  const yearly = t.window && t.repeat ? yearlyOf(t.window) : null
  if (yearly) {
    const f = (p: MonthDayTime) => `${p[1]} ${mon[p[0] - 1]} ${two(p[2])}:${two(p[3])}`
    return `${f(yearly.from)} – ${f(yearly.to)}, every year`
  }
  if (t.window) {
    const f = (s: string) => {
      const m = LOCAL_RE.exec(s)
      return m ? `${Number(m[3])} ${mon[Number(m[2]) - 1]} ${m[1]} ${m[4]}:${m[5]}` : s
    }
    return `${f(t.window.start)} – ${f(t.window.end)}`
  }
  const y = DEFAULT_YEARLY[id]
  if (!y) return null
  const f = (p: MonthDayTime) => `${p[1]} ${mon[p[0] - 1]} ${two(p[2])}:${two(p[3])}`
  return `${f(y.from)} – ${f(y.to)}, every year`
}

// ----------------------------------------------------------------- screens

// The excluded screens and the <html> attributes: lib/seasonScreensCore (tiny —
// the gate in every page's first JavaScript reads it).
export const STRIP_CLOSED_STORE = 'tm_strip_closed'

/** The excluded screens as one RegExp source (the head script). */
export function seasonOffPattern(): string {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return `^(?:${SEASON_EXCLUDED_PREFIXES.map(esc).join('|')})(?:/|$)`
}

/**
 * The inline <head> script (root layout). Static text — the same for every
 * visitor, so it never makes a page dynamic. Before first paint it marks:
 * an excluded screen, the Owner's preview cookie (the theme id only; the
 * gate asks an Owner-only route and clears it for anyone else) and a strip
 * closed today (Pakistan date, localStorage). One click listener closes the
 * strip for the day — it works before any JavaScript bundle arrives.
 */
export const SEASON_HEAD_SCRIPT =
  `try{var d=document.documentElement;` +
  `if(new RegExp(${JSON.stringify(seasonOffPattern())}).test(location.pathname))d.setAttribute('${SEASON_OFF_ATTR}','');` +
  `var m=/(?:^|; ?)${PREVIEW_COOKIE}=([a-z_]{3,24})/.exec(document.cookie);if(m)d.setAttribute('${PREVIEW_ATTR}',m[1]);` +
  `var k=new Date(Date.now()+18e6).toISOString().slice(0,10);` +
  `try{if(localStorage.getItem('${STRIP_CLOSED_STORE}')===k)d.setAttribute('${STRIP_CLOSED_ATTR}','')}catch(e){}` +
  `document.addEventListener('click',function(e){var t=e.target;if(t&&t.closest&&t.closest('[data-tm-strip-close]')){try{localStorage.setItem('${STRIP_CLOSED_STORE}',k)}catch(x){}d.setAttribute('${STRIP_CLOSED_ATTR}','')}})` +
  `}catch(e){}`

// ------------------------------------------------------------------ colours

/** One button's colours under a theme (PR-52: every part of the button —
 *  fill, text, hover, pressed, the darker bottom edge, border, shadow glow,
 *  focus ring and the icon tile — comes from here, so no edge or line of the
 *  button's normal colour can show through). */
export type ButtonColours = {
  /** Fill and its text (the icon inside uses the text colour). */
  bg: string
  fg: string
  /** Fill and text on hover and while pressed. */
  hover: string
  hoverFg: string
  /** The matching darker shade along the bottom edge (the 3D edge). */
  edge: string
  /** Focus ring and the soft glow under the button (≥ 3:1 on the page). */
  ring: string
  /** A 2px border (null = none), drawn inside so the size never changes. */
  border: string | null
  /** The icon square: 'light' = the white glass tile (dark fills), 'dark' = a
   *  tint of the text colour (light fills — white, gold). */
  tile: 'light' | 'dark'
}

/** Each theme's palette. Hex lives here (the stylesheet is built from it) and
 *  each value is also an app/globals.css token; check:contrast checks that they
 *  match and that every text / fill pair clears WCAG AA.
 *  PR-52: two button colours — primary = "Find Tutors / Teachers", Join free,
 *  Apply, Post a tuition; secondary = "Find Tuitions / Jobs" (class tm-cta-2),
 *  so the two homepage buttons stay different under a theme, as they are
 *  without one (green / navy). */
export type Palette = {
  primary: ButtonColours
  secondary: ButtonColours
  /** The greeting strip. */
  stripBg: string
  stripFg: string
  /** The strip's icon (a fill, never text). */
  icon: string
}

const WHITE = '#FFFFFF'
const INK = '#0A0A0A'

const WINTER: Palette = {
  primary: { bg: '#151E6B', fg: WHITE, hover: '#0E1450', hoverFg: WHITE, edge: '#0A0F3D', ring: '#151E6B', border: null, tile: 'light' },
  secondary: { bg: '#2B6CB0', fg: WHITE, hover: '#245A93', hoverFg: WHITE, edge: '#1C4672', ring: '#2B6CB0', border: null, tile: 'light' },
  stripBg: '#DCEBFA',
  stripFg: '#151E6B',
  icon: '#151E6B',
}
const CRESCENT: Palette = {
  primary: { bg: '#0F5132', fg: WHITE, hover: '#0A3B24', hoverFg: WHITE, edge: '#072A1A', ring: '#0F5132', border: null, tile: 'light' },
  secondary: { bg: '#F59E0B', fg: INK, hover: '#D98A08', hoverFg: INK, edge: '#B45309', ring: '#B45309', border: null, tile: 'dark' },
  stripBg: '#0F5132',
  stripFg: WHITE,
  icon: '#F59E0B',
}
const PAKISTAN: Palette = {
  primary: { bg: '#01411C', fg: WHITE, hover: '#025A27', hoverFg: WHITE, edge: '#012B12', ring: '#01411C', border: null, tile: 'light' },
  secondary: { bg: WHITE, fg: '#01411C', hover: '#E3EFE7', hoverFg: '#01411C', edge: '#01411C', ring: '#01411C', border: '#01411C', tile: 'dark' },
  stripBg: '#01411C',
  stripFg: WHITE,
  icon: WHITE,
}

export const THEME_PALETTE: Record<ThemeId, Palette> = {
  winter: WINTER,
  ramadan: CRESCENT,
  eid_fitr: CRESCENT,
  eid_adha: CRESCENT,
  pakistan_day: PAKISTAN,
  independence_day: PAKISTAN,
}

// ------------------------------------------------ PR-53: button-colour picker

/** The two buttons' colours: primary = "Find Tutors / Teachers" (and Join
 *  free, Apply, Post a tuition under a theme), secondary = "Find Tuitions / Jobs". */
export type ButtonPair = { primary: ButtonColours; secondary: ButtonColours }

export const BUTTON_PRESETS = ['red_black', 'navy_icy', 'green_gold', 'pakistan', 'green_navy'] as const
export type PresetId = (typeof BUTTON_PRESETS)[number]
export const PRESET_LABEL: Record<PresetId, string> = {
  red_black: 'Brand Red & Black',
  navy_icy: 'Navy & Icy blue',
  green_gold: 'Green & Gold',
  pakistan: 'Pakistan green & White',
  green_navy: 'Everyday Green & Navy',
}

const RED_BLACK: ButtonPair = {
  primary: { bg: '#C20202', fg: WHITE, hover: '#A10202', hoverFg: WHITE, edge: '#7A0101', ring: '#C20202', border: null, tile: 'light' },
  secondary: { bg: '#0A0A0A', fg: WHITE, hover: '#262626', hoverFg: WHITE, edge: '#000000', ring: '#0A0A0A', border: null, tile: 'light' },
}
/** Today's everyday homepage pair (Find Tutors green, Find Tuitions navy —
 *  the tm-green-deep / tm-navy classes on app/(site)/page.tsx). */
const GREEN_NAVY: ButtonPair = {
  primary: { bg: '#2E7D4F', fg: WHITE, hover: '#24633F', hoverFg: WHITE, edge: '#1B4A2F', ring: '#2E7D4F', border: null, tile: 'light' },
  secondary: { bg: '#151E6B', fg: WHITE, hover: '#0E1450', hoverFg: WHITE, edge: '#0A0F3D', ring: '#151E6B', border: null, tile: 'light' },
}

/** Every preset's exact colours (the PR-52 palettes are the theme presets). */
export const PRESET_PAIR: Record<PresetId, ButtonPair> = {
  red_black: RED_BLACK,
  navy_icy: { primary: WINTER.primary, secondary: WINTER.secondary },
  green_gold: { primary: CRESCENT.primary, secondary: CRESCENT.secondary },
  pakistan: { primary: PAKISTAN.primary, secondary: PAKISTAN.secondary },
  green_navy: GREEN_NAVY,
}

/** Each theme's starting colours = its PR-52 palette (nothing changes on deploy). */
export const DEFAULT_PRESET: Record<ThemeId, PresetId> = {
  winter: 'navy_icy',
  ramadan: 'green_gold',
  eid_fitr: 'green_gold',
  eid_adha: 'green_gold',
  pakistan_day: 'pakistan',
  independence_day: 'pakistan',
}
/** Default (everyday) starts as exactly today's homepage buttons. */
export const EVERYDAY_PRESET: PresetId = 'green_navy'

/** What the Owner chose: a preset, or two custom colours (c1 = Find Tutors /
 *  Teachers, c2 = Find Tuitions / Jobs). For a preset c1 / c2 are its fills. */
export type ButtonChoice = { preset: PresetId | 'custom'; c1: string; c2: string }

export function presetChoice(id: PresetId): ButtonChoice {
  return { preset: id, c1: PRESET_PAIR[id].primary.bg, c2: PRESET_PAIR[id].secondary.bg }
}

/** '#abc' / 'abc' / '#AABBCC' → '#AABBCC'; null when not a colour. */
export function normHex(raw: unknown): string | null {
  const v = String(raw ?? '').trim().replace(/^#/, '')
  if (/^[0-9a-fA-F]{3}$/.test(v)) return `#${v.split('').map((c) => c + c).join('').toUpperCase()}`
  if (/^[0-9a-fA-F]{6}$/.test(v)) return `#${v.toUpperCase()}`
  return null
}

const rgbOf = (hex: string) => [0, 2, 4].map((i) => parseInt(hex.slice(1 + i, 3 + i), 16))
const hexOf = (c: number[]) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase()

/** `top` laid over `under` at `alpha` (0–1). */
export function mixHex(top: string, alpha: number, under: string): string {
  const a = rgbOf(top)
  const b = rgbOf(under)
  return hexOf(a.map((v, i) => v * alpha + b[i] * (1 - alpha)))
}

/** WCAG relative luminance and contrast ratio (the check:contrast formula). */
export function luminance(hex: string): number {
  const c = rgbOf(hex).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

/** CIE76 colour difference (Lab) — how different two fills look. */
export function colourDistance(a: string, b: string): number {
  const lab = (hex: string) => {
    const [r, g, bl] = rgbOf(hex).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    const xyz = [
      (r * 0.4124 + g * 0.3576 + bl * 0.1805) / 0.95047,
      r * 0.2126 + g * 0.7152 + bl * 0.0722,
      (r * 0.0193 + g * 0.1192 + bl * 0.9505) / 1.08883,
    ].map((v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116))
    return [116 * xyz[1] - 16, 500 * (xyz[0] - xyz[1]), 200 * (xyz[1] - xyz[2])]
  }
  const p = lab(a)
  const q = lab(b)
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
}

/** The check:contrast thresholds: text 4.5:1; the icon on its tile and the
 *  focus ring on the page 3:1 (graphics / UI boundaries). */
export const TEXT_MIN = 4.5
export const GRAPHIC_MIN = 3
/** Two fills closer than this (Lab ΔE) are too alike to tell apart. */
export const MIN_PAIR_DISTANCE = 20
/** The page grounds a button sits on (white, tm-bg). */
const PAGE_GROUNDS = ['#FFFFFF', '#F8FAFC']
const BLACK = '#000000'

/**
 * One button made from one colour by the PR-52 rules: the text white or dark
 * (#0A0A0A, whichever reads better); hover / pressed a shade darker (a light
 * fill whose dark text would suffer goes lighter instead); the bottom edge a
 * much darker shade; the focus ring the fill, darkened until it shows on the
 * page; a very light fill gets a 2px border in the ring colour (the edge too);
 * the icon tile light on dark fills, a text tint on light ones.
 */
export function deriveButton(colour: string): ButtonColours {
  const bg = normHex(colour) ?? WHITE
  const fg = contrastRatio(bg, WHITE) >= contrastRatio(bg, INK) ? WHITE : INK
  let hover = mixHex(BLACK, fg === WHITE ? 0.18 : 0.08, bg)
  if (fg === INK && contrastRatio(hover, INK) < TEXT_MIN) hover = mixHex(WHITE, 0.15, bg)
  let ring = bg
  for (let i = 0; i < 12 && PAGE_GROUNDS.some((g) => contrastRatio(ring, g) < GRAPHIC_MIN); i++) ring = mixHex(BLACK, 0.15, ring)
  const veryLight = luminance(bg) > 0.6
  return {
    bg,
    fg,
    hover,
    hoverFg: fg,
    edge: veryLight ? ring : mixHex(BLACK, 0.35, bg),
    ring,
    border: veryLight ? ring : null,
    tile: luminance(bg) > 0.3 ? 'dark' : 'light',
  }
}

/** The icon tile's strongest tint over a fill (as check:contrast draws it). */
export function tileHex(b: ButtonColours, hover = false): string {
  const fill = hover ? b.hover : b.bg
  return b.tile === 'light' ? mixHex(WHITE, 0.26, fill) : mixHex(hover ? b.hoverFg : b.fg, 0.1, fill)
}

export const HARD_TO_READ = 'These colours are hard to read. Please pick darker or lighter ones.'
export const TOO_SIMILAR = 'The two buttons need different colours.'

/** Refuse a pair that is hard to read (any text / icon / ring under the
 *  check:contrast thresholds) or whose two buttons look alike. null = fine. */
export function pairProblem(p: ButtonPair): string | null {
  for (const b of [p.primary, p.secondary]) {
    if (contrastRatio(b.fg, b.bg) < TEXT_MIN || contrastRatio(b.hoverFg, b.hover) < TEXT_MIN) return HARD_TO_READ
    if (contrastRatio(b.fg, tileHex(b)) < GRAPHIC_MIN || contrastRatio(b.hoverFg, tileHex(b, true)) < GRAPHIC_MIN) return HARD_TO_READ
    if (PAGE_GROUNDS.some((g) => contrastRatio(b.ring, g) < GRAPHIC_MIN)) return HARD_TO_READ
  }
  if (colourDistance(p.primary.bg, p.secondary.bg) < MIN_PAIR_DISTANCE) return TOO_SIMILAR
  return null
}

/** A choice → both buttons' colours (a preset's exact values, else made from the two colours). */
export function choicePair(c: ButtonChoice): ButtonPair {
  if (c.preset !== 'custom') return PRESET_PAIR[c.preset]
  return { primary: deriveButton(c.c1), secondary: deriveButton(c.c2) }
}

/** A choice's problem (unknown preset, a bad colour, hard to read, too similar). */
export function choiceProblem(c: { preset?: unknown; c1?: unknown; c2?: unknown } | null | undefined): string | null {
  if (!c) return 'Choose the button colours.'
  if ((BUTTON_PRESETS as readonly string[]).includes(String(c.preset))) return null
  if (c.preset !== 'custom') return 'Choose the button colours.'
  const c1 = normHex(c.c1)
  const c2 = normHex(c.c2)
  if (!c1 || !c2) return 'Enter both colours as #RRGGBB.'
  return pairProblem(choicePair({ preset: 'custom', c1, c2 }))
}

/** Stored JSON → a choice (null when missing or refused). */
export function parseButtonChoice(raw: unknown): ButtonChoice | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { preset?: unknown; c1?: unknown; c2?: unknown }
  if (choiceProblem(r)) return null
  if (r.preset !== 'custom') return presetChoice(r.preset as PresetId)
  return { preset: 'custom', c1: normHex(r.c1)!, c2: normHex(r.c2)! }
}

/** Do two choices give exactly the same colours? */
export function samePair(a: ButtonChoice, b: ButtonChoice): boolean {
  return JSON.stringify(choicePair(a)) === JSON.stringify(choicePair(b))
}

/** "Navy & Icy blue" / "Custom #AABBCC + #112233" (audit, labels). */
export function choiceLabel(c: ButtonChoice): string {
  return c.preset === 'custom' ? `Custom ${c.c1} + ${c.c2}` : PRESET_LABEL[c.preset]
}

/** Every colour of one button, once each (check:contrast, tests). */
export function buttonHexes(b: ButtonColours): string[] {
  return [...new Set([b.bg, b.fg, b.hover, b.hoverFg, b.edge, b.ring, ...(b.border ? [b.border] : [])])]
}

/** app/globals.css tokens each palette hex must equal (check:contrast). White
 *  is not a theme token (as in lib/brand). */
export const PALETTE_TOKENS: Record<string, string> = {
  '#151E6B': '--color-tm-navy',
  '#0E1450': '--color-tm-navy-hover',
  '#0A0A0A': '--color-tm-black',
  '#DCEBFA': '--color-tm-season-ice',
  '#0A0F3D': '--color-tm-season-navy-edge',
  '#2B6CB0': '--color-tm-season-icy',
  '#245A93': '--color-tm-season-icy-hover',
  '#1C4672': '--color-tm-season-icy-edge',
  '#0F5132': '--color-tm-season-green',
  '#0A3B24': '--color-tm-season-green-hover',
  '#072A1A': '--color-tm-season-green-edge',
  '#F59E0B': '--color-tm-gold',
  '#D98A08': '--color-tm-gold-hover',
  '#B45309': '--color-tm-season-gold-edge',
  '#01411C': '--color-tm-season-pk',
  '#025A27': '--color-tm-season-pk-hover',
  '#012B12': '--color-tm-season-pk-edge',
  '#E3EFE7': '--color-tm-season-pk-tint',
  // PR-53 presets "Brand Red & Black" and "Everyday Green & Navy".
  '#C20202': '--color-tm-red',
  '#A10202': '--color-tm-red-hover',
  '#7A0101': '--color-tm-season-red-edge',
  '#262626': '--color-tm-season-black-hover',
  '#000000': '--color-tm-season-black-edge',
  '#2E7D4F': '--color-tm-green-deep',
  '#24633F': '--color-tm-green-deep-hover',
  '#1B4A2F': '--color-tm-season-green-deep-edge',
}

// ------------------------------------------------------------------- icons

/** 24×24 single-path icons, used as a CSS mask (the colour is the palette's). */
export const ICON_PATH: Record<Exclude<StripIcon, 'none'>, string> = {
  snowflake: 'M11 1h2v22h-2zM1 11h22v2H1zM4.2 5.6l1.4-1.4 14.2 14.2-1.4 1.4zM18.4 4.2l1.4 1.4L5.6 19.8l-1.4-1.4z',
  crescent: 'M14.5 2A10 10 0 1 0 22 18.6 8.2 8.2 0 0 1 14.5 2z',
  star: 'M12 2l2.9 6.6 7.1.6-5.4 4.7 1.6 7.1L12 17.3 5.8 21l1.6-7.1L2 9.2l7.1-.6z',
  sparkle: 'M12 1l2.4 8.6L23 12l-8.6 2.4L12 23l-2.4-8.6L1 12l8.6-2.4z',
  flag: 'M4 2h2v20H4zM7 3h13v11H7zM15.5 6.2a3 3 0 1 0 1.8 5.3 2.4 2.4 0 1 1-1.8-5.3z',
}

export function iconDataUri(icon: StripIcon): string | null {
  if (icon === 'none') return null
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path fill-rule='evenodd' d='${ICON_PATH[icon]}'/></svg>`
  return `url("data:image/svg+xml,${svg.replace(/</g, '%3C').replace(/>/g, '%3E').replace(/#/g, '%23')}")`
}

/** A CSS string literal (the strip text is already plain — this is belt and braces). */
export function cssString(s: string): string {
  return `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`
}

// -------------------------------------------------------------- stylesheet

const LIVE = `html:not([${SEASON_OFF_ATTR}]):not([${PREVIEW_ATTR}])`
/** PR-53: the Owner previews the Default (everyday) pair as the 'default' preview. */
export const EVERYDAY_PREVIEW_ID = 'default'
export type PreviewId = ThemeId | typeof EVERYDAY_PREVIEW_ID
export const isPreviewId = (v: unknown): v is PreviewId => v === EVERYDAY_PREVIEW_ID || isThemeId(v)
export const previewSel = (id: PreviewId) => `html[${PREVIEW_ATTR}="${id}"]:not([${SEASON_OFF_ATTR}])`
/** Every theme preview (all five buttons) — never the everyday one (the two homepage buttons only). */
const ANY_PREVIEW = `html[${PREVIEW_ATTR}]:not([${PREVIEW_ATTR}="${EVERYDAY_PREVIEW_ID}"]):not([${SEASON_OFF_ATTR}])`

/** The parts every button reads (--tm-b-*), from primary (c1) or secondary (c2). */
const BUTTON_PARTS = ['bg', 'fg', 'hover', 'hover-fg', 'edge', 'ring', 'bw', 'bd', 'tile-bg', 'tile-line'] as const

/** One button colour set as theme variables (--tm-c1-* / --tm-c2-*). */
function buttonVars(k: 'c1' | 'c2', b: ButtonColours): string[] {
  const tile =
    b.tile === 'light'
      ? { bg: 'linear-gradient(rgb(255 255 255 / 0.26),rgb(255 255 255 / 0.1))', line: 'rgb(255 255 255 / 0.32)' }
      : { bg: `color-mix(in srgb,${b.fg} 10%,transparent)`, line: `color-mix(in srgb,${b.fg} 30%,transparent)` }
  const v: Record<(typeof BUTTON_PARTS)[number], string> = {
    bg: b.bg,
    fg: b.fg,
    hover: b.hover,
    'hover-fg': b.hoverFg,
    edge: b.edge,
    ring: b.ring,
    bw: b.border ? '2px' : '0px',
    bd: b.border ?? 'transparent',
    'tile-bg': tile.bg,
    'tile-line': tile.line,
  }
  return BUTTON_PARTS.map((n) => `--tm-${k}-${n}:${v[n]}`)
}

/** Both buttons' variables for a pair (PR-53: the Owner's chosen colours). */
export function pairVars(pair: ButtonPair): string {
  return [...buttonVars('c1', pair.primary), ...buttonVars('c2', pair.secondary)].join(';')
}

function vars(id: ThemeId, fx: readonly EffectId[], pair: ButtonPair): string {
  const p = THEME_PALETTE[id]
  return [
    `--tm-theme:${id}`,
    `--tm-fx:${fx.length ? fx.join(' ') : 'none'}`,
    pairVars(pair),
    `--tm-strip-bg:${p.stripBg}`,
    `--tm-strip-fg:${p.stripFg}`,
    `--tm-strip-icon:${p.icon}`,
  ].join(';')
}

const mapVars = (k: 'c1' | 'c2') => BUTTON_PARTS.map((n) => `--tm-b-${n}:var(--tm-${k}-${n})`).join(';')

/** Inside the button's shadow: the darker bottom edge and the drawn border. */
const EDGE = 'inset 0 -3px 0 var(--tm-b-edge),inset 0 0 0 var(--tm-b-bw) var(--tm-b-bd)'
/** The homepage buttons' gloss shadow (app/globals.css .tm-gloss) with the edge. */
const GLOSS_REST = `inset 0 1px 0 rgb(255 255 255 / 0.28),${EDGE},0 1px 2px rgb(10 10 10 / 0.12),0 12px 28px -12px var(--tm-glow)`
const GLOSS_LIFT = `inset 0 1px 0 rgb(255 255 255 / 0.28),${EDGE},0 2px 4px rgb(10 10 10 / 0.14),0 18px 36px -12px var(--tm-glow)`

/**
 * The button rules, for one root selector list (applied only when a theme is).
 * PR-52: .tm-cta reads the primary colours, .tm-cta-2 the secondary; EVERY
 * part is themed — fill (no background image, so no line of another colour),
 * text, border, the darker bottom edge, shadow and glow, hover, pressed, the
 * focus ring and the icon tile.
 */
function ctaRules(roots: string[], homeOnly = false): string {
  // PR-53: the everyday pair colours only the two homepage buttons (the only
  // .tm-cta buttons with the .tm-gloss sheen).
  const base = homeOnly ? '.tm-cta.tm-gloss' : '.tm-cta'
  const gloss = homeOnly ? '' : '.tm-gloss'
  const sel = (suffix: string) => roots.map((r) => `${r} ${base}${suffix}`).join(',')
  const live = ':not(:disabled):not([aria-disabled="true"])'
  return (
    `${sel('')}{${mapVars('c1')}}` +
    `${sel('.tm-cta-2')}{${mapVars('c2')}}` +
    `${sel(live)}{background-color:var(--tm-b-bg)!important;background-image:none!important;color:var(--tm-b-fg)!important;border-color:var(--tm-b-edge)!important;outline-color:var(--tm-b-ring)!important;--tm-glow:color-mix(in srgb,var(--tm-b-ring) 55%,transparent);box-shadow:${EDGE}!important}` +
    `${sel(`${gloss}${live}`)}{box-shadow:${GLOSS_REST}!important}` +
    `${sel(`${gloss}${live}:focus-visible`)}{box-shadow:${GLOSS_LIFT}!important}` +
    `${sel(`${live} .tm-glass-tile`)}{color:var(--tm-b-fg)!important;background:var(--tm-b-tile-bg)!important;border-color:var(--tm-b-tile-line)!important}` +
    `${sel(`${live}:active`)}{background-color:var(--tm-b-hover)!important;color:var(--tm-b-hover-fg)!important}` +
    `${sel(`${live}:active .tm-glass-tile`)}{color:var(--tm-b-hover-fg)!important}` +
    `@media (hover:hover){${sel(`${live}:hover`)}{background-color:var(--tm-b-hover)!important;color:var(--tm-b-hover-fg)!important}` +
    `${sel(`${gloss}${live}:hover`)}{box-shadow:${GLOSS_LIFT}!important}` +
    `${sel(`${live}:hover .tm-glass-tile`)}{color:var(--tm-b-hover-fg)!important}}`
  )
}

/** The strip rules for one root selector (text + icon). */
function stripRules(root: string, strip: ThemeSetting['strip']): string {
  if (!strip.on) return ''
  const icon = iconDataUri(strip.icon)
  return (
    `${root}:not([${STRIP_CLOSED_ATTR}]) .tm-season-strip{display:flex;background-color:var(--tm-strip-bg);color:var(--tm-strip-fg)}` +
    `${root} .tm-season-strip-text::after{content:${cssString(strip.text)}}` +
    (icon
      ? `${root} .tm-season-strip-text::before{content:"";display:inline-block;width:14px;height:14px;flex:none;background-color:var(--tm-strip-icon);-webkit-mask:${icon} center/contain no-repeat;mask:${icon} center/contain no-repeat}`
      : '')
  )
}

/**
 * The stylesheet /api/seasonal/theme serves: every theme's palette for the
 * Owner's preview (colours only — a preview's greeting comes from an
 * Owner-only route), and the ACTIVE theme's palette, strip and effects for
 * everyone. With no active theme the live part is empty: the brand colours.
 */
export function themeCss(a: { active: ThemeId | null; settings: ThemeSettings; fx: readonly EffectId[] }): string {
  const parts: string[] = ['/* TutorMint seasonal themes (PR-51) */']
  for (const id of THEME_IDS) parts.push(`${previewSel(id)}{${vars(id, [], choicePair(a.settings[id].buttons))}}`)
  parts.push(ctaRules([ANY_PREVIEW]))
  // PR-53: the Owner's preview of the Default (everyday) pair — the two homepage buttons only.
  parts.push(`${previewSel(EVERYDAY_PREVIEW_ID)}{${pairVars(choicePair(a.settings.everyday))}}`)
  parts.push(ctaRules([previewSel(EVERYDAY_PREVIEW_ID)], true))
  if (a.active) {
    parts.push(`${LIVE}{${vars(a.active, a.fx, choicePair(a.settings[a.active].buttons))}}`)
    parts.push(ctaRules([LIVE]))
    parts.push(stripRules(LIVE, a.settings[a.active].strip))
  } else if (!everydayIsStart(a.settings)) {
    // PR-53: no theme → the Owner's everyday pair on the two homepage buttons.
    // At its starting value nothing is written: the page's own classes (pixel-identical).
    parts.push(`${LIVE}{${pairVars(choicePair(a.settings.everyday))}}`)
    parts.push(ctaRules([LIVE], true))
  }
  return parts.filter(Boolean).join('\n') + '\n'
}

/** Is the Default (everyday) pair still today's homepage look? */
export function everydayIsStart(s: ThemeSettings): boolean {
  return samePair(s.everyday, presetChoice(EVERYDAY_PRESET))
}

/** The Owner's unsaved preview colours (the Owner-only preview route hands
 *  them over; they override the public stylesheet's preview block). */
export function previewPairCss(id: PreviewId, choice: ButtonChoice): string {
  return `${previewSel(id)}{${pairVars(choicePair(choice))}}`
}

/** The preview's strip rules (the Owner-only preview route hands them over). */
export function previewStripCss(id: ThemeId, strip: ThemeSetting['strip']): string {
  return stripRules(previewSel(id), strip)
}
