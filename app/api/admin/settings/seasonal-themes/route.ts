import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'
import { refuseUnlessOwner } from '@/lib/ownerGuard'
import { loadThemeSettings, saveThemeSetting } from '@/lib/seasonalThemesSetting'
import { activeTheme, THEME_IDS, STRIP_ICONS, STRIP_TEXT_MAX } from '@/lib/seasonalThemesCore'
import { parseBody, z } from '@/lib/validate'

// /api/admin/settings/seasonal-themes — PR-51 Part C. The Owner's Seasonal
// themes: GET every theme's setting and the active one; POST one theme's
// On/Off, dates (Pakistan time; null = the default dates), greeting strip and
// effect switches. STRICTLY the single Owner (the Settings → Tuition postings
// gate): everyone else gets 403 and the Owner is told of the attempt; the
// database refuses their write too (migration 268). Audited
// settings.seasonal_theme. Winter's snow / fireworks keep their own routes.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const Local = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)

const Body = z.object({
  theme: z.enum(THEME_IDS),
  on: z.boolean(),
  window: z.object({ start: Local, end: Local }).nullable(),
  strip: z.object({ on: z.boolean(), text: z.string().max(STRIP_TEXT_MAX * 3), icon: z.enum(STRIP_ICONS) }),
  effects: z.object({ sparkle: z.boolean().optional(), bunting: z.boolean().optional() }).optional(),
})

async function gateOwner(what: string) {
  const gate = await checkAdminRole(...SCREEN_ACCESS.tuitionSettings)
  if (!gate.ok) return { refused: NextResponse.json({ error: gate.error }, { status: gate.status }) }
  const refused = await refuseUnlessOwner(gate.actor, what)
  if (refused) return { refused }
  return { actor: gate.actor }
}

export async function GET() {
  const g = await gateOwner('open Settings → Seasonal themes')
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
  const r = await saveThemeSetting(g.actor!, b.theme, { on: b.on, window: b.window, strip: b.strip, effects: b.effects })
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  const settings = await loadThemeSettings()
  return NextResponse.json({ success: true, changed: r.changed, active: activeTheme(settings, Date.now()) })
}
