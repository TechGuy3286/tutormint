import Link from 'next/link'
import { Briefcase, MapPin, Wifi, UserRound } from 'lucide-react'

import Breadcrumbs from '@/components/Breadcrumbs'
import CompactJobList from '@/components/browse/CompactJobList'
import JobFilterBar from '@/app/(site)/browse/tuitions/JobFilterBar'
import { withSchoolNames } from '@/lib/compactBrowse'
import MoreJobs from '@/app/(site)/browse/tuitions/MoreJobs'
import { browseJobs, slimForCard, type JobFilters } from '@/lib/jobFeed'
import { absoluteUrl } from '@/lib/siteUrl'
import { collectionPageJsonLd, jsonLdScript } from '@/lib/seo'
import { liveLandingPages } from '@/lib/landing'
import { GraduationCap } from 'lucide-react'
import { tuitionPath } from '@/lib/slugs'
import { ONLINE_JOB_TITLE } from '@/lib/jobTitlesCore'
import { CITY_MAIN_THRESHOLD, CITY_PAGE_THRESHOLD, cityPagePath, cityPagesCachedForLinks, type CityPage, type CityVariant } from '@/lib/cityJobs'
import PageLinks from '@/components/seo/PageLinks'
import { nearbyCities, pageCount } from '@/lib/crawlLinksCore'
import { distinctWords, hubFaq, hubHeading, hubIntro, type HubFacts, type HubKind } from '@/lib/hubCopy'
import { femalePageIntro } from '@/lib/femaleJobsCore'
import { placeLabel } from '@/lib/place'
import HubFaq from '@/components/seo/HubFaq'
import ViewerJobsProvider from '@/components/viewer/ViewerJobsProvider'
import { uniqueById } from '@/lib/infiniteMerge'
import NewestTuitions from '@/components/seo/NewestTuitions'
import { newestTuitionLinks, allLiveTuitionLinksInCity } from '@/lib/newestTuitions'
import { loadPauseAfterDays } from '@/lib/tuitionPauseSetting'

// "Tuition jobs in [City]" (owner, 6 Oct 2026, item 6) — the city page and its
// variants (female / online / an area), one server-rendered component.
//
// Honest intro: the live open count, nothing invented. All open tuitions in the
// city newest first (bumped_at), the first window in the HTML and ?page=N
// resolving server-side for crawlers; MoreJobs appends the rest. ItemList +
// BreadcrumbList structured data; the caller sets the canonical/title/meta.

export const CITY_PAGE_SIZE = 12

export function variantFilters(citySlug: string, city: string, variant: CityVariant | null): JobFilters {
  return {
    masterId: null,
    city,
    mode: variant?.kind === 'online' ? ONLINE_JOB_TITLE : null,
    budgetMin: null,
    budgetMax: null,
    q: null,
    tutorScope: null,
    viewerGender: null,
    area: variant?.kind === 'area' && !variant.areas?.length ? (variant.area ?? null) : null,
    areas: variant?.kind === 'area' ? (variant.areas ?? null) : null,
    femaleJobs: variant?.kind === 'female',
  }
}

/** The hub kind and the name it is about ("Bahria Town, Lahore" — city never repeated). */
export function variantHub(city: string, variant: CityVariant | null): { kind: HubKind; name: string } {
  if (!variant) return { kind: 'city', name: city }
  if (variant.kind === 'area') return { kind: 'area', name: placeLabel(variant.area ?? variant.label, city) }
  return { kind: variant.kind, name: city }
}

export function variantHeading(city: string, variant: CityVariant | null): string {
  const hub = variantHub(city, variant)
  return hubHeading(hub.kind, hub.name)
}

/** The facts the intro, the description and the FAQ are built from. */
export function hubFactsFrom(
  count: number,
  jobs: { area?: string | null; class_level?: string | null; teaching_mode?: string | null; budget_pkr?: number | null; budget_min_pkr?: number | null; budget_max_pkr?: number | null }[],
  areas?: string[],
): HubFacts {
  const mins = jobs.map((j) => j.budget_min_pkr ?? j.budget_pkr).filter((n): n is number => typeof n === 'number' && n > 0)
  const maxs = jobs.map((j) => j.budget_max_pkr ?? j.budget_pkr).filter((n): n is number => typeof n === 'number' && n > 0)
  return {
    count,
    areas: areas ?? distinctWords(jobs.map((j) => j.area), 4),
    levels: distinctWords(jobs.map((j) => j.class_level), 4),
    jobTypes: distinctWords(jobs.map((j) => j.teaching_mode), 4),
    budgetMin: mins.length ? Math.min(...mins) : null,
    budgetMax: maxs.length ? Math.max(...maxs) : null,
  }
}

