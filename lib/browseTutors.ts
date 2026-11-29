import { cache } from 'react'
import { readMainSubjects } from '@/lib/mainSubject'
import { mainFirst } from '@/lib/mainSubjectCore'

import { createClient } from '@/lib/supabase/server'
// Public data (jobs, subjects, the directory, rank_tutors) is read with the
// cookie-free client (push 3, 1 Nov 2026), so cached public pages stay cached.
import { createPublicClient } from '@/lib/supabase/public'
import { plainSupabaseError } from '@/lib/supabase/fetch'
import { encodeCursor, decodeCursor } from '@/lib/cursor'
import { getLandingLinker } from '@/lib/landing'
import { reconcileSubjectQuery, resolveSmartQuery } from '@/lib/smartSearch'
import type { Parsed } from '@/lib/smartSearchCore'
import { loadCardTrustFacts, type CardTrustFacts } from '@/lib/badgeFacts'
import { publicPhoto } from '@/lib/photoPrivacyCore'
import type { TutorCardData } from '@/components/TutorCard'
import { formatName } from '@/lib/formatName'
import { withAreaCities } from '@/lib/tutorAreaCities'
import { withCanonAreas } from '@/lib/areaAliases'
import { subjectDisplayKey } from '@/lib/subjectDisplay'
import { simpleRankArgs, withRankFallback } from '@/lib/rankFallbackCore'

// The one place /browse/tutors is queried, shared by the page and the
// load-more route.
//
// Two callers, one query, on purpose: the page server-renders the first window
// and the route appends the rest, and if those drifted apart a reader would
// scroll from one ordering into another without anything saying so.

export type TutorFilters = {
  masterId: number | null
  /** A set of masters (the smart-search fallback): wins over masterId and q. */
  masterIds?: number[] | null
  city: string
  area: string
  mode: string
  gender: string
  feeMin: string
  feeMax: string
  q: string
}

/**
 * The sort key rank_tutors() orders by. Everything needed to say "after this
 * row". `c` (completion) sits just below tier in the sort, so it is part of the
 * keyset cursor — without it, load-more would straddle the completion boundary.
 */
type TutorCursor = { t: number; c: number; l: number; s: number; h: string }

export type RankedTutor = TutorCardData & {
  tier: number
  completion: number
  has_degree: boolean
  /** Migration 137: the fee and the Verified-badge rule, as the database saw
   *  them when it ranked — the fee is no longer inferred from the tier. */
  fee_paid?: boolean
  verified_ok?: boolean
  location_score: number
  score: number
  sort_hash: string
  total_count: number
}

function intOrNull(v: string): number | null {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
}

/** Reads the filter set out of a URLSearchParams or a Next searchParams object. */
export function tutorFiltersFrom(get: (k: string) => string): TutorFilters {
  return {
    masterId: intOrNull(get('subject')),
    city: get('city'),
    area: get('area'),
    mode: get('mode'),
    gender: get('gender'),
    feeMin: get('feeMin'),
    feeMax: get('feeMax'),
    q: get('q'),
  }
}

export function tutorFiltersToParams(f: TutorFilters): Record<string, string> {
  const out: Record<string, string> = {}
  if (f.masterId) out.subject = String(f.masterId)
  for (const k of ['city', 'area', 'mode', 'gender', 'feeMin', 'feeMax', 'q'] as const) {
    if (f[k]) out[k] = f[k]
  }
  return out
}

/**
 * How many LISTED tutors are in a city — the count on the parent dashboard's
 * "Find tutors" action bar (PR42 §3), e.g. "38 verified tutors in Lahore".
 *
 * Counts tutor_directory (the listing view: fee-paid, verified, not suspended /
 * under-review, real content), which is exactly "verified tutors in your city".
 * Returns 0 (→ the bar shows its plain line, never a zero) when the city is
 * unknown or none are listed there.
 */
export async function listedTutorsInCity(city: string | null): Promise<number> {
  if (!city) return 0
  const supabase = createPublicClient()
  const { count } = await supabase
    .from('tutor_directory')
    .select('id', { count: 'exact', head: true })
    .ilike('city', city)
  return count ?? 0
}

/**
 * One window of ranked tutors.
 *
 * `offset` answers a cold `?page=N` arrival — a crawler or a shared link, with
 * no row to continue from. `cursor` answers "more, after the row I am looking
 * at", and is what load-more uses: between two requests a plan can lapse or a
 * rating can move, and with OFFSET every row above the window shifts, so the
 * reader sees a tutor twice or never sees one at all.
 */
