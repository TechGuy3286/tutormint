import { NextResponse } from 'next/server'
import { CACHE_PUBLIC_SWITCH } from '@/lib/publicCacheCore'
import { loadSeasonNow } from '@/lib/seasonalThemesSetting'

// /api/seasonal (PR-41 Part A, PR-50, PR-51) — which seasonal theme is on right
// now and which of its effects show: { theme, snow, fireworks, sparkle,
// bunting }. The same answer for every visitor (Pakistan time + the Owner's
// settings and switches), so the CDN keeps it a few minutes. Since PR-51 the
// theme stylesheet (/api/seasonal/theme) carries the same facts for the
// browser; this stays as the plain JSON answer. The page HTML never depends on it.

export const dynamic = 'force-dynamic'

export async function GET() {
  const { active, fx } = await loadSeasonNow(Date.now())
  const snow = fx.includes('snow')
  const fireworks = fx.includes('fireworks')
  return NextResponse.json(
    { theme: active, snow, fireworks, sparkle: fx.includes('sparkle'), bunting: fx.includes('bunting') },
    { headers: { 'Cache-Control': CACHE_PUBLIC_SWITCH } },
  )
}
