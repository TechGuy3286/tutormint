'use client'

import { Fragment, useMemo } from 'react'
import { ChevronDown } from 'lucide-react'

import JobCard, { type JobCardData } from '@/components/JobCard'
import InlineAd from '@/components/ads/InlineAd'
import type { ApplyBlock } from '@/lib/applyBlock'
import { groupHeading, groupSchoolPostings, orderByRank } from '@/lib/compactBrowseCore'
import { useViewerJobs } from '@/components/viewer/ViewerJobsProvider'

// PR-39 (owner, 28 Dec 2026): the compact tuition list on Browse tuitions and
// the city tuition pages. Same-school postings (same school, same city, within
// 14 days) fold into one "<School>, <City>: N openings ▾" card — a native
// <details>, so every tuition's own card and link are in the server HTML even
// while it is closed. A signed-in tutor on a cached page gets their own areas
// first, then their city (`reorder`), from /api/viewer/jobs — the HTML stays
// the same for everyone.

export type ListJob = JobCardData & { applied?: boolean; applyBlock?: ApplyBlock | null; matchesYou?: boolean }

export default function CompactJobList({
  jobs,
  signedIn,
  showApply,
  saveable = false,
  savedIds = [],
  viewerCity = null,
  viewerCities = null,
  viewerJobTypes = null,
  reorder = false,
  ads = [],
  adEvery = 0,
  adOffset = 0,
  inlineAd = false,
}: {
  jobs: ListJob[]
  signedIn: boolean
  showApply: boolean
  saveable?: boolean
  savedIds?: readonly string[]
  viewerCity?: string | null
  viewerCities?: readonly string[] | null
  viewerJobTypes?: readonly string[] | null
  /** Order by the signed-in tutor's areas / city once /api/viewer/jobs answers. */
  reorder?: boolean
  /** Inline ads after every `adEvery` list positions: ads[k] is the k-th
   *  (0-based, counted from the top of the page); missing = none. */
  ads?: React.ReactNode[]
  adEvery?: number
  /** Positions already shown above (Load more continues the ad count). */
  adOffset?: number
  /** Load more: draw the client inline ad itself (index k) instead of `ads`. */
  inlineAd?: boolean
}) {
  const { payload } = useViewerJobs()
  const rank = reorder && payload?.signedIn && payload.isTutor ? payload.rank : undefined
  const items = useMemo(() => {
    const grouped = groupSchoolPostings(jobs)
    return rank ? orderByRank(grouped, rank) : grouped
  }, [jobs, rank])
  const saved = useMemo(() => new Set(savedIds), [savedIds])

  const card = (j: ListJob) => (
    <JobCard
      key={j.id}
      compact
      job={j}
      signedIn={signedIn}
      showApply={showApply}
      applied={!!j.applied}
      applyBlock={j.applyBlock ?? null}
      matchesYou={!!j.matchesYou}
      viewerCity={viewerCity}
      viewerCities={viewerCities}
      viewerJobTypes={viewerJobTypes}
      saveable={saveable}
      initiallySaved={saved.has(j.id)}
      headingLevel="h2"
    />
  )

  return (
    <div className="space-y-2.5">
      {items.map((it, i) => {
        const position = adOffset + i + 1
        const k = adEvery > 0 && position % adEvery === 0 ? position / adEvery - 1 : -1
        const ad = k < 0 ? null : inlineAd ? <InlineAd audience="tutors" index={k + 1} headingLevel="h2" /> : (ads[k] ?? null)
        return (
          <Fragment key={it.kind === 'job' ? it.job.id : it.key}>
            {it.kind === 'job' ? (
              card(it.job)
            ) : (
              <details data-school-group="" className="group rounded-2xl border border-tm-navy/20 bg-white">
                <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-black text-tm-navy [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0">{groupHeading(it.school, it.city, it.jobs.length)}</span>
                  <ChevronDown aria-hidden size={18} className="shrink-0 transition-transform group-open:rotate-180" />
                </summary>
                <div data-group-body="" className="space-y-2 border-t border-gray-100 p-2">
                  {it.jobs.map(card)}
                </div>
              </details>
            )}
            {ad}
          </Fragment>
        )
      })}
    </div>
  )
}
