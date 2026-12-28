import { NextResponse } from 'next/server'

import { getEntitlements } from '@/lib/entitlements'
import {
  browseJobs,
  slimForCard,
  resolveTutorScope,
  tutorFeed,
  feedGenderFilter,
  type JobFilters,
  type FeedLevel,
} from '@/lib/jobFeed'
import { createClient } from '@/lib/supabase/server'
import { cityPageBySlug } from '@/lib/cityJobs'
import { citySegment } from '@/lib/slugs'
import { applyBlocksFor, type ApplyBlockMap } from '@/lib/applyBlockServer'
import { viewerMatchFacts, withSchoolNames } from '@/lib/compactBrowse'
import type { ResolvedTutor } from '@/lib/jobFeed'

// Load-more for /browse/tuitions.
//
// PUBLIC, like the page it extends. browseJobs returns exactly what JobCard
// renders — the parent's first name, badges, avatar and whether they can hire.
// Phone, WhatsApp and email are not in that shape and cannot leave through
// here; the contact gate is unchanged.
//
// "Have I already applied?" is resolved from the caller's own session, never
// from an id in the query string, so nobody can read another tutor's
// application history by asking for it.

export const dynamic = 'force-dynamic'

const PAGE_SIZE = 12

function intOrNull(v: string): number | null {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
}

export async function GET(request: Request) {
  const url = new URL(request.url)
  const get = (k: string) => (url.searchParams.get(k) ?? '').trim()

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  // scope=mine (PR71/PR85): the tutor's own feed. Re-derived from the caller's
  // own session — never from the query string — so a later window filters
  // exactly as the server-rendered first window did. `level` (from the first
  // window) keeps load-more paging the SAME fallback level. A signed-in tutor is
  // always gender-filtered (Part C), even on the plain board.
  let viewerGender: string | null = null
  let resolved: ResolvedTutor | null = null
  if (user) {
    const ent = await getEntitlements(user.id)
    if (ent.audience === 'tutor') {
      resolved = await resolveTutorScope(supabase, user.id)
      viewerGender = feedGenderFilter(resolved?.gender)

      if (get('scope') === 'mine' && resolved) {
        const lvl = Number(get('level'))
        const forceLevel: FeedLevel | undefined = lvl === 1 || lvl === 2 || lvl === 3 ? (lvl as FeedLevel) : undefined
        const feed = await tutorFeed(supabase, resolved, viewerGender, {
          limit: PAGE_SIZE,
          cursor: get('cursor') || null,
          forceLevel,
        })
        return respond(await withSchoolNames(feed.jobs), feed.nextCursor, user.id, supabase, resolved)
      }
    }
  }

  // An area hub's list (owner, 13 Oct 2026): the hub's address segment, turned
  // back into the saved spellings that belong to it by the rule the page used.
  const areaHub = get('areaHub')
  const hubAreas =
    areaHub && get('city')
      ? ((await cityPageBySlug(citySegment(get('city'))))?.variants.find((v) => v.kind === 'area' && v.slug === areaHub)?.areas ?? [])
      : null

  const filters: JobFilters = {
    // PR-22: Browse tuitions' Load more — the same online rule as its first page.
    onlineAnyCity: get('anyCity') === '1',
    masterId: intOrNull(get('subject')),
    city: get('city') || null,
    mode: get('mode') || null,
    budgetMin: intOrNull(get('budgetMin')),
    budgetMax: intOrNull(get('budgetMax')),
    q: get('q') || null,
    tutorScope: null,
    viewerGender,
    // The city tuition-jobs pages (owner, 6 Oct 2026).
    area: get('area') || null,
    // An unknown hub matches nothing, never the whole city.
    areas: hubAreas ? (hubAreas.length > 0 ? hubAreas : ['__no_such_area_hub__']) : null,
    genderPreference: (['male', 'female', 'trans'] as const).find((g) => g === get('gender')) ?? null,
    femaleJobs: get('femaleJobs') === '1',
  }

  const { jobs: fullJobs, nextCursor } = await browseJobs(filters, PAGE_SIZE, 0, get('cursor') || null)
  // PR-39: the school each post names (same-school postings group on the page).
  const jobs = (await withSchoolNames(fullJobs)).map(slimForCard)
  return respond(jobs, nextCursor, user?.id ?? null, supabase, resolved)
}

async function respond(
  jobs: Awaited<ReturnType<typeof browseJobs>>['jobs'],
  nextCursor: string | null,
  userId: string | null,
  supabase: Awaited<ReturnType<typeof createClient>>,
  resolved: ResolvedTutor | null = null,
) {

  // Why Apply is inactive per job (owner, 5 Oct 2026) — the same shared rule the
  // first window used; `applied` is derived from it.
  let blocks: ApplyBlockMap = {}
  if (userId && jobs.length > 0) {
    const ent = await getEntitlements(userId)
    if (ent.audience === 'tutor') blocks = await applyBlocksFor(supabase, userId, ent, jobs)
  }
  // PR-39: the green "Matches you" tag for a signed-in tutor (the shared rule).
  const matched = new Set(userId ? (await viewerMatchFacts(supabase, resolved, jobs).catch(() => ({ matches: [] as string[] }))).matches : [])

  // Merged ONTO each item, not returned beside them. useInfinite appends
  // page.items and reads nothing else off the response, so the sibling
  // `applied` array this used to send was dropped on the floor -- every card
  // after the first window offered Apply to a tutor who had already applied.
  return NextResponse.json({
    items: jobs.map((j) => ({ ...j, applied: blocks[j.id]?.kind === 'applied', applyBlock: blocks[j.id] ?? null, matchesYou: matched.has(j.id) })),
    cursor: nextCursor,
  })
}
