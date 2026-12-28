// lib/adminJobs.ts
//
// The tuition board, as staff.
//
// Everything reads through the SERVICE ROLE, and that is a deliberate
// difference from the public board. `lib/jobFeed.ts` answers "what may a
// visitor see" and is therefore bound by `status = 'open'` and the jobs read
// policy; this answers "what is on the platform", including closed jobs, hired
// jobs, and jobs by suspended parents -- which are exactly the ones an admin
// opens this screen to find. Permission is enforced at the route, once, by
// SCREEN_ACCESS.jobs.
//
// PAGING is the keyset pattern the rest of the platform uses: (created_at, id)
// descending, with the id as tiebreaker because created_at alone is not unique
// and two jobs posted in the same millisecond are ordinary on a busy board.

import { pageAll, pageAllIn } from '@/lib/pageAll'
import { stageTallies } from '@/lib/applicationTracking'
import { adminStageLine } from '@/lib/applicationStageCore'
import { createAdminClient } from '@/lib/supabase/admin'
import { sanitizeOrTerm } from '@/lib/pgFilter'
import { decodeCursor, encodeCursor } from '@/lib/cursor'
import { teamParentId } from '@/lib/teamAccount'
import { formatName } from '@/lib/formatName'
import { STAFF_STATUS_COLS, nameWithStatus, type StaffStatusRow } from '@/lib/staffStatusCore'
import { consentFor } from '@/lib/tuitionConsent'
import { consentLabel, isRecorded } from '@/lib/tuitionConsentCore'
import { hasFee } from '@/lib/jobFieldsCore'
import { normalisePkMobile } from '@/lib/phone'
import { jobCodeOrTerms } from '@/lib/jobCodeSearchCore'
import { tidyTitle } from '@/lib/cleanTitle'

export type AdminJobRow = {
  id: string
  jobTxId: string | null
  /** The human reference (TM-1001), shown in the row (migration 82). */
  refId: string | null
  title: string
  status: string
  isFeatured: boolean
  city: string | null
  area: string | null
  classLevel: string | null
  subjects: string[]
  createdAt: string
  parentId: string | null
  parentName: string
  /** Posted on the team-operated TutorMint account (is_team_account) rather
   *  than by a real parent — splits the two admin tabs. */
  postedByTeam: boolean
  applicantCount: number
  /** "6 applied · 2 forwarded · 1 hired" — live, staff/test tutors left out (owner, 22 Oct 2026); null with none. */
  stageLine: string | null
  hiredTutorId: string | null
  /** Parent consent to be listed (owner, 27 Oct 2026). */
  consentRecorded: boolean
  consentLabel: string
  /** A staff tuition has a parent number on file (for Ask parent). */
  hasParentNumber: boolean
  /** An OPEN tuition with no fee (owner, 28 Oct 2026): the "Fee missing" chip. */
  feeMissing: boolean
}

export type AdminJobFilters = {
  q: string
  status: string
  city: string
  subject: string
  featured: string
  /** '' = both tabs, 'parent' = parent-posted, 'admin' = team-posted (3.8). */
  postedBy: string
  /** The staff member who POSTED it (tuition_owners.posted_by; owner, 22 Oct 2026). '' = anyone. */
  poster?: string
}

export const NO_JOB_FILTERS: AdminJobFilters = {
  q: '',
  status: '',
  city: '',
  subject: '',
  featured: '',
  postedBy: '',
  poster: '',
}

type JobCursor = { c: string; i: string }

