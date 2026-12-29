import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import JobCard, { type JobCardData } from '@/components/JobCard'
import type { ApplyBlock } from '@/lib/applyBlock'
import { tuitionsWaitingTitle } from '@/lib/tuitionsWaitingCore'

// PR-42 "Apply first, verify at the moment of action" — the unpaid tutor's top
// card: "[N] tuitions in [City] are waiting for you", three matching tuitions
// (the PR-39 compact card with "Matches you") and "See all N →". N is the real
// count from the tutor feed's rule (lib/jobFeed tutorFeed — the same number as
// "Tuitions for you"), never inflated; with none in their city the feed's own
// nearby-city wording is used. Apply is the normal button: an unpaid tutor's
// tap opens the "Verify your account to apply" sheet.

export default function TuitionsWaitingCard({
  total,
  city,
  level,
  fallback,
  jobs,
  blocks,
  appliedIds,
  href = '/browse/tuitions',
}: {
  total: number
  city: string | null
  level: 1 | 2 | 3
  fallback: string | null
  jobs: JobCardData[]
  blocks: Record<string, ApplyBlock | null>
  appliedIds: string[]
  href?: string
}) {
  const title = tuitionsWaitingTitle({ total, city, level, fallback })
  return (
    <section data-tuitions-waiting="" className="space-y-3 rounded-2xl border border-tm-green-deep/30 bg-white p-4">
      <h2 className="text-base font-black leading-snug text-tm-navy">{title}</h2>
      {jobs.length > 0 && (
        <ul className="space-y-2">
          {jobs.map((j) => (
            <li key={j.id}>
              <JobCard
                job={j}
                compact
                signedIn
                showApply
                matchesYou={level !== 3}
                applied={appliedIds.includes(j.id)}
                applyBlock={blocks[j.id] ?? null}
              />
            </li>
          ))}
        </ul>
      )}
      {total > 0 && (
        <Link
          href={href}
          className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-tm-green-deep px-4 text-sm font-black text-tm-green-deep hover:bg-tm-tint-green"
        >
          See all {total} <ArrowRight aria-hidden size={16} />
        </Link>
      )}
    </section>
  )
}