export default async function CityJobsView({
  page,
  variant,
  pageNo,
}: {
  page: CityPage
  variant: CityVariant | null
  pageNo: number
}) {
  const filters = variantFilters(page.citySlug, page.city, variant)
  const { jobs: fullJobs, total, nextCursor } = await browseJobs(filters, CITY_PAGE_SIZE, (pageNo - 1) * CITY_PAGE_SIZE)
  // PR-39: the school each post names (same-school postings group).
  const jobs = (await withSchoolNames(uniqueById(fullJobs))).map(slimForCard)
  const path = cityPagePath(page.citySlug, variant?.slug ?? null)
  const heading = variantHeading(page.city, variant)

  // The page is the same for every visitor (push 3, 1 Nov 2026): it renders as
  // a guest sees it and ViewerJobsProvider fills in the signed-in side.

  // Intro and FAQ from the page's own data (owner, 12 Oct 2026): the count, the
  // areas (busiest first), the levels and the pay present on the first window.
  const hub = variantHub(page.city, variant)
  const facts = hubFactsFrom(
    total,
    fullJobs,
    variant?.kind === 'area' ? [] : page.variants.filter((v) => v.kind === 'area').slice(0, 4).map((v) => v.label),
  )
  // The female page has its own short intro (owner, 28 Oct 2026).
  const intro = variant?.kind === 'female' ? femalePageIntro(page.city, total) : hubIntro(hub.kind, hub.name, facts)
  // Only a page that clears the threshold carries the FAQ (and its FAQPage data).
  const indexable = variant ? variant.count >= CITY_PAGE_THRESHOLD : page.count >= CITY_MAIN_THRESHOLD
  // Nearby cities that have open tuitions, nearest first (owner, 16 Nov 2026).
  const otherCities = nearbyCities(page.city, (await cityPagesCachedForLinks()).filter((p) => p.citySlug !== page.citySlug), 8)
  // Numbered pages (owner, 16 Nov 2026): real links to ?page=2, 3 … so a
  // crawler reaches every open tuition in the city without "Load more".
  const pages = pageCount(total, CITY_PAGE_SIZE)

  // Variant links: the other pages in this city that exist (3+ open tuitions).
  const liveVariants = page.variants.filter((v) => v.count >= CITY_PAGE_THRESHOLD && v.slug !== variant?.slug)

  // The other side of this hub (owner, 13 Oct 2026): tutor pages in the same
  // city — only ones that exist — and the tutor directory.
  const tutorPages = (await liveLandingPages().catch(() => []))
    .filter((p) => p.kind === 'tutors' && p.citySlug === page.citySlug)
    .slice(0, 8)

  // "Newest tuitions" in this city (owner, 16 Oct 2026), and — on the city
  // page itself — every other live tuition in the city as a plain link, so no
  // live tuition is linked from nowhere (the cards above show the first window).
  const newest = await newestTuitionLinks({ city: page.city })
  const shown = new Set(jobs.map((j) => j.id))
  const restOfCity = !variant && pageNo === 1 ? (await allLiveTuitionLinksInCity(page.city)).filter((l) => !shown.has(l.id)) : []

  const crumbs = [
    { label: 'Tuition jobs', href: '/browse/tuitions' },
    ...(variant ? [{ label: page.city, href: cityPagePath(page.citySlug) }, { label: variant.kind === 'area' ? (variant.area ?? variant.label) : variant.label }] : [{ label: page.city }]),
  ]

  return (
    <main className="min-h-screen bg-tm-bg px-4 py-4 text-slate-700 sm:px-6 sm:py-6 lg:px-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={jsonLdScript(
          collectionPageJsonLd({
            url: absoluteUrl(path),
            name: heading,
            description: intro,
            items: jobs.map((j) => ({ name: j.headline ?? j.title, url: absoluteUrl(tuitionPath(j)) })),
          }),
        )}
      />
      <div className="mx-auto max-w-5xl space-y-4">
        <Breadcrumbs items={crumbs} />
        <header className="space-y-1">
          <h1 className="text-xl font-black text-tm-navy sm:text-2xl">{heading}</h1>
          <p className="max-w-3xl text-xs leading-relaxed text-gray-600 sm:text-sm">{intro}</p>
        </header>

        {/* A variant always links back to the city's main tuition page.
            PR-39: one sideways-scrolling row on a phone (the list starts on the
            first screen); it wraps from 640px. */}
        {(variant || liveVariants.length > 0) && (
          <nav aria-label={`More tuition pages in ${page.city}`} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">
            {variant && (
              <Link href={cityPagePath(page.citySlug)} className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-gray-200 bg-white px-3 text-[11px] font-bold text-tm-navy hover:border-tm-navy">
                <Briefcase aria-hidden size={12} /> All tuitions in {page.city}
              </Link>
            )}
            {liveVariants.slice(0, 14).map((v) => (
              <Link
                key={v.slug}
                href={cityPagePath(page.citySlug, v.slug)}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-gray-200 bg-white px-3 text-[11px] font-bold text-tm-navy hover:border-tm-navy"
              >
                {v.kind === 'online' ? <Wifi aria-hidden size={12} /> : v.kind === 'female' ? <UserRound aria-hidden size={12} /> : <MapPin aria-hidden size={12} />}
                {v.label} ({v.count})
              </Link>
            ))}
          </nav>
        )}

        {/* PR-39: the same sticky filter bar as Browse tuitions; picking a
            filter opens Browse tuitions in this city (the one search). */}
        <JobFilterBar
          pinnedCity={page.city}
          values={{ subject: '', subjectLabel: null, city: page.city, mode: variant?.kind === 'online' ? ONLINE_JOB_TITLE : '', budgetMin: '', budgetMax: '', q: '', gender: variant?.kind === 'female' ? 'female' : '' }}
        />

        {jobs.length === 0 ? (
          <div className="space-y-3 rounded-2xl border border-gray-200 bg-white p-8 text-center">
            <p className="text-sm font-black text-tm-navy">{page.count === 0 ? 'No tuitions here yet' : 'No open tuitions on this page yet'}</p>
            {page.count === 0 && (
              <p className="mx-auto max-w-sm text-xs leading-relaxed text-gray-500">
                New tuitions are posted every day. See the nearby cities below, or all open tuitions.
              </p>
            )}
            <Link href="/browse/tuitions" className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-tm-navy px-5 text-xs font-bold text-white">
              See all open tuitions
            </Link>
          </div>
        ) : (
          <>
            <ViewerJobsProvider ids={jobs.map((j) => j.id)} save>
            {/* PR-39: compact cards, same-school groups; a signed-in tutor's own
                areas first, then their city (reorder, from /api/viewer/jobs). */}
            <CompactJobList jobs={jobs} signedIn={false} showApply reorder />
            <MoreJobs
              params={{
                city: page.city,
                ...(variant?.kind === 'online' ? { mode: ONLINE_JOB_TITLE } : {}),
                ...(variant?.kind === 'female' ? { femaleJobs: '1' } : {}),
                ...(variant?.kind === 'area' ? { areaHub: variant.slug } : {}),
                ...(pageNo > 1 ? { page: String(pageNo) } : {}),
              }}
              initialCursor={nextCursor}
              serverIds={jobs.map((j) => j.id)}
              total={total}
              serverCount={(pageNo - 1) * CITY_PAGE_SIZE + jobs.length}
              signedIn={false}
              showApply
              adEvery={100000}
              viewerCity={null}
              viewerCities={null}
              viewerJobTypes={null}
              saveable={false}
              savedIds={[]}
            />
            </ViewerJobsProvider>
            <PageLinks path={path} page={pageNo} pages={pages} label={`Pages of ${heading}`} />
          </>
        )}

        <NewestTuitions links={newest} heading={`Newest tuitions in ${page.city}`} />
        {restOfCity.length > 0 && <NewestTuitions links={restOfCity} heading={`All open tuitions in ${page.city}`} />}

        {indexable && jobs.length > 0 && <HubFaq items={hubFaq(hub.kind, hub.name, facts, await loadPauseAfterDays())} path={path} />}

        <nav aria-label={`Tutors in ${page.city}`} className="space-y-1.5 rounded-2xl border border-gray-200 bg-white p-4 sm:p-5">
          <p className="text-xs font-black text-tm-navy">Looking for a tutor in {page.city}?</p>
          <p className="text-xs leading-relaxed text-gray-600">
            This page lists tuition and teaching jobs for tutors. Parents can browse tutors free and contact them directly.
          </p>
          <ul className="flex flex-wrap gap-2">
            <li>
              <Link href="/browse/tutors" className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-gray-200 bg-tm-bg px-3 text-[11px] font-semibold text-tm-navy hover:border-tm-navy">
                <GraduationCap aria-hidden size={12} /> Find tutors
              </Link>
            </li>
            {tutorPages.map((p) => (
              <li key={p.subjectSlug}>
                <Link href={`/tutors/${p.citySlug}/${p.subjectSlug}`} className="inline-flex min-h-[36px] items-center rounded-lg border border-gray-200 bg-tm-bg px-3 text-[11px] font-semibold text-tm-navy hover:border-tm-navy">
                  {p.subjectName} tutors
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        {otherCities.length > 0 && (
          <nav aria-label="Teaching jobs in nearby cities" className="space-y-1.5 rounded-2xl border border-gray-200 bg-white p-4 sm:p-5">
            <p className="text-xs font-black text-tm-navy">Teaching jobs in nearby cities</p>
            <ul className="flex flex-wrap gap-2">
              {otherCities.map((p) => (
                <li key={p.citySlug}>
                  <Link href={cityPagePath(p.citySlug)} className="inline-flex min-h-[36px] items-center rounded-lg border border-gray-200 bg-tm-bg px-3 text-[11px] font-semibold text-tm-navy hover:border-tm-navy">
                    {p.city} ({p.count})
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
    </main>
  )
}