export type RankArgs = {
  filters: TutorFilters
  limit: number
  offset?: number
  cursor?: string | null
}

export type RankResult = {
  /** What the smart search read out of `q` (null when it read nothing). */
  parsed: Parsed | null
  tutors: RankedTutor[]
  total: number
  nextCursor: string | null
  error: boolean
}

/**
 * Keyed on a serialised argument list rather than on the object, because
 * React's cache() compares arguments with Object.is and a fresh object literal
 * is never equal to the last one. Without this, generateMetadata and the page
 * body ask the database the same question twice on every single request —
 * generateMetadata needs the total to decide whether rel=next exists, and the
 * page needs the rows, and it is one query.
 */
export const rankedTutors = (args: RankArgs): Promise<RankResult> => rankedTutorsCached(JSON.stringify(args))

const rankedTutorsCached = cache(async (key: string): Promise<RankResult> => {
  const { filters, limit, offset = 0, cursor = null } = JSON.parse(key) as RankArgs
  const supabase = createPublicClient()
  const after = decodeCursor<TutorCursor>(cursor)

  // A free-text query with no explicit subject resolves to subject master(s) —
  // ACROSS EVERY LEVEL of the subject (owner PR13 §3) — and filters by them via
  // p_master_ids, rather than being passed as p_query (a NAME match that finds
  // no tutor for a subject typo like "hisab"). Done here so the page's first
  // window and the load-more route (both call rankedTutors with the same `q`)
  // resolve identically.
  let masterIds: number[] | null =
    filters.masterIds && filters.masterIds.length > 0 ? filters.masterIds : filters.masterId != null ? [filters.masterId] : null
  let queryText = filters.q || null
  let city = filters.city || null
  let mode = filters.mode || null
  let parsed: Parsed | null = null
  // A dropdown subject AND typed words naming a different subject: the typed
  // search wins (owner, 28 Oct 2026 — the 24 Oct "English" miss).
  if (filters.masterId != null && !(filters.masterIds && filters.masterIds.length > 0) && filters.q) {
    const r = await reconcileSubjectQuery(filters.masterId, filters.q)
    if (r.subjectId == null) masterIds = null
  }
  // The ONE smart search (owner, 8 Oct 2026): "sahiwal tutor for primary" is
  // read into City · Level · Subject/School and filters by them; a query it does
  // not understand (a tutor's name) stays a name search.
  if ((!masterIds || masterIds.length === 0) && filters.q) {
    const smart = await resolveSmartQuery(filters.q)
    if (smart.understood) {
      parsed = smart.parsed
      masterIds = smart.masterIds ?? smart.levelMasterIds
      if (!city && smart.parsed.city) city = smart.parsed.city
      // "online", "home" (owner, 28 Oct 2026) are the job-type filter.
      if (!mode && smart.parsed.mode) mode = smart.parsed.mode
      queryText = null
    }
  }

  const rankParams = {
    p_master_id: null,
    p_master_ids: masterIds && masterIds.length > 0 ? masterIds : null,
    p_city: city,
    p_area: filters.area || null,
    p_teaching_mode: mode,
    p_gender: filters.gender || null,
    p_fee_min: intOrNull(filters.feeMin),
    p_fee_max: intOrNull(filters.feeMax),
    p_query: queryText,
    p_limit: limit,
    // A cursor and an offset are two answers to the same question, so a
    // request carrying a cursor never also skips rows.
    p_offset: after ? 0 : offset,
    p_after_tier: after?.t ?? null,
    p_after_loc: after?.l ?? null,
    p_after_score: after?.s ?? null,
    p_after_hash: after?.h ?? null,
    p_after_completion: after?.c ?? null,
  }

  // PR-17 Part A: a failed ranking (a statement timeout under load) falls back
  // to the simple ordering (lib/rankFallbackCore), so it never becomes an error
  // page. The simple order cannot continue a cursor, so its window carries none.
  const ranked = await withRankFallback<RankedTutor>(
    () => supabase.rpc('rank_tutors', rankParams),
    () =>
      supabase.rpc(
        'rank_tutors_simple',
        simpleRankArgs({ city, masterIds, mode, gender: filters.gender || null, limit, offset: after ? 0 : offset }),
      ),
  )
  const data = ranked.data
  const error = ranked.error

  // Never silent again (hotfix, 2 Nov 2026): a failed directory read was the
  // bare 'could not be loaded' box with nothing in the logs. Code + one line only.
  if (ranked.fellBack) console.error(`[rank_tutors] fell back to the simple ordering${error ? ` — that failed too code=${error.code ?? '?'} ${plainSupabaseError(error.message ?? '')}` : ''}`)

  // Migration 137 — rank_tutors returns `fee_paid` directly (the tier now folds
  // the Verified-BADGE rule in, +10, so verified tutors lead and verification-
  // in-progress follows). The "Not verified" chip keys on the fee, as before.
  const raw = ((data ?? []) as RankedTutor[]).map((t) => ({
    ...t,
    full_name: formatName(t.full_name),
    verified: t.fee_paid ?? (t.tier ?? 0) >= 10,
  }))
  // Only reads anything when a tutor's area list repeats a name (lib/tutorAreaCities).
  const linked = await withAreaCities(await withCanonAreas(await withSubjectLinks(supabase, raw)))
  // PR105-B §1 — the VERIFIED badge needs staff-approved CNIC+photo+selfie, in ONE
  // batched query for the whole window (no per-card read).
  // + the CNIC-verified chip and "Hide my photo" (owner, 17 Oct 2026), same batch.
  const trust = await loadCardTrustFacts(linked.map((t) => t.id))
  const tutors = linked.map((t) => withTrust(t, trust))
  const total = tutors[0]?.total_count ?? 0
  const seen = (after ? 0 : offset) + tutors.length

  return {
    parsed,
    tutors,
    total,
    // Null means "that was the end", which is what the footer renders as a
    // sentence rather than as silence. Derived from the total rather than from
    // a short page, so a window that happens to land exactly on the boundary
    // does not offer a Load more button that returns nothing.
    nextCursor: ranked.fellBack || tutors.length === 0 || seen >= total ? null : cursorFor(tutors[tutors.length - 1]),
    error: !!error,
  }
})

