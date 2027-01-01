import { requireOwnerOnly } from '@/lib/adminAuth'
import { loadPauseAfterDays } from '@/lib/tuitionPauseSetting'
import { PAUSE_AFTER_MAX_DAYS, PAUSE_AFTER_MIN_DAYS } from '@/lib/tuitionStatus'
import TuitionPauseForm from './TuitionPauseForm'
import { loadSnowfallOn } from '@/lib/holidaySnowSetting'
import { loadFireworksOn } from '@/lib/holidayFireworksSetting'
import HolidaySnowForm from './HolidaySnowForm'

// Admin → Settings → Tuition postings (PR-31 Part A). STRICTLY the single
// Owner: every other role, the Project Managers included, never sees the menu
// item and is sent away from this page; the API answers them 403 and the
// database refuses their write. One field: "Pause open tuitions after N days".

export const dynamic = 'force-dynamic'

export default async function TuitionSettingsPage() {
  await requireOwnerOnly()
  const [days, snow, fireworks] = await Promise.all([loadPauseAfterDays(), loadSnowfallOn(), loadFireworksOn()])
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
      {/* PR-41 Part A: Seasonal — the holiday snowfall switch (Owner only); PR-50 adds the fireworks switch beside it. */}
      <HolidaySnowForm initial={snow} fireworks={fireworks} />
    </div>
  )
}
