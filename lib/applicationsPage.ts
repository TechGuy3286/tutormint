import 'server-only'

// lib/applicationsPage.ts — everything Admin → Applications reads, in ONE
// parallel step (PR-30 Part D). PR-29 measured the page at 13–18 s: about seven
// reads ran one after another, each fast in the database, so nearly all the
// time was round trips. Now:
//   • the board's rows come from one database call (admin_applications_board,
//     migration 252 — lib/applicationTracking loadApplicationBoard), with the
//     tutors' pictures in it (the page read them AFTER the board before);
//   • the Forward to parents inputs from one call (admin_forward_inputs);
//   • templates, the support number and the date chips (lib/counts, held a
//     minute) run beside them.
// Same rows, same order, same counts — scripts/time-applications.ts compares
// the output with a snapshot taken before the change.

import { loadApplicationBoard, type ApplicationBoard } from '@/lib/applicationTracking'
import { loadForwardBoard, type ForwardBoard } from '@/lib/applicantForwards'
import { loadAppTemplates, loadSupportWhatsApp } from '@/lib/applicationTemplates'
import { applicationDateCountsStored } from '@/lib/counts'
import type { CountPeriod } from '@/lib/countsCore'

export type ApplicationsPageData = {
  board: ApplicationBoard
  forward: ForwardBoard
  templates: Awaited<ReturnType<typeof loadAppTemplates>>
  supportDisplay: Awaited<ReturnType<typeof loadSupportWhatsApp>>
  dateCounts: Record<CountPeriod, number> | null
}

export async function loadApplicationsPage(nowMs: number): Promise<ApplicationsPageData> {
  const [board, forward, templates, supportDisplay, dateCounts] = await Promise.all([
    loadApplicationBoard(),
    loadForwardBoard(),
    loadAppTemplates(),
    loadSupportWhatsApp(),
    // PR-31: the stored copy (1-minute cron), else the counts themselves.
    applicationDateCountsStored(nowMs).catch(() => null),
  ])
  return { board, forward, templates, supportDisplay, dateCounts }
}