/**
 * Attach the taxonomy id behind each subject label.
 *
 * rank_tutors() returns `subject_labels text[]` -- words, with no way to get
 * from one back to the thing it names. Every mention of a subject on a card is
 * supposed to link to the tutors who teach that exact level-and-subject, and
 * matching everywhere on this platform is on master_id, so a link built from
 * the label alone would be a text search dressed up as a filter.
 *
 * One extra query per window, on a table that is public-read. Silent on
 * failure: an unlinked chip is a worse card, a broken directory is a worse
 * site.
 */
async function withSubjectLinks(
  supabase: Awaited<ReturnType<typeof createClient>>,
  tutors: RankedTutor[],
): Promise<RankedTutor[]> {
  if (tutors.length === 0) return tutors

  const { data: links } = await supabase
    .from('tutor_subjects')
    .select('tutor_id, master_id')
    .in('tutor_id', tutors.map((t) => t.id))

  const masterIds = Array.from(new Set((links ?? []).map((l) => l.master_id as number)))
  if (masterIds.length === 0) return tutors

  const { data: master } = await supabase
    .from('taxonomy_master')
    .select('id, category_slug, level_slug, subject_slug')
    .in('id', masterIds)

  const levelSlugs = Array.from(new Set((master ?? []).map((m) => m.level_slug as string)))
  const subjectSlugs = Array.from(
    new Set((master ?? []).map((m) => m.subject_slug as string | null).filter(Boolean) as string[]),
  )

  const catSlugs = Array.from(new Set((master ?? []).map((m) => m.category_slug as string).filter(Boolean)))
  const [{ data: levels }, { data: subjects }, { data: cats }] = await Promise.all([
    supabase.from('taxonomy_levels').select('slug, name').in('slug', levelSlugs),
    subjectSlugs.length > 0
      ? supabase.from('taxonomy_subjects').select('slug, name').in('slug', subjectSlugs)
      : Promise.resolve({ data: [] as { slug: string; name: string }[] }),
    catSlugs.length > 0
      ? supabase.from('taxonomy_categories').select('slug, no_grade').in('slug', catSlugs)
      : Promise.resolve({ data: [] as { slug: string; no_grade: boolean }[] }),
  ])
  // A level with no grade (Admission Test Prep) lists SCHOOLS as its choices.
  // A school's name is not a subject (owner, 17 Oct 2026): the card shows the
  // level's name instead, once. Nothing stored changes.
  const schoolCats = new Set((cats ?? []).filter((c) => c.no_grade).map((c) => c.slug as string))

  const levelName = new Map((levels ?? []).map((l) => [l.slug as string, l.name as string]))
  const subjectName = new Map((subjects ?? []).map((x) => [x.slug as string, x.name as string]))

  const labelByMaster = new Map<number, string>()
  for (const m of master ?? []) {
    const school = schoolCats.has(m.category_slug as string)
    const subject = m.subject_slug && !school ? subjectName.get(m.subject_slug as string) : null
    labelByMaster.set(m.id as number, subject ?? levelName.get(m.level_slug as string) ?? '')
  }

  const byTutor = new Map<string, { label: string; masterId: number }[]>()
  for (const l of links ?? []) {
    const label = labelByMaster.get(l.master_id as number)
    if (!label) continue
    const list = byTutor.get(l.tutor_id as string) ?? []
    if (!list.some((x) => subjectDisplayKey(x.label) === subjectDisplayKey(label))) list.push({ label, masterId: l.master_id as number })
    byTutor.set(l.tutor_id as string, list)
  }

  // Each subject chip links to the landing page for this tutor's subject in
  // their city when one exists, and to the browse filter when it does not --
  // decided once, here, so a card never links to a page that is not there.
  const linker = await getLandingLinker()
  // PR-24: each card's first chip is the tutor's main subject (lib/mainSubject).
  const mains = await readMainSubjects(supabase, tutors.map((t) => t.id))
  return tutors.map((t) => ({
    ...t,
    subject_links: mainFirst(byTutor.get(t.id) ?? [], (l) => {
      const m = mains.get(t.id)
      return !!m && subjectDisplayKey(l.label) === subjectDisplayKey(m.name)
    }).map((l) => ({
      ...l,
      href: linker.tutorSubjectHref(l.masterId, t.city),
    })),
  }))
}

