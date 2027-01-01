import 'server-only'

// lib/seasonalThemesSetting.ts — PR-51 Part C (owner, 1 Jan 2027).
//
// THE one place the Seasonal themes setting is read and written
// (app_settings 'seasonal.themes', JSON text). No row = the defaults in code
// (lib/seasonalThemesCore) — nothing is written until the Owner saves a theme.
// Owner only: the page (requireOwnerOnly), the routes (403 + the blocked-attempt
// alert) and the database (migration 268 restrictive policies on read and
// write). Every change is in Audit (settings.seasonal_theme: which theme, which
// parts changed, on/off and dates from → to — never the greeting's words).
//
// The Winter effects keep their own PR-41 / PR-50 switches (lib/holidaySnowSetting,
// lib/holidayFireworksSetting).

import { createAdminClient } from '@/lib/supabase/admin'
import { memoize, invalidateMemoTag } from '@/lib/memoCache'
import { logAdminAction } from '@/lib/auditLog'
import type { AdminActor } from '@/lib/adminAuth'
import { loadSnowfallOn } from '@/lib/holidaySnowSetting'
import { loadFireworksOn } from '@/lib/holidayFireworksSetting'
import {
  THEMES_KEY,
  STRIP_ICONS,
  THEME_EFFECTS,
  activeTheme,
  choiceLabel,
  choiceProblem,
  cleanStripText,
  normaliseWindow,
  parseButtonChoice,
  samePair,
  DEFAULT_YEARLY,
  parseThemeSettings,
  serialiseThemeSettings,
  stripTextProblem,
  themeEffects,
  windowProblem,
  type ButtonChoice,
  type EffectId,
  type StripIcon,
  type ThemeId,
  type ThemeSetting,
  type ThemeSettings,
} from '@/lib/seasonalThemesCore'

const TAG = 'seasonal-themes'

/** Every theme's setting (defaults where the Owner saved nothing). Memoised 60 s per server. */
export const loadThemeSettings = memoize(
  async (): Promise<ThemeSettings> => {
    const admin = createAdminClient()
    if (!admin) return parseThemeSettings(null)
    const { data, error } = await admin.from('app_settings').select('value').eq('key', THEMES_KEY).maybeSingle()
    if (error) return parseThemeSettings(null)
    return parseThemeSettings((data?.value as string | null) ?? null)
  },
  ['seasonal-themes'],
  { revalidate: 60, tags: [TAG] },
)

export type SeasonNow = { active: ThemeId | null; settings: ThemeSettings; fx: EffectId[] }

/** What is on right now, for everyone (the stylesheet and /api/seasonal). */
export async function loadSeasonNow(nowMs = Date.now()): Promise<SeasonNow> {
  const settings = await loadThemeSettings()
  const active = activeTheme(settings, nowMs)
  const winter = active === 'winter' ? await Promise.all([loadSnowfallOn(), loadFireworksOn()]) : [false, false]
  return { active, settings, fx: themeEffects(active, settings, { snowOn: winter[0], fireworksOn: winter[1] }, nowMs) }
}

/** One theme's save from the Owner's form. */
export type ThemeInput = {
  on: boolean
  /** null = the default dates (every year; none for Ramadan / the Eids). */
  window: { start: string; end: string } | null
  strip: { on: boolean; text: string; icon: string }
  effects?: { sparkle?: boolean; bunting?: boolean }
  /** PR-53: "Repeats every year" (missing = keep as it is). */
  repeat?: boolean
  /** PR-53: the button colours (missing = keep as they are). */
  buttons?: { preset: string; c1: string; c2: string }
}

export type ThemeSaveResult = { ok: true; changed: string[] } | { ok: false; status: number; error: string }