export async function adminJobPage({
  filters,
  limit,
  cursor = null,
}: {
  filters: AdminJobFilters
  limit: number
  cursor?: string | null
}): Promise<{ rows: AdminJobRow[]; nextCursor: string | null; total: number }> {
  const admin = createAdminClient()
  if (!admin) return { rows: [], nextCursor: null, total: 0 }

  // Subject filtering resolves through job_subjects, because subjects are
  // taxonomy_master ids and never free text (rule 12). A subject that matches
  // no job returns an empty page rather than an unfiltered one.
  let matchingIds: string[] | null = null
  if (filters.subject) {
    const { data: master } = await admin
      .from('taxonomy_master')
      .select('id')
      .eq('subject_slug', filters.subject)
    const ids = (master ?? []).map((m) => m.id as number)
    if (ids.length === 0) return { rows: [], nextCursor: null, total: 0 }

    const { data: links } = await admin.from('job_subjects').select('job_id').in('master_id', ids)
    matchingIds = Array.from(new Set((links ?? []).map((l) => l.job_id as string)))
    if (matchingIds.length === 0) return { rows: [], nextCursor: null, total: 0 }
  }

  // The one team-operated account splits the two tabs (3.8) and marks each row.
  // Resolved once (null when the team account is not provisioned).
  const teamId = await teamParentId()

  const build = () => {
    const poster = filters.poster && /^[0-9a-f-]{36}$/i.test(filters.poster) ? filters.poster : ''
    let q = poster
      ? admin
          .from('jobs')
          .select(
            'id, job_tx_id, ref_id, title, status, is_featured, city, area, class_level, subjects, created_at, parent_id, hired_tutor_id, budget_pkr, budget_min_pkr, budget_max_pkr, tuition_owners!inner(posted_by)',
            { count: 'exact' },
          )
      : admin
          .from('jobs')
          .select('id, job_tx_id, ref_id, title, status, is_featured, city, area, class_level, subjects, created_at, parent_id, hired_tutor_id, budget_pkr, budget_min_pkr, budget_max_pkr', {
            count: 'exact',
          })
    // "Posted by" a staff member (owner, 22 Oct 2026): the poster never changes
    // when the owner is reassigned, so it is read from posted_by, not staff_id.
    if (poster) q = q.eq('tuition_owners.posted_by', poster)
    if (matchingIds) q = q.in('id', matchingIds)
    if (filters.status) q = q.eq('status', filters.status)
    if (filters.city) q = q.ilike('city', filters.city)
    if (filters.featured === 'yes') q = q.eq('is_featured', true)
    if (filters.featured === 'no') q = q.eq('is_featured', false)
    // Tabs: admin = the team account's jobs; parent = everyone else's. When the
    // team account is not provisioned, teamId is null: the admin tab shows
    // nothing (correct — there are no team posts) and the parent tab shows all.
    if (filters.postedBy === 'admin') q = teamId ? q.eq('parent_id', teamId) : q.eq('id', '00000000-0000-0000-0000-000000000000')
    if (filters.postedBy === 'parent' && teamId) q = q.neq('parent_id', teamId)
    if (filters.q) {
      const term = sanitizeOrTerm(filters.q)
      // The reference and the internal id are what an admin pastes from a
      // support message, so both must match as readily as the title. ref_id
      // matches with or without the "TM-" prefix (ilike %1005% and %TM-1005%).
      // PR-07: a typed code in another shape ("tm2558", "job tx gyemzmg") also
      // matches its stored form (lib/jobCodeSearchCore).
      if (term) q = q.or([`title.ilike.%${term}%`, `job_tx_id.ilike.%${term}%`, `ref_id.ilike.%${term}%`, ...jobCodeOrTerms(filters.q)].join(','))
    }
    return q
  }

  let query = build()
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1)

  const after = decodeCursor<JobCursor>(cursor)
  if (after) {
    query = query.or(
      `created_at.lt.${after.c},and(created_at.eq.${after.c},id.lt.${after.i})`,
    )
  }

  const { data, count } = await query
  const all = data ?? []
  const hasMore = all.length > limit
  const page = hasMore ? all.slice(0, limit) : all

  if (page.length === 0) return { rows: [], nextCursor: null, total: count ?? 0 }

  const jobIds = page.map((j) => j.id as string)
  const parentIds = Array.from(
    new Set(page.map((j) => j.parent_id as string | null).filter(Boolean) as string[]),
  )

  const [{ data: apps }, { data: parents }, tallies, consent, { data: contacts }] = await Promise.all([
    admin.from('applications').select('job_id').in('job_id', jobIds),
    parentIds.length > 0
      ? admin.from('profiles').select('id, full_name').in('id', parentIds)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    stageTallies(jobIds),
    consentFor(jobIds),
    admin.from('job_contacts').select('job_id, contact_phone, contact_whatsapp').in('job_id', jobIds),
  ])
  const numberJobs = new Set(
    (contacts ?? [])
      .filter((c) => normalisePkMobile((c.contact_whatsapp as string | null) ?? null) || normalisePkMobile((c.contact_phone as string | null) ?? null))
      .map((c) => c.job_id as string),
  )

  const applicants = new Map<string, number>()
  for (const a of apps ?? []) {
    const k = a.job_id as string
    applicants.set(k, (applicants.get(k) ?? 0) + 1)
  }
  const parentName = new Map((parents ?? []).map((p) => [p.id as string, formatName(p.full_name as string | null)]))

  const last = page[page.length - 1]
  return {
    rows: page.map((j) => ({
      id: j.id as string,
      jobTxId: (j.job_tx_id as string) ?? null,
      refId: (j.ref_id as string) ?? null,
      title: tidyTitle(j.title as string | null) || 'Tuition',
      status: (j.status as string) ?? 'open',
      isFeatured: !!j.is_featured,
      feeMissing: j.status === 'open' && !hasFee(j.budget_min_pkr as number | null, j.budget_max_pkr as number | null, j.budget_pkr as number | null),
      city: (j.city as string) ?? null,
      area: (j.area as string) ?? null,
      classLevel: (j.class_level as string) ?? null,
      subjects: (j.subjects as string[] | null) ?? [],
      createdAt: j.created_at as string,
      parentId: (j.parent_id as string) ?? null,
      parentName: parentName.get(j.parent_id as string) ?? '—',
      postedByTeam: teamId != null && (j.parent_id as string) === teamId,
      applicantCount: applicants.get(j.id as string) ?? 0,
      stageLine: adminStageLine(tallies.get(j.id as string) ?? { applied: 0, forwarded: 0, hired: 0 }),
      hiredTutorId: (j.hired_tutor_id as string) ?? null,
      consentRecorded: isRecorded(consent.get(j.id as string)),
      consentLabel: consentLabel(consent.get(j.id as string)),
      hasParentNumber: numberJobs.has(j.id as string),
    })),
    nextCursor: hasMore
      ? encodeCursor({ c: last.created_at as string, i: last.id as string })
      : null,
    total: count ?? 0,
  }
}

