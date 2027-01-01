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
// No server imports: scripts/test-pr51.ts tests every rule here.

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
  strip: { on: boolean; text: string; icon: StripIcon }
  /** sparkle / bunting switches (default On). */
  effects: { sparkle?: boolean; bunting?: boolean }
}
export type ThemeSettings = Record<ThemeId, ThemeSetting>

export const DEFAULT_STRIP: Record<ThemeId, { text: string; icon: StripIcon }> = {
  winter: { text: 'Happy New Year from TutorMint', icon: 'snowflake' },
  ramadan: { text: 'Ramadan Mubarak from TutorMint', icon: 'crescent' },
  eid_fitr: { text: 'Eid Mubarak from TutorMint', icon: 'crescent' },
  eid_adha: { text: 'Eid Mubarak from TutorMint', icon: 'crescent' },
  pakistan_day: { text: 'Happy Pakistan Day', icon: 'flag' },
  independence_day: { text: 'Happy Independence Day', icon: 'flag' },
}

export function defaultThemeSetting(id: ThemeId): ThemeSetting {
  return { on: true, window: null, strip: { on: true, ...DEFAULT_STRIP[id] }, effects: {} }
}

export function defaultThemeSettings(): ThemeSettings {
  return Object.fromEntries(THEME_IDS.map((id) => [id, defaultThemeSetting(id)])) as ThemeSettings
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
  const themes = raw && typeof raw === 'object' ? (raw as { themes?: Record<string, unknown> }).themes : null
  if (!themes || typeof themes !== 'object') return out
  for (const id of THEME_IDS) {
    const t = themes[id] as Partial<ThemeSetting> | undefined
    if (!t || typeof t !== 'object') continue
    const d = out[id]
    if (typeof t.on === 'boolean') d.on = t.on
    if (t.window && typeof t.window === 'object' && !windowProblem(t.window)) d.window = { start: t.window.start, end: t.window.end }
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
  return JSON.stringify({ v: 1, themes: s })
}

// ------------------------------------------------------------- what is on

/** Is this theme's window open now (its own dates, else the yearly default)? */
export function themeInWindow(id: ThemeId, t: ThemeSetting, nowMs: number): boolean {
  if (t.window) return windowActive(t.window, nowMs)
  const y = DEFAULT_YEARLY[id]
  return y ? yearlyActive(y, nowMs) : false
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
const previewSel = (id: ThemeId) => `html[${PREVIEW_ATTR}="${id}"]:not([${SEASON_OFF_ATTR}])`
const ANY_PREVIEW = `html[${PREVIEW_ATTR}]:not([${SEASON_OFF_ATTR}])`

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

function vars(id: ThemeId, fx: readonly EffectId[]): string {
  const p = THEME_PALETTE[id]
  return [
    `--tm-theme:${id}`,
    `--tm-fx:${fx.length ? fx.join(' ') : 'none'}`,
    ...buttonVars('c1', p.primary),
    ...buttonVars('c2', p.secondary),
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
function ctaRules(roots: string[]): string {
  const sel = (suffix: string) => roots.map((r) => `${r} .tm-cta${suffix}`).join(',')
  const live = ':not(:disabled):not([aria-disabled="true"])'
  return (
    `${sel('')}{${mapVars('c1')}}` +
    `${sel('.tm-cta-2')}{${mapVars('c2')}}` +
    `${sel(live)}{background-color:var(--tm-b-bg)!important;background-image:none!important;color:var(--tm-b-fg)!important;border-color:var(--tm-b-edge)!important;outline-color:var(--tm-b-ring)!important;--tm-glow:color-mix(in srgb,var(--tm-b-ring) 55%,transparent);box-shadow:${EDGE}!important}` +
    `${sel(`.tm-gloss${live}`)}{box-shadow:${GLOSS_REST}!important}` +
    `${sel(`.tm-gloss${live}:focus-visible`)}{box-shadow:${GLOSS_LIFT}!important}` +
    `${sel(`${live} .tm-glass-tile`)}{color:var(--tm-b-fg)!important;background:var(--tm-b-tile-bg)!important;border-color:var(--tm-b-tile-line)!important}` +
    `${sel(`${live}:active`)}{background-color:var(--tm-b-hover)!important;color:var(--tm-b-hover-fg)!important}` +
    `${sel(`${live}:active .tm-glass-tile`)}{color:var(--tm-b-hover-fg)!important}` +
    `@media (hover:hover){${sel(`${live}:hover`)}{background-color:var(--tm-b-hover)!important;color:var(--tm-b-hover-fg)!important}` +
    `${sel(`.tm-gloss${live}:hover`)}{box-shadow:${GLOSS_LIFT}!important}` +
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
  for (const id of THEME_IDS) parts.push(`${previewSel(id)}{${vars(id, [])}}`)
  parts.push(ctaRules([ANY_PREVIEW]))
  if (a.active) {
    parts.push(`${LIVE}{${vars(a.active, a.fx)}}`)
    parts.push(ctaRules([LIVE]))
    parts.push(stripRules(LIVE, a.settings[a.active].strip))
  }
  return parts.filter(Boolean).join('\n') + '\n'
}

/** The preview's strip rules (the Owner-only preview route hands them over). */
export function previewStripCss(id: ThemeId, strip: ThemeSetting['strip']): string {
  return stripRules(previewSel(id), strip)
}
