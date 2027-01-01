import { requireOwnerOnly } from '@/lib/adminAuth'
import { loadSnowfallOn } from '@/lib/holidaySnowSetting'
import { loadFireworksOn } from '@/lib/holidayFireworksSetting'
import { loadThemeSettings } from '@/lib/seasonalThemesSetting'
import { activeTheme } from '@/lib/seasonalThemesCore'
import { requestNowMs } from '@/lib/insightsCore'
import SeasonalThemesForm from './SeasonalThemesForm'

// Admin → Marketplace → Seasonal themes (PR-53: its own page; PR-51 put it
// under Tuition postings). STRICTLY the single Owner: every other role, the
// Project Managers included, never sees the menu item and is sent away from
// this page; the API answers them 403 and the database refuses their write
// (migration 268). Default (everyday) pair for the two homepage buttons, then
// six themes: dates (real, Pakistan time, "Repeats every year"), status,
// button colours, greeting strip, effects, Preview and Save.

export const dynamic = 'force-dynamic'

export default async function SeasonalThemesPage() {
  await requireOwnerOnly()
  const [snow, fireworks, themes] = await Promise.all([loadSnowfallOn(), loadFireworksOn(), loadThemeSettings()])
  const now = requestNowMs()
  return (
    <div className="mx-auto max-w-xl space-y-5" data-seasonal-themes-page="">
      <SeasonalThemesForm settings={themes} active={activeTheme(themes, now)} snow={snow} fireworks={fireworks} nowMs={now} />
    </div>
  )
}
