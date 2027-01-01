import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'
import { refuseUnlessOwner } from '@/lib/ownerGuard'
import { loadThemeSettings, saveEverydayButtons, saveThemeSetting } from '@/lib/seasonalThemesSetting'
import { activeTheme, BUTTON_PRESETS, EVERYDAY_PREVIEW_ID, THEME_IDS, STRIP_ICONS, STRIP_TEXT_MAX } from '@/lib/seasonalThemesCore'
import { parseBody, z } from '@/lib/validate'

// /api/admin/settings/seasonal-themes — PR-51 Part C; PR-53 its own page
// (Admin → Seasonal themes). The Owner's Seasonal themes: GET every theme's
// setting and the active one; POST one theme's On/Off, dates (Pakistan time;
// null = the default dates), "Repeats every year", button colours, greeting
// strip and effect switches — or (theme 'default') the Default (everyday)
// pair for the two homepage buttons. STRICTLY the single Owner
// (SCREEN_ACCESS.seasonalThemes, OWNER_ONLY_SCREENS): everyone else gets 403
// and the Owner is told of the attempt; the database refuses their write too
// (migration 268). Audited settings.seasonal_theme. Winter's snow / fireworks
// keep their own routes.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const Local = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
const Hex = z.string().max(16)
const Buttons = z.object({ preset: z.enum([...BUTTON_PRESETS, 'custom']), c1: Hex, c2: Hex })

const ThemeBody = z.object({
  theme: z.enum(THEME_IDS),
  on: z.boolean(),
  window: z.object({ start: Local, end: Local }).nullable(),
  repeat: z.boolean().optional(),
  buttons: Buttons.optional(),
  strip: z.object({ on: z.boolean(), text: z.string().max(STRIP_TEXT_MAX * 3), icon: z.enum(STRIP_ICONS) }),
  effects: z.object({ sparkle: z.boolean().optional(), bunting: z.boolean().optional() }).optional(),
})
const EverydayBody = z.object({ theme: z.literal(EVERYDAY_PREVIEW_ID), buttons: Buttons })
const Body = z.union([EverydayBody, ThemeBody])

async function gateOwner(what: string) {
  const gate = await checkAdminRole(...SCREEN_ACCESS.seasonalThemes)
  if (!gate.ok) return { refused: NextResponse.json({ error: gate.error }, { status: gate.status }) }
  const refused = await refuseUnlessOwner(gate.actor, what)
  if (refused) return { refused }
  return { actor: gate.actor }
}

export async function GET() {
  const g = await gateOwner('open Seasonal themes')
  if ('refused' in g && g.refused) return g.refused
  const settings = await loadThemeSettings()
  return NextResponse.json({ settings, active: activeTheme(settings, Date.now()) }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: Request) {
  const g = await gateOwner('change a seasonal theme')
  if ('refused' in g && g.refused) return g.refused
  const parsed = await parseBody(request, Body)
  if (!parsed.ok) return parsed.response
  const b = parsed.data
  const r =
    b.theme === EVERYDAY_PREVIEW_ID
      ? await saveEverydayButtons(g.actor!, b.buttons)
      : await saveThemeSetting(g.actor!, b.theme, { on: b.on, window: b.window, repeat: b.repeat, buttons: b.buttons, strip: b.strip, effects: b.effects })
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  const settings = await loadThemeSettings()
  return NextResponse.json({ success: true, changed: r.changed, active: activeTheme(settings, Date.now()) })
}
