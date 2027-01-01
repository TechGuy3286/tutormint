import { NextResponse } from 'next/server'
import { CACHE_PUBLIC_SWITCH } from '@/lib/publicCacheCore'
import { isSnowSeason } from '@/lib/holidaySnowCore'
import { loadSnowfallOn } from '@/lib/holidaySnowSetting'
import { isFireworksTime } from '@/lib/holidayFireworksCore'
import { loadFireworksOn } from '@/lib/holidayFireworksSetting'

// /api/seasonal (PR-41 Part A, PR-50) — are the holiday snowfall and the New
// Year fireworks on right now? The same answer for every visitor (the season /
// end date by Pakistan time + the Owner's switches), so the CDN keeps it a few
// minutes. Asked by the browser only in the season, after the page has loaded;
// the page HTML never depends on it.

export const dynamic = 'force-dynamic'

export async function GET() {
  const now = Date.now()
  const [snow, fireworks] = await Promise.all([
    isSnowSeason(now) ? loadSnowfallOn() : false,
    isFireworksTime(now) ? loadFireworksOn() : false,
  ])
  return NextResponse.json({ snow, fireworks }, { headers: { 'Cache-Control': CACHE_PUBLIC_SWITCH } })
}
