import { List, ShieldCheck } from 'lucide-react'
import { browseTutorsMeta, browseTuitionsMeta } from '@/lib/browseMeta'
import Breadcrumbs from '@/components/Breadcrumbs'
import TrackSearch from '@/components/TrackSearch'
import { parseMode } from '@/lib/locations'
import type { Metadata } from 'next'
import Link from 'next/link'
import PageLinks from '@/components/seo/PageLinks'
import { createClient } from '@/lib/supabase/server'
import { createPublicClient } from '@/lib/supabase/public'
import { getEntitlements } from '@/lib/entitlements'
import SearchBeacon from '@/components/search/SearchBeacon'
import { searchBeaconToken } from '@/lib/searchBeacon'
import {
  browseJobs,
  slimForCard,
  resolveTutorScope,
  tutorFeed,
  feedGenderFilter,
  type JobFilters,
  type ResolvedTutor,
  type FeedMessage,
} from '@/lib/jobFeed'
import SearchChips from '@/components/search/SearchChips'
import { jobFallback } from '@/lib/searchFallback'
import { reconcileSubjectQuery } from '@/lib/smartSearch'
import CompactJobList from '@/components/browse/CompactJobList'
import TopCityChips from '@/components/tuitionJobs/TopCityChips'
import ApplyLimitBanner from '@/components/browse/ApplyLimitBanner'
import { viewerMatchFacts, withSchoolNames } from '@/lib/compactBrowse'
import AdSlot from '@/components/ads/AdSlot'
import InlineAd from '@/components/ads/InlineAd'
import JobFilterBar, { type JobFilterValues } from './JobFilterBar'
import MoreJobs from './MoreJobs'
import PopularLandingLinks from '@/components/landing/PopularLandingLinks'
import CityJobsLinks from '@/components/tuitionJobs/CityJobsLinks'
import { applyBlocksFor, type ApplyBlockMap } from '@/lib/applyBlockServer'
import type { Entitlements } from '@/lib/entitlements'
import { uniqueById } from '@/lib/infiniteMerge'

// /browse/tuitions -- the other half of the organic-search surface.
//
// Server component, results in the HTML, same SEO rule as /browse/tutors. The
// ranking rule is the whole of the jobs spec: featured jobs first, then newest.
//
// Apply is shown to guests (who get the sign-in modal) and to tutors. It is
// hidden from parents, who have no use for it, and every gate behind it is
// re-checked in /api/applications regardless of what rendered here.



const PAGE_SIZE = 12
const AD_EVERY = 8

type SearchParams = Promise<Record<string, string | string[] | undefined>>

function one(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? ''
}

/** PR-39: the Female/Male filter — tuitions asking for a tutor of that gender. */
function genderOrNull(v: string): 'female' | 'male' | null {
  return v === 'female' || v === 'male' ? v : null
}

function intOrNull(v: string): number | null {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
}

/** Display label for a taxonomy_master id. Uses the cacheable anon client. */
async function subjectLabel(masterId: number | null): Promise<string | null> {
  if (!masterId) return null
  const supabase = createPublicClient()

  const { data } = await supabase
    .from('taxonomy_master')
    .select('level_slug, subject_slug')
    .eq('id', masterId)
    .maybeSingle()
  if (!data) return null

  const [level, subject] = await Promise.all([
    supabase.from('taxonomy_levels').select('name').eq('slug', data.level_slug).maybeSingle(),
    data.subject_slug
      ? supabase.from('taxonomy_subjects').select('name').eq('slug', data.subject_slug).maybeSingle()
      : Promise.resolve({ data: null }),
  ])

  const levelName = level.data?.name ?? null
  const subjectName = (subject.data as { name?: string } | null)?.name ?? null
  if (subjectName && levelName) return `${levelName} ${subjectName}`
  return subjectName ?? levelName
}

