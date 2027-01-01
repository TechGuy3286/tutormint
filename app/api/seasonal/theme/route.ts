import { CACHE_PUBLIC_SWITCH } from '@/lib/publicCacheCore'
import { parseThemeSettings, themeCss } from '@/lib/seasonalThemesCore'
import { loadSeasonNow } from '@/lib/seasonalThemesSetting'

// /api/seasonal/theme — PR-51 Part C. The seasonal theme STYLESHEET, linked in
// the root <head> (render-blocking, so the active theme's button colours and
// greeting strip are there at first paint — no flash, and the cached page HTML
// never changes). The same answer for every visitor (the Owner's theme
// settings + Pakistan time), so the CDN keeps it a few minutes and the browser
// a minute. With no active theme it carries only the Owner's preview colours —
// the brand colours stay. Never a cookie or header read.

export const dynamic = 'force-dynamic'

const FALLBACK_MS = 2500

export async function GET() {
  const now = Date.now()
  // A slow settings read must never hold up a page's first paint: after 2.5 s
  // answer with no live theme at all (brand colours), briefly cached.
  const season = await Promise.race([
    loadSeasonNow(now).catch(() => null),
    new Promise<null>((r) => setTimeout(() => r(null), FALLBACK_MS)),
  ])
  const css = season ? themeCss(season) : themeCss({ active: null, settings: parseThemeSettings(null), fx: [] })
  return new Response(css, {
    headers: {
      'Content-Type': 'text/css; charset=utf-8',
      'Cache-Control': season ? CACHE_PUBLIC_SWITCH : 'public, max-age=10, s-maxage=10',
    },
  })
}