export async function saveThemeSetting(actor: AdminActor, id: ThemeId, input: ThemeInput): Promise<ThemeSaveResult> {
  if (actor?.adminRole !== 'owner') return { ok: false, status: 403, error: 'Only the Owner can change this.' }
  const wp = windowProblem(input.window)
  if (wp) return { ok: false, status: 400, error: wp }
  const tp = stripTextProblem(input.strip.text)
  if (tp) return { ok: false, status: 400, error: tp }
  if (!(STRIP_ICONS as readonly string[]).includes(input.strip.icon)) return { ok: false, status: 400, error: 'Choose an icon.' }
  const bp = input.buttons ? choiceProblem(input.buttons) : null
  if (bp) return { ok: false, status: 400, error: bp }
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now.' }

  invalidateMemoTag(TAG)
  const all = await loadThemeSettings()
  const from = all[id]
  // PR-53: a theme with no dates (Ramadan, the Eids) shows "Off until dates
  // are set" and its On / Off switch is disabled — it cannot be switched.
  if (!input.window && !DEFAULT_YEARLY[id] && input.on !== from.on)
    return { ok: false, status: 400, error: 'Enter both a start and an end date first.' }
  const dates = normaliseWindow(id, input.window, input.repeat ?? (input.window ? from.repeat : true))
  const to: ThemeSetting = {
    on: input.on,
    window: dates.window,
    repeat: dates.repeat,
    buttons: (input.buttons && parseButtonChoice(input.buttons)) || from.buttons,
    strip: { on: input.strip.on, text: cleanStripText(input.strip.text), icon: input.strip.icon as StripIcon },
    effects: {},
  }
  for (const e of THEME_EFFECTS[id]) if (e === 'sparkle' || e === 'bunting') to.effects[e] = input.effects?.[e] !== false

  const changed: string[] = []
  if (from.on !== to.on) changed.push('on')
  if (JSON.stringify(from.window) !== JSON.stringify(to.window)) changed.push('dates')
  if (from.repeat !== to.repeat) changed.push('repeat')
  if (!samePair(from.buttons, to.buttons) || from.buttons.preset !== to.buttons.preset) changed.push('buttons')
  if (from.strip.on !== to.strip.on) changed.push('strip')
  if (from.strip.text !== to.strip.text) changed.push('strip_text')
  if (from.strip.icon !== to.strip.icon) changed.push('strip_icon')
  for (const e of ['sparkle', 'bunting'] as const) if (THEME_EFFECTS[id].includes(e) && (from.effects[e] !== false) !== (to.effects[e] !== false)) changed.push(e)
  if (changed.length === 0) return { ok: true, changed }

  const next: ThemeSettings = { ...all, [id]: to }
  const { error } = await admin
    .from('app_settings')
    .upsert({ key: THEMES_KEY, value: serialiseThemeSettings(next), updated_at: new Date().toISOString(), updated_by: actor.id }, { onConflict: 'key' })
  if (error) return { ok: false, status: 400, error: 'That did not save. Please try again.' }
  invalidateMemoTag(TAG)
  await logAdminAction({
    actorId: actor.id,
    actorRole: actor.adminRole,
    actorEmail: actor.email,
    action: 'settings.seasonal_theme',
    targetType: 'app_setting',
    targetId: THEMES_KEY,
    detail: {
      theme: id,
      changed,
      ...(changed.includes('on') ? { from: from.on ? 'on' : 'off', to: to.on ? 'on' : 'off' } : {}),
      ...(changed.includes('dates') ? { datesFrom: from.window ?? 'default', datesTo: to.window ?? 'default' } : {}),
      ...(changed.includes('repeat') ? { repeatFrom: from.repeat, repeatTo: to.repeat } : {}),
      ...(changed.includes('buttons') ? { buttonsFrom: choiceLabel(from.buttons), buttonsTo: choiceLabel(to.buttons) } : {}),
      ...(changed.includes('strip') ? { stripFrom: from.strip.on ? 'on' : 'off', stripTo: to.strip.on ? 'on' : 'off' } : {}),
    },
  })
  return { ok: true, changed }
}

/** PR-53: the Default (everyday) pair — the two homepage buttons whenever no
 *  theme is active. Owner only; audited settings.seasonal_theme (theme
 *  'default', colours from → to). */
export async function saveEverydayButtons(actor: AdminActor, input: { preset: string; c1: string; c2: string }): Promise<ThemeSaveResult> {
  if (actor?.adminRole !== 'owner') return { ok: false, status: 403, error: 'Only the Owner can change this.' }
  const bp = choiceProblem(input)
  if (bp) return { ok: false, status: 400, error: bp }
  const to = parseButtonChoice(input) as ButtonChoice
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now.' }
  invalidateMemoTag(TAG)
  const all = await loadThemeSettings()
  const from = all.everyday
  if (samePair(from, to) && from.preset === to.preset) return { ok: true, changed: [] }
  const next: ThemeSettings = { ...all, everyday: to }
  const { error } = await admin
    .from('app_settings')
    .upsert({ key: THEMES_KEY, value: serialiseThemeSettings(next), updated_at: new Date().toISOString(), updated_by: actor.id }, { onConflict: 'key' })
  if (error) return { ok: false, status: 400, error: 'That did not save. Please try again.' }
  invalidateMemoTag(TAG)
  await logAdminAction({
    actorId: actor.id,
    actorRole: actor.adminRole,
    actorEmail: actor.email,
    action: 'settings.seasonal_theme',
    targetType: 'app_setting',
    targetId: THEMES_KEY,
    detail: { theme: 'default', changed: ['buttons'], buttonsFrom: choiceLabel(from), buttonsTo: choiceLabel(to) },
  })
  return { ok: true, changed: ['buttons'] }
}
