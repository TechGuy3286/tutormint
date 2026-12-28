import Link from 'next/link'
import { ChevronDown } from 'lucide-react'

import { cityPagesCachedForLinks, cityPagePath } from '@/lib/cityJobs'
import { topCities, TOP_CITY_CHIPS } from '@/lib/compactBrowseCore'

// PR-39 (owner, 28 Dec 2026): the top of Browse tuitions on a phone — the 6
// cities with the most open tuitions as chips, then "More cities ▾", a native
// dropdown holding every city (real links in the server HTML, no script). The
// full list with counts also sits at the end of the page (CityJobsLinks
// variant="list", in the Popular searches area).

export default async function TopCityChips() {
  const pages = await cityPagesCachedForLinks().catch(() => [])
  if (pages.length === 0) return null
  const top = topCities(pages, TOP_CITY_CHIPS)
  const all = topCities(pages, pages.length)
  const chip = 'inline-flex min-h-[40px] shrink-0 items-center rounded-full border border-gray-200 bg-white px-3 text-xs font-bold text-tm-navy hover:border-tm-navy'

  return (
    <nav aria-label="Tuition jobs by city" data-top-cities="" className="relative flex flex-wrap items-center gap-1.5">
      {top.map((p) => (
        <Link key={p.citySlug} href={cityPagePath(p.citySlug)} className={chip}>
          {p.city} <span className="ml-1 font-semibold text-gray-500">{p.count}</span>
        </Link>
      ))}
      {all.length > top.length && (
        <details data-more-cities="" className="group">
          <summary className={`${chip} cursor-pointer list-none gap-1 [&::-webkit-details-marker]:hidden`}>
            More cities
            <ChevronDown aria-hidden size={14} className="transition-transform group-open:rotate-180" />
          </summary>
          <div className="absolute inset-x-0 top-full z-40 mt-1 max-h-[60vh] overflow-y-auto rounded-2xl border border-gray-200 bg-white p-2 shadow-lg">
            <ul className="grid grid-cols-2 gap-1 sm:grid-cols-3">
              {all.map((p) => (
                <li key={p.citySlug}>
                  <Link href={cityPagePath(p.citySlug)} className="flex min-h-[40px] items-center justify-between gap-2 rounded-lg px-2 text-xs font-semibold text-tm-navy hover:bg-tm-bg">
                    <span className="truncate">{p.city}</span>
                    <span className="shrink-0 text-gray-500">{p.count}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </details>
      )}
    </nav>
  )
}
