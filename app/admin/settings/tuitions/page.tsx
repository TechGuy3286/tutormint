import { requireOwnerOnly } from '@/lib/adminAuth'
import { loadPauseAfterDays } from '@/lib/tuitionPauseSetting'
import { PAUSE_AFTER_MAX_DAYS, PAUSE_AFTER_MIN_DAYS } from '@/lib/tuitionStatus'
import TuitionPauseForm from './TuitionPauseForm'
import { loadSnowfallOn } from '@/lib/holidaySnowSetting'
import { loadFireworksOn } from '@/lib/holidayFireworksSetting'
import SeasonalThemesForm from './SeasonalThemesForm'
import { loadThemeSettings } from '@/lib/seasonalThemesSetting'
import { activeTheme } from '@/lib/seasonalThemesCore'
import { requestNowMs } from '@/lib/insightsCore'

// Admin → Settings → Tuition postings (PR-31 Part A). STRICTLY the single
// Owner: every other role, the Project Managers included, never sees the menu
// item and is sent away from this page; the API answers them 403 and the
// database refuses their write. One field: "Pause open tuitions after N days".

export const dynamic = 'force-dynamic'

export default async function TuitionSettingsPage() {
  await requireOwnerOnly()
  const [days, snow, fireworks, themes] = await Promise.all([loadPauseAfterDays(), loadSnowfallOn(), loadFireworksOn(), loadThemeSettings()])
  return (
    <div className="mx-auto max-w-xl space-y-5" data-tuition-settings="">
      <header className="space-y-1">
        <h1 className="text-lg font-black text-tm-navy">Tuition postings</h1>
        <p className="text-xs text-gray-600">
          Open tuitions pause on their own this many days after they were posted or last reopened. Pausing never deletes
          anything: a paused tuition leaves Browse and can be reopened by staff, and reopening starts its count again.
        </p>
      </header>
      <TuitionPauseForm initial={days} min={PAUSE_AFTER_MIN_DAYS} max={PAUSE_AFTER_MAX_DAYS} />
      {/* PR-51: Seasonal themes (Owner only) — six themes with dates, greeting
          strip, effects and Preview; Winter keeps the PR-41 snowfall and PR-50
          fireworks switches. */}
      <SeasonalThemesForm settings={themes} active={activeTheme(themes, requestNowMs())} snow={snow} fireworks={fireworks} />
    </div>
  )
}
