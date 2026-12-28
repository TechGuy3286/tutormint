'use client'

import { useMemo } from 'react'

import InfiniteFooter from '@/components/InfiniteFooter'
import type { JobCardData } from '@/components/JobCard'
import CompactJobList from '@/components/browse/CompactJobList'
import { useInfinite } from '@/lib/useInfinite'
import { CompactJobCardSkeletons } from '@/components/Skeletons'
import type { ApplyBlock } from '@/lib/applyBlock'

// Everything below the server-rendered first window of /browse/tuitions.
// The cards above are real HTML; these are the same component fed from JSON.
// PR-39: the compact list (same-school groups, "Matches you") as above.

export default function MoreJobs({
  params,
  initialCursor,
  total,
  serverCount,
  signedIn,
  showApply,
  adEvery,
  viewerCity = null,
  viewerCities = null,
  viewerJobTypes = null,
  saveable = false,
  savedIds = [],
  serverIds,
}: {
  params: Record<string, string>
  initialCursor: string | null
  total: number
  serverCount: number
  signedIn: boolean
  showApply: boolean
  adEvery: number
  viewerCity?: string | null
  viewerCities?: readonly string[] | null
  viewerJobTypes?: readonly string[] | null
  saveable?: boolean
  savedIds?: string[]
  /** Ids the server already rendered above — never shown again below. */
  serverIds?: string[]
}) {
  const storageKey = useMemo(
    // v2 (PR96): bust stale caches so no pre-masking/pre-hide list is re-served.
    // v5 (PR-39): items carry school_name / matchesYou.
    () => `tm:more:tuitions:v5:${new URLSearchParams(params).toString()}`,
    [params],
  )

  const { items, state, done, loadMore, sentinel } = useInfinite<
    JobCardData & { applied?: boolean; applyBlock?: ApplyBlock | null; matchesYou?: boolean }
  >({
    endpoint: '/api/browse/tuitions',
    params,
    initialCursor,
    storageKey,
    serverIds,
    // PR-08: Back from a tuition returns to the same place with every
    // "Load more" page; a fresh visit starts at the top.
    restoreMode: 'back',
  })

  return (
    <>
      {items.length > 0 && (
        <CompactJobList
          jobs={items}
          signedIn={signedIn}
          showApply={showApply}
          saveable={saveable}
          savedIds={savedIds}
          viewerCity={viewerCity}
          viewerCities={viewerCities}
          viewerJobTypes={viewerJobTypes}
          adEvery={adEvery}
          adOffset={serverCount}
          inlineAd
        />
      )}

      <InfiniteFooter
        state={state}
        done={done}
        loadMore={loadMore}
        sentinel={sentinel}
        loadedCount={serverCount + items.length}
        total={total}
        noun="tuitions"
        skeleton={<CompactJobCardSkeletons count={3} />}
      />
    </>
  )
}
