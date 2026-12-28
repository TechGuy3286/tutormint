import Link from 'next/link'

import { indexableCityPages, cityPagesCachedForLinks, cityPagePath } from '@/lib/cityJobs'

// The "Tuition jobs by city" link strip (owner, 6 Oct 2026, item 6): every city
// page that is indexable (3+ open tuitions), so the pages are linked from the
// footer, /browse/tuitions and the homepage and are never orphans. Server
// component; renders nothing when no city clears the threshold.

export default async function CityJobsLinks({
  variant = 'strip',
  heading = 'Tuition jobs by city',
}: {
  /** 'strip' — a compact labelled row; 'footer' — plain links for the footer
   *  column; 'list' (PR-39) — every city with its count as a card at the end of
   *  Browse tuitions, in the Popular searches area. */
  variant?: 'strip' | 'footer' | 'list'
  heading?: string
}) {
  // The strip links EVERY city that has an open tuition (owner, 16 Nov 2026);
  // the footer keeps the indexable ones (3+).
  const pages = variant === 'footer' ? await indexableCityPages() : await cityPagesCachedForLinks().catch(() => [])
  if (pages.length === 0) return null

  if (variant === 'footer') {
    return (
      <ul className="space-y-1">
        {pages.slice(0, 8).map((p) => (
          <li key={p.citySlug}>
            <Link href={cityPagePath(p.citySlug)} className="inline-flex min-h-[44px] items-center text-xs text-slate-300 hover:text-white">
              Tuition jobs in {p.city}
            </Link>
          </li>
        ))}
      </ul>
    )
  }

  if (variant === 'list') {
    return (
      <nav id="all-cities" aria-label={heading} data-all-cities="" className="scroll-mt-24 space-y-2 rounded-2xl border border-gray-200 bg-white p-4 sm:p-5">
        <p className="text-xs font-black text-tm-navy">{heading}</p>
        <ul className="flex flex-wrap gap-2">
          {pages.map((p) => (
            <li key={p.citySlug}>
              <Link href={cityPagePath(p.citySlug)} className="inline-flex min-h-[36px] items-center rounded-lg border border-gray-200 bg-tm-bg px-3 text-[11px] font-semibold text-tm-navy hover:border-tm-navy">
                {p.city} ({p.count})
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    )
  }

  return (
    <nav aria-label={heading} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-gray-500">
      <span className="font-bold text-tm-navy">{heading}:</span>
      {pages.map((p, i) => (
        <span key={p.citySlug} className="inline-flex items-center gap-2">
          {i > 0 && <span aria-hidden>·</span>}
          <Link href={cityPagePath(p.citySlug)} className="inline-flex min-h-[32px] items-center font-semibold text-tm-navy hover:underline">
            {p.city} ({p.count})
          </Link>
        </span>
      ))}
    </nav>
  )
}