export function cursorFor(row: RankedTutor): string {
  // round(score, 2) is what the ORDER BY compares, and it is what the function
  // compares the cursor against. Sending the unrounded score back would make
  // the boundary row compare unequal to itself and be served twice.
  return encodeCursor({
    t: row.tier,
    c: row.completion,
    l: row.location_score,
    s: Math.round(Number(row.score) * 100) / 100,
    h: row.sort_hash,
  } satisfies TutorCursor)
}

/**
 * One listed tutor's card by slug, for a blog embed.
 *
 * Reads tutor_directory (the listing view — so an unlisted or suspended tutor
 * simply is not found and the embed renders nothing), enriches the subject
 * chips with their landing links exactly as the browse list does, and resolves
 * the plan code so the badges match what the same tutor shows everywhere else.
 * The plan is read through the service role because subscriptions is not
 * public; a missing service key just means no badge, never a broken card.
 */
export async function tutorCardBySlug(slug: string): Promise<TutorCardData | null> {
  const supabase = createPublicClient()
  const { data } = await supabase
    .from('tutor_directory')
    .select(
      'id, slug, full_name, headline, avatar_url, gender, city, area, areas, teaching_mode, job_types, hourly_rate_pkr, fee_min_pkr, fee_max_pkr, experience_years, rating_avg, rating_count, degrees, verified_fee_paid_at',
    )
    .eq('slug', slug)
    .maybeSingle()
  if (!data) return null

  const base: RankedTutor = {
    ...(data as Record<string, unknown>),
    subject_labels: null,
    plan_code: null,
    has_degree: ((data as { degrees?: string[] | null }).degrees?.length ?? 0) > 0,
    tier: 0,
    completion: 0,
    location_score: 0,
    score: 0,
    sort_hash: '',
    total_count: 0,
  } as RankedTutor

  const [withLinks] = await withAreaCities(await withCanonAreas(await withSubjectLinks(supabase, [base])))
  const links = withLinks.subject_links ?? []

  // The active plan, for badges. Service role, because subscriptions is owner-
  // or-admin only under RLS.
  let planCode: string | null = null
  const { createAdminClient } = await import('@/lib/supabase/admin')
  const admin = createAdminClient()
  if (admin) {
    const { data: sub } = await admin
      .from('subscriptions')
      .select('plan_code, expires_at')
      .eq('user_id', base.id)
      .eq('status', 'active')
      .gt('expires_at', new Date().toISOString())
      .maybeSingle()
    planCode = (sub?.plan_code as string) ?? null
  }

  return {
    ...withLinks,
    subject_labels: links.map((l) => l.label),
    subject_links: links,
    plan_code: planCode,
    verified: !!((data as { verified_fee_paid_at?: string | null }).verified_fee_paid_at),
    ...trustFields(base.id, await loadCardTrustFacts([base.id]), withLinks.avatar_url),
  }
}