/**
 * rel=prev / rel=next for the ?page=N series.
 *
 * The list scrolls for a person, but a crawler does not scroll: without these
 * links the only page of the directory it can ever reach is the first one, and
 * every job past position 12 would be invisible to search. Next emits them
 * from `metadata.pagination`.
 *
 * Built from the live searchParams so a filter added later is carried into the
 * series automatically — a rel=next that silently dropped ?city= would point
 * the crawler at a different list from the one it is reading.
 */
function paginationLinks(
  base: string,
  sp: Record<string, string | string[] | undefined>,
  page: number,
  hasNext: boolean,
) {
  const href = (n: number) => {
    const params = new URLSearchParams()
    for (const [k, v] of Object.entries(sp)) {
      if (k === 'page') continue
      const first = Array.isArray(v) ? v[0] : v
      if (first) params.set(k, first)
    }
    if (n > 1) params.set('page', String(n))
    const qs = params.toString()
    return qs ? `${base}?${qs}` : base
  }

  return {
    previous: page > 1 ? href(page - 1) : undefined,
    next: hasNext ? href(page + 1) : undefined,
  }
}

export async function tuitionsMetadata(sp: Record<string, string | string[] | undefined>): Promise<Metadata> {
  const city = one(sp.city)
  const label = await subjectLabel(intOrNull(one(sp.subject)))

  // Owner, 12 Oct 2026: "Tuition & Teaching Jobs in Pakistan – Updated Daily".
  const { title, description } = browseTuitionsMeta(label, city)

  const page = Math.max(1, intOrNull(one(sp.page)) ?? 1)
  // Identical arguments to the page body's own call is not possible here --
  // browseJobs is not memoised -- so this asks for a single row and reads the
  // exact count off it, which is the cheapest way to know whether a next page
  // exists.
  const { total } = await browseJobs(
    {
      onlineAnyCity: true,
      masterId: intOrNull(one(sp.subject)),
      city: one(sp.city) || null,
      mode: parseMode(one(sp.mode)),
      budgetMin: intOrNull(one(sp.budgetMin)),
      budgetMax: intOrNull(one(sp.budgetMax)),
      q: one(sp.q) || null,
      genderPreference: genderOrNull(one(sp.gender)),
    },
    1,
  )

  return {
    title,
    description,
    pagination: paginationLinks('/browse/tuitions', sp, page, page * 12 < total),
    alternates: {
      canonical: city ? `/browse/tuitions?city=${encodeURIComponent(city)}` : '/browse/tuitions',
    },
    openGraph: { title, description, type: 'website' },
  }
}

/**
 * The page body. `guest` = the cached signed-out view of the bare address
 * (owner, 2 Nov 2026, phone speed): no session is read, no ad is chosen on the
 * server (the inline slot is the client InlineAd), nothing is written. Every
 * other request — any filter, or a sign-in cookie — reaches the live twin
 * under /qs (proxy.ts, lib/queryTwinCore), which renders exactly as before.
 */
