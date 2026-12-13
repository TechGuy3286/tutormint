import { requireAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'
import { loadPausedTuitions, type PausedFilters } from '@/lib/pausedTuitions'
import { pauseBacklogStatus } from '@/lib/tuitionPause'
import { formatDate } from '@/lib/datetime'
import PausedClient from './PausedClient'
import { loadPauseAfterDays } from '@/lib/tuitionPauseSetting'
import { liveDaysLabel } from '@/lib/tuitionStatus'

// Marketplace → Paused tuitions (owner, 8 Oct 2026). Every role that can post
// tuitions. Auto-paused tuitions newest first, filters, Resume one or many, and
// the backlog's progress while the 20-day rule works through the old tuitions.

export const dynamic = 'force-dynamic'

type SP = { city?: string; age?: string; apps?: string; reason?: string }

export default async function PausedTuitionsPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireAdminRole(...SCREEN_ACCESS.pausedTuitions)
  const sp = await searchParams
  const filters: PausedFilters = {
    city: sp.city ?? '',
    age: sp.age === 'week' || sp.age === 'older' ? sp.age : '',
    apps: sp.apps === 'with' || sp.apps === 'without' ? sp.apps : '',
    // "No contact number" (owner, 12 Oct 2026): tuitions paused for having no parent number.
    reason: sp.reason === 'no_contact' ? 'no_contact' : '',
  }
  const [{ rows, cities }, backlog, liveDays] = await Promise.all([loadPausedTuitions(filters), pauseBacklogStatus(), loadPauseAfterDays()])
  const next = new Date(backlog.nextBatch)
  const backlogLine =
    backlog.left > 0
      ? `Backlog: ${backlog.left} left · next batch ${formatDate(next.toISOString())} 03:00 UTC (08:00 Pakistan)`
      : `Backlog cleared — open tuitions pause ${liveDaysLabel(liveDays)} after they were posted or reopened.`
  return <PausedClient rows={rows} cities={cities} filters={filters} backlogLine={backlogLine} liveDays={liveDays} />
}
