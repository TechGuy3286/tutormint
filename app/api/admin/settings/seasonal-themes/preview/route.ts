import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'
import { logAdminAction } from '@/lib/auditLog'
import { refuseUnlessOwner } from '@/lib/ownerGuard'
import { loadSnowfallOn } from '@/lib/holidaySnowSetting'
import { loadFireworksOn } from '@/lib/holidayFireworksSetting'
import { loadThemeSettings } from '@/lib/seasonalThemesSetting'
import {
  BUTTON_PRESETS,
  EVERYDAY_PREVIEW_ID,
  PREVIEW_COOKIE,
  THEME_IDS,
  THEME_LABEL,
  choiceLabel,
  choiceProblem,
  isPreviewId,
  parseButtonChoice,
  previewPairCss,
  previewStripCss,
  themeEffects,
} from '@/lib/seasonalThemesCore'
import { parseBody, z } from '@/lib/validate'

// /api/admin/settings/seasonal-themes/preview — PR-51 Part C.6. The Owner
// previews any theme on the live site for THEIR OWN browser only:
//   POST   { theme }  (Owner only) sets the tm_theme_preview cookie (the theme
//          id, 2 hours); the head script marks <html data-tm-preview> before
//          paint, so the theme's button colours show at once. Audited
//          settings.seasonal_theme_preview.
//   GET    (Owner only) the preview's greeting strip and effects, for the
//          browser's small "Preview: <theme> · Exit" bar. Anyone else: 403 —
//          and the browser clears the cookie, so a visitor never sees a preview.
//   DELETE clears the cookie (Exit) — for anyone, it only ever removes.
//
// PR-53: Preview shows the colours chosen on the form BEFORE Save — the POST
// may carry the pair (a preset or two custom colours); it sits in a second,
// http-only cookie that only this Owner-only GET reads, and the GET's CSS
// overrides the public stylesheet's preview colours. 'default' previews the
// Default (everyday) pair on the two homepage buttons.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_AGE_S = 2 * 3600

const PAIR_COOKIE = 'tm_theme_preview_pair'
const Body = z.object({
  theme: z.enum([...THEME_IDS, EVERYDAY_PREVIEW_ID]),
  buttons: z.object({ preset: z.enum([...BUTTON_PRESETS, 'custom']), c1: z.string().max(16), c2: z.string().max(16) }).optional(),
})

const EVERYDAY_LABEL = 'Default (everyday)'

export async function POST(request: Request) {
  const gate = await checkAdminRole(...SCREEN_ACCESS.seasonalThemes)
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status })
  const refused = await refuseUnlessOwner(gate.actor, 'preview a seasonal theme')
  if (refused) return refused
  const parsed = await parseBody(request, Body)
  if (!parsed.ok) return parsed.response
  const buttons = parsed.data.buttons
  const problem = buttons ? choiceProblem(buttons) : null
  if (problem) return NextResponse.json({ error: problem }, { status: 400 })
  const pair = buttons ? parseButtonChoice(buttons) : null
  await logAdminAction({
    actorId: gate.actor.id,
    actorRole: gate.actor.adminRole,
    actorEmail: gate.actor.email,
    action: 'settings.seasonal_theme_preview',
    targetType: 'app_setting',
    targetId: 'seasonal.themes',
    detail: { theme: parsed.data.theme, ...(pair ? { buttons: choiceLabel(pair) } : {}) },
  })
  const res = NextResponse.json({ success: true, href: '/' })
  res.cookies.set(PREVIEW_COOKIE, parsed.data.theme, { path: '/', maxAge: MAX_AGE_S, sameSite: 'lax', secure: true, httpOnly: false })
  if (pair) res.cookies.set(PAIR_COOKIE, `${pair.preset}.${pair.c1.slice(1)}.${pair.c2.slice(1)}`, { path: '/', maxAge: MAX_AGE_S, sameSite: 'lax', secure: true, httpOnly: true })
  else res.cookies.set(PAIR_COOKIE, '', { path: '/', maxAge: 0 })
  return res
}

export async function GET() {
  const gate = await checkAdminRole(...SCREEN_ACCESS.seasonalThemes)
  // No alert here: a stale or hand-made cookie just ends the preview.
  if (!gate.ok || gate.actor.adminRole !== 'owner') {
    const res = NextResponse.json({ error: 'No preview.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } })
    res.cookies.set(PREVIEW_COOKIE, '', { path: '/', maxAge: 0 })
    res.cookies.set(PAIR_COOKIE, '', { path: '/', maxAge: 0 })
    return res
  }
  const jar = await cookies()
  const theme = jar.get(PREVIEW_COOKIE)?.value
  if (!isPreviewId(theme)) return NextResponse.json({ error: 'No preview.' }, { status: 404, headers: { 'Cache-Control': 'no-store' } })
  // The unsaved colours chosen on the form (if any).
  const [preset, c1, c2] = (jar.get(PAIR_COOKIE)?.value ?? '').split('.')
  const pair = preset ? parseButtonChoice({ preset, c1: `#${c1 ?? ''}`, c2: `#${c2 ?? ''}` }) : null
  const pairCss = pair ? previewPairCss(theme, pair) : ''
  if (theme === EVERYDAY_PREVIEW_ID)
    return NextResponse.json({ theme, label: EVERYDAY_LABEL, css: pairCss, fx: [] }, { headers: { 'Cache-Control': 'no-store' } })
  const settings = await loadThemeSettings()
  const [snowOn, fireworksOn] = theme === 'winter' ? await Promise.all([loadSnowfallOn(), loadFireworksOn()]) : [false, false]
  // A preview shows the theme's effects as switched, whatever today's date.
  const fx = themeEffects(theme, settings, { snowOn, fireworksOn }, Date.now())
  return NextResponse.json(
    { theme, label: THEME_LABEL[theme], css: previewStripCss(theme, settings[theme].strip) + pairCss, fx },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export async function DELETE() {
  const res = NextResponse.json({ success: true })
  res.cookies.set(PREVIEW_COOKIE, '', { path: '/', maxAge: 0 })
  res.cookies.set(PAIR_COOKIE, '', { path: '/', maxAge: 0 })
  return res
}
