import { NextResponse } from 'next/server'
import { CACHE_PUBLIC_SWITCH } from '@/lib/publicCacheCore'
import { isSnowSeason } from '@/lib/holidaySnowCore'
import { loadSnowfallOn } from '@/lib/holidaySnowSetting'

// /api/seasonal (PR-41 Part A) — is the holiday snowfall on right now? The
// same answer for every visitor (the season by Pakistan time + the Owner's
// switch), so the CDN keeps it a few minutes. Asked by the browser only in the
// season, after the page has loaded; the page HTML never depends on it.

export const dynamic = 'force-dynamic'

export async function GET() {
  const snow = isSnowSeason(Date.now()) && (await loadSnowfallOn())
  return NextResponse.json({ snow }, { headers: { 'Cache-Control': CACHE_PUBLIC_SWITCH } })
}