/**
 * Full cards for a set of tutor ids, for the parent's shortlist section.
 *
 * Reads tutor_directory (the listing view), so a tutor the parent shortlisted
 * who has since unlisted or been suspended simply drops out — the shortlist can
 * only ever show tutors the site itself is still showing. Subject chips get
 * their landing links exactly as the browse list does, and the active plan is
 * resolved in one batched service-role query so the badges match everywhere
 * else. `.in('id', ids)` does not preserve order; the caller sorts.
 */
export async function tutorCardsByIds(ids: string[]): Promise<TutorCardData[]> {
  if (ids.length === 0) return []
  const supabase = createPublicClient()
  const { data } = await supabase
    .from('tutor_directory')
    .select(
      'id, slug, full_name, headline, avatar_url, gender, city, area, areas, teaching_mode, job_types, hourly_rate_pkr, fee_min_pkr, fee_max_pkr, experience_years, rating_avg, rating_count, degrees, verified_fee_paid_at',
    )
    .in('id', ids)
  const rows = (data ?? []) as Record<string, unknown>[]
  if (rows.length === 0) return []
  const feePaidBy = new Map<string, boolean>(
    rows.map((d) => [d.id as string, !!(d.verified_fee_paid_at as string | null)]),
  )

  const base: RankedTutor[] = rows.map(
    (d) =>
      ({
        ...d,
        full_name: formatName(d.full_name as string | null),
        subject_labels: null,
        plan_code: null,
        has_degree: ((d as { degrees?: string[] | null }).degrees?.length ?? 0) > 0,
        tier: 0,
        completion: 0,
        location_score: 0,
        score: 0,
        sort_hash: '',
        total_count: 0,
      }) as RankedTutor,
  )
  const withLinks = await withAreaCities(await withCanonAreas(await withSubjectLinks(supabase, base)))

  // Active plan per tutor, batched. Service role — subscriptions is owner/admin
  // only under RLS. A missing key just means no badge, never a broken card.
  const planByUser = new Map<string, string>()
  const { createAdminClient } = await import('@/lib/supabase/admin')
  const admin = createAdminClient()
  if (admin) {
    const { data: subs } = await admin
      .from('subscriptions')
      .select('user_id, plan_code')
      .eq('status', 'active')
      .gt('expires_at', new Date().toISOString())
      .in('user_id', ids)
    for (const s of subs ?? []) {
      if (!planByUser.has(s.user_id as string)) planByUser.set(s.user_id as string, s.plan_code as string)
    }
  }

  const trust = await loadCardTrustFacts(ids)
  return withLinks.map((t) => ({
    ...t,
    subject_labels: (t.subject_links ?? []).map((l) => l.label),
    plan_code: planByUser.get(t.id) ?? null,
    verified: feePaidBy.get(t.id) ?? false,
    ...trustFields(t.id, trust, t.avatar_url),
  }))
}

/**
 * The Verified badge, the "CNIC verified" chip and the photo a parent may see
 * (owner, 17 Oct 2026). A tutor who hid their photo gets avatar_url = null and
 * photo_hidden = true, so the card draws their initials. The public views
 * already return a null photo for them; this holds the line for any reader.
 */
function trustFields(id: string, trust: CardTrustFacts, avatarUrl: string | null) {
  const hidden = trust.photoHidden.has(id)
  return {
    verified_ok: trust.verifiedOk.has(id),
    cnic_verified: trust.cnicApproved.has(id),
    photo_hidden: hidden,
    avatar_url: publicPhoto(avatarUrl, { hidden }),
  }
}

function withTrust<T extends { id: string; avatar_url: string | null }>(t: T, trust: CardTrustFacts): T & ReturnType<typeof trustFields> {
  return { ...t, ...trustFields(t.id, trust, t.avatar_url) }
}