export type PosterOption = { id: string; name: string; count: number }

/** "Posted by" choices: every staff member who posted a tuition, with counts. */
export async function adminPosterFacets(): Promise<PosterOption[]> {
  const admin = createAdminClient()
  if (!admin) return []
  const rows = await pageAll<{ job_id: string; posted_by: string | null }>((from, to) =>
    admin.from('tuition_owners').select('job_id, posted_by').not('posted_by', 'is', null).order('job_id').range(from, to),
  )
  const count = new Map<string, number>()
  for (const r of rows) if (r.posted_by) count.set(r.posted_by, (count.get(r.posted_by) ?? 0) + 1)
  if (count.size === 0) return []
  const { data } = await admin.from('profiles').select(STAFF_STATUS_COLS).in('id', [...count.keys()])
  const name = new Map(((data ?? []) as StaffStatusRow[]).map((p) => [p.id, nameWithStatus(formatName(p.full_name ?? null) || 'Staff', p)]))
  return [...count.entries()]
    .map(([id, n]) => ({ id, name: name.get(id) ?? 'Former staff', count: n }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** The cities and subjects that actually appear on jobs, for the filter bar. */
export async function adminJobFacets(): Promise<{ cities: string[]; subjects: { slug: string; name: string }[] }> {
  const admin = createAdminClient()
  if (!admin) return { cities: [], subjects: [] }

  // PAGED (owner, 8 Oct 2026): job_subjects is thousands of rows.
  const [jobs, links] = await Promise.all([
    pageAll((from, to) => admin.from('jobs').select('id, city').order('id').range(from, to)),
    pageAll((from, to) => admin.from('job_subjects').select('job_id, master_id').order('job_id').order('master_id').range(from, to)),
  ])

  const cities = Array.from(
    new Set((jobs ?? []).map((j) => (j.city as string) ?? '').filter(Boolean)),
  ).sort()

  const masterIds = Array.from(new Set((links ?? []).map((l) => l.master_id as number)))
  if (masterIds.length === 0) return { cities, subjects: [] }

  const master = await pageAllIn(masterIds, (ids, from, to) =>
    admin.from('taxonomy_master').select('id, subject_slug').in('id', ids).order('id').range(from, to),
  )
  const slugs = Array.from(
    new Set((master ?? []).map((m) => m.subject_slug as string | null).filter(Boolean) as string[]),
  )
  if (slugs.length === 0) return { cities, subjects: [] }

  const { data: subjects } = await admin
    .from('taxonomy_subjects')
    .select('slug, name')
    .in('slug', slugs)

  return {
    cities,
    subjects: (subjects ?? [])
      .map((s) => ({ slug: s.slug as string, name: s.name as string }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  }
}