export async function BrowseTuitionsView({ sp, guest = false }: { sp: Record<string, string | string[] | undefined>; guest?: boolean }) {

  const pickedSubjectId = intOrNull(one(sp.subject))
  const city = one(sp.city)
  const mode = parseMode(one(sp.mode)) ?? ''
  const budgetMin = one(sp.budgetMin)
  const budgetMax = one(sp.budgetMax)
  const q = one(sp.q)
  const gender = genderOrNull(one(sp.gender)) ?? ''
  const page = Math.max(1, intOrNull(one(sp.page)) ?? 1)

  // The ONE smart search (owner, 8 Oct 2026): "sahiwal tuition for primary
  // beaconhouse" is read into City · Level · Subject/School; a query it does not
  // understand stays a title search. Only when no explicit subject is chosen.
  // A dropdown subject AND typed words naming a different subject: the typed
  // search wins (owner, 28 Oct 2026 — the 24 Oct "English" miss).
  const { subjectId, smart } = await reconcileSubjectQuery(pickedSubjectId, q)
  const parsed = smart?.understood ? smart.parsed : null

  // The cached guest view reads no cookie (owner, 2 Nov 2026).
  const supabase = guest ? (createPublicClient() as unknown as Awaited<ReturnType<typeof createClient>>) : await createClient()
  const {
    data: { user },
  } = guest ? { data: { user: null } } : await supabase.auth.getUser()

  let isTutor = false
  let viewerCity: string | null = null
  let viewerCities: readonly string[] | null = null
  let viewerJobTypes: readonly string[] | null = null
  let viewerRole: string | null = null
  let viewerPlan: string | null = null
  let tutorUnverified = false
  let appliedIds = new Set<string>()
  let applyBlocks: ApplyBlockMap = {}
  let tutorEnt: Entitlements | null = null
  let savedIds = new Set<string>()
  let matchedIds = new Set<string>()
  // PR71/PR85: the tutor's own cities+areas default, resolved BEFORE the query so
  // the first window is scoped (with the 3-level fallback). Applied only on a
  // BARE board with no filter picked — never for a guest or a parent, who see the
  // whole board exactly as before.
  let resolved: ResolvedTutor | null = null
  let viewerGender: string | null = null

  if (user) {
    const ent = await getEntitlements(user.id)
    isTutor = ent.audience === 'tutor'
    if (isTutor) tutorEnt = ent
    viewerRole = ent.role
    viewerPlan = ent.plan
    // An unverified tutor has paid no fee, so holds no plan (Basic is synthesised
    // from the fee). Only this viewer sees the verify prompt (owner PR2 §1.3).
    tutorUnverified = isTutor && !ent.plan

    if (isTutor) {
      resolved = await resolveTutorScope(supabase, user.id)
      viewerCities = resolved?.cities ?? null
      viewerCity = resolved?.cities[0] ?? null
      viewerJobTypes = resolved?.jobTypes ?? null
      // Part C: hide gender-mismatched tuitions from this tutor, everywhere.
      viewerGender = feedGenderFilter(resolved?.gender)
    }
  }

  // PR90: the chip bar is gone. Any user-picked filter (city, subject, mode,
  // budget or a committed query) wins for that visit and suppresses the default
  // area feed; clearing all filters returns to it. The tutor widens via the
  // normal City filter in the filter bar.
  const filtered = !!(subjectId || city || mode || budgetMin || budgetMax || q || gender)
  const defaultApplied = !!resolved && !filtered

  const filters: JobFilters = {
    onlineAnyCity: true,
    masterId: subjectId,
    masterIds: parsed ? smart!.masterIds : null,
    levels: parsed && !smart!.masterIds ? smart!.levelNames : null,
    city: city || parsed?.city || null,
    // "online", "home", "evening" typed in the search (owner, 28 Oct 2026).
    mode: mode || parsed?.mode || null,
    timing: parsed?.timing ?? null,
    budgetMin: intOrNull(budgetMin),
    budgetMax: intOrNull(budgetMax),
    // When the query resolved to subject(s), the literal title filter is dropped
    // (it would AND with the subject and empty the board again).
    q: parsed ? null : q || null,
    tutorScope: null,
    viewerGender,
    genderPreference: gender || null,
  }

  // PR85 Part B: the scoped default goes through the 3-level fallback; every
  // other view (filtered, widened, guest, parent) is the plain board. The first
  // window is server-rendered (organic-search surface; ?page=N keeps resolving);
  // MoreJobs appends the rest from a keyset cursor, continuing the same level.
  const result =
    defaultApplied && resolved
      ? await tutorFeed(supabase, resolved, viewerGender, { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE })
      : await browseJobs(filters, PAGE_SIZE, (page - 1) * PAGE_SIZE)
  const { total, nextCursor } = result
  // Slim card data for the browser (item 14).
  // One card per tuition, whatever the source returned (owner, 10 Oct 2026).
  // PR-39: the school each post names (same-school postings group), read off
  // the full rows before the description is trimmed.
  const jobs = (await withSchoolNames(uniqueById(result.jobs))).map(slimForCard)
  const feedMessage: FeedMessage = 'message' in result ? (result.message as FeedMessage) : null
  const feedLevel: 1 | 2 | 3 | null = 'level' in result ? (result.level as 1 | 2 | 3) : null
  // Nothing found (owner, 8 Oct 2026): log it, then show the nearest match.
  let fallback: Awaited<ReturnType<typeof jobFallback>> = null
  let unmetQuery: string | null = null
  if (jobs.length === 0 && !defaultApplied && (q || city) && !('failed' in result && result.failed)) {
    // The miss is logged by the beacon (the ticket carries the typed search).
    unmetQuery = q || null
    fallback = await jobFallback(filters, parsed, PAGE_SIZE)
    if (fallback) fallback = { ...fallback, jobs: await withSchoolNames(fallback.jobs) }
  }
  // SEARCH LOGGING (owner, 13 Oct 2026): rendering this page writes NOTHING. A
  // real browser that has loaded the page posts this signed ticket back once
  // (components/search/SearchBeacon → POST /api/search/log), and only that post
  // records the search. See lib/searchBeaconCore.
  const beaconToken = searchBeaconToken({
    s: 'tuitions',
    f: { master_id: subjectId, city: city || null, mode: mode || null },
    x: filtered,
    r: total,
    u: unmetQuery,
    // PR-22: the words typed (masked server-side before they are kept), and a
    // failed search is "failed", never "zero results".
    w: q || null,
    e: 'failed' in result && result.failed === true,
  })
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  if (user) {
    if (isTutor && tutorEnt && jobs.length > 0) {
      // One shared rule for why Apply is inactive (owner, 5 Oct 2026); "applied"
      // is derived from it so the two can never disagree.
      applyBlocks = await applyBlocksFor(supabase, user.id, tutorEnt, jobs)
      appliedIds = new Set(Object.entries(applyBlocks).filter(([, b]) => b?.kind === 'applied').map(([id]) => id))

      const { data: savedRows } = await supabase
        .from('saved_jobs')
        .select('job_id')
        .eq('user_id', user.id)
        .in('job_id', jobs.map((j) => j.id))
      savedIds = new Set((savedRows ?? []).map((s) => s.job_id as string))
      // PR-39: the green "Matches you" tag (the shared rule). This view is the
      // live /qs twin for a signed-in visitor; the cached guest page reads nothing.
      matchedIds = new Set((await viewerMatchFacts(supabase, resolved, [...jobs, ...(fallback?.jobs ?? [])]).catch(() => ({ matches: [] as string[] }))).matches)
    }
  }

  // Guests see Apply too -- pressing it is what opens the sign-in modal, which
  // is the whole point of the "feels free" rule.
  const showApply = !user || isTutor

  const label = await subjectLabel(subjectId)
  const heading = label ? `${label} tuitions` : 'Open tuitions'

  const filterValues: JobFilterValues = {
    subject: subjectId ? String(subjectId) : '',
    subjectLabel: label,
    city,
    mode,
    budgetMin,
    budgetMax,
    q,
    gender,
  }

  const pageHref = (n: number) => {
    const params = new URLSearchParams()
    for (const [k, v] of Object.entries({
      subject: filterValues.subject,
      city,
      mode,
      budgetMin,
      budgetMax,
      q,
      gender,
    })) {
      if (v) params.set(k, v)
    }
    if (n > 1) params.set('page', String(n))
    return params.toString() ? `/browse/tuitions?${params}` : '/browse/tuitions'
  }

  return (
    <main className="min-h-screen bg-tm-bg px-4 py-4 text-slate-700 sm:px-6 sm:py-6 lg:px-8">
      <SearchBeacon token={beaconToken} />
      <div className="mx-auto max-w-5xl space-y-4">
        <Breadcrumbs items={[{ label: 'Find tuitions' }]} />
        <header className="space-y-1">
          <h1 className="text-xl font-black text-tm-navy sm:text-2xl">
            {heading}
            {city ? ` in ${city}` : ''}
          </h1>
          <p className="text-xs text-gray-500">
            {total === 0
              ? 'No open tuitions match these filters yet.'
              : `${total} open tuition${total === 1 ? '' : 's'} · free to browse, no account needed`}
          </p>
          {/* What the smart search read, as removable chips (owner, 8 Oct 2026). */}
          <SearchChips parsed={parsed} q={q} basePath="/browse/tuitions" params={{ subject: subjectId ? String(subjectId) : '', city, mode, budgetMin, budgetMax, q }} />
        </header>
        {/* PR-39: the 6 busiest cities + "More cities ▾" (the "Tuition jobs in
            [City]" pages, owner 6 Oct 2026 item 6); the full list with counts
            moved to the end of the page. */}
        <TopCityChips />

        {/* PR-46: one banner for a tutor at their application limit (asked in the browser). */}
        <ApplyLimitBanner />

        {/* The verify prompt — shown ONLY to a logged-in tutor who has not paid
            the one-time fee (owner PR2 §1.3). Not an ad row and not the ad slot:
            a targeted, price-free prompt hidden from guests, parents, admins and
            verified tutors. Replaces the stale "Get found" strip, which was never
            in the codebase or the advertisements table. */}
        {tutorUnverified && (
          <section className="flex flex-col gap-2 rounded-2xl border border-tm-green-deep/20 bg-tm-tint-green p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <p className="text-xs font-semibold text-tm-navy">
                Verified tutors can apply to tuitions and contact parents directly.
              </p>
            </div>
            <Link
              href="/tutor/complete-profile?step=verify"
              className="gap-1.5 inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-tm-red px-5 text-xs font-bold text-white transition-colors hover:bg-tm-red-hover"
            >
              <ShieldCheck aria-hidden size={14} />
              Verify
            </Link>
          </section>
        )}

        <JobFilterBar values={filterValues} />

        {/* PR90: the "Your areas / All areas / All cities" chip bar is removed.
            The default area feed still opens for a signed-in tutor (below); to
            widen, the tutor uses the City filter in the filter bar above. */}

        {/* PR85 Part B: the fallback message when the feed widened past the
            tutor's chosen areas (level 2) or their cities (level 3). */}
        {feedMessage && (
          <p className="rounded-xl border border-tm-gold/30 bg-tm-tint-gold px-3 py-2.5 text-xs font-semibold leading-relaxed text-tm-gold-ink">
            {feedMessage.en}
          </p>
        )}

        {/* A tutor with no city yet sees the whole board (as now) with a short
            prompt to add their city/areas so this list can be narrowed. */}
        {isTutor && !resolved && !filtered && (
          <p className="rounded-xl border border-tm-navy/15 bg-tm-tint-navy px-3 py-2.5 text-xs text-tm-navy">
            Add your city and areas in{' '}
            <Link href="/tutor/dashboard/settings" className="font-bold underline">Edit Profile</Link>{' '}
            to see tuitions near you.
          </p>
        )}

        {jobs.length === 0 && fallback ? (
          <div className="space-y-4">
            <p className="rounded-2xl border border-tm-navy/20 bg-tm-tint-navy p-3 text-xs font-bold text-tm-navy">
              {fallback.line.en}
            </p>
            <CompactJobList
              jobs={fallback.jobs.map((job) => ({ ...slimForCard(job), matchesYou: matchedIds.has(job.id) }))}
              signedIn={!!user}
              showApply={showApply}
              viewerCity={viewerCity}
              viewerCities={viewerCities}
              viewerJobTypes={viewerJobTypes}
              saveable={isTutor}
            />
          </div>
        ) : jobs.length === 0 ? (
          <div className="space-y-3 rounded-2xl border border-gray-200 bg-white p-8 text-center">
            <p className="text-sm font-black text-tm-navy">Nothing matches those filters</p>
            <p className="mx-auto max-w-sm text-xs leading-relaxed text-gray-500">
              Try a wider budget or clear the subject filter. New tuitions are posted every day.
            </p>
            <Link
              href="/browse/tuitions"
              className="gap-1.5 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-tm-black px-5 text-xs font-bold text-white"
            >
              <List aria-hidden size={14} />
              Show all tuitions
            </Link>
          </div>
        ) : (
          <CompactJobList
            jobs={jobs.map((job) => ({ ...job, applied: appliedIds.has(job.id), applyBlock: applyBlocks[job.id] ?? null, matchesYou: matchedIds.has(job.id) }))}
            signedIn={!!user}
            showApply={showApply}
            viewerCity={viewerCity}
            viewerCities={viewerCities}
            viewerJobTypes={viewerJobTypes}
            saveable={isTutor}
            savedIds={Array.from(savedIds)}
            adEvery={AD_EVERY}
            ads={Array.from({ length: Math.floor(jobs.length / AD_EVERY) }, (_, k) =>
              guest ? (
                <InlineAd key={k} audience="tutors" index={k} headingLevel="h2" />
              ) : (
              <AdSlot
                key={k}
                slot="browse-inline"
                audience="tutors"
                headingLevel="h2"
                index={k}
                viewerRole={viewerRole}
                viewerPlan={viewerPlan}
              />
              ),
            )}
          />
        )}

        {/* "Load more" for people; numbered page links below it for crawlers
            (owner, 16 Nov 2026 — supersedes "no numbered pagination"). */}
        {jobs.length > 0 && (
          <MoreJobs
            params={{
              ...jobParams(sp),
              anyCity: '1',
              ...(defaultApplied ? { scope: 'mine', ...(feedLevel ? { level: String(feedLevel) } : {}) } : {}),
              ...(page > 1 ? { page: String(page) } : {}),
            }}
            initialCursor={nextCursor}
            serverIds={jobs.map((j) => j.id)}
            total={total}
            serverCount={(page - 1) * PAGE_SIZE + jobs.length}
            signedIn={!!user}
            showApply={showApply}
            adEvery={AD_EVERY}
            viewerCity={viewerCity}
            viewerCities={viewerCities}
            viewerJobTypes={viewerJobTypes}
            saveable={isTutor}
            savedIds={Array.from(savedIds)}
          />
        )}

        {jobs.length > 0 && !defaultApplied && (
          <PageLinks
            path="/browse/tuitions"
            page={page}
            pages={pages}
            params={{ subject: filterValues.subject, city, mode, budgetMin, budgetMax, q, gender }}
            label="Pages of open tuitions"
          />
        )}

        {/* Popular searches sit at the END of the page (owner, 5 Oct 2026) —
            after the full list and the load-more footer. Directly under the
            search bar there is nothing but the list. Internal links to the
            city × subject landing pages (PR43 §2), so they are not orphans. */}
        <PopularLandingLinks kind="tuitions" />
        {/* PR-39: every city with open tuitions, with its count — moved here
            from the top (the top keeps the 6 busiest + "More cities"). */}
        <CityJobsLinks variant="list" heading="Tuition jobs by city" />
        {/* Record a committed search / job-ID lookup with its result count
            (PR99 §2); masked server-side before storing. */}
        {q ? <TrackSearch where="browse tuitions" query={q} resultCount={total} /> : null}
      </div>
    </main>
  )
}

/**
 * The filters, straight off the live searchParams.
 *
 * Read from `sp` rather than rebuilt from the parsed values so a filter added
 * later is carried into load-more without anybody having to remember this
 * function exists — the failure mode being a second window that quietly
 * ignores the city the reader searched for.
 */
function jobParams(sp: Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of ['subject', 'city', 'mode', 'budgetMin', 'budgetMax', 'q', 'gender']) {
    const v = Array.isArray(sp[k]) ? sp[k][0] : sp[k]
    if (v) out[k] = v
  }
  return out
}
