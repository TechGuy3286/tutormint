// PR-39 (owner, 28 Dec 2026): the server side of the compact tuition list.
//   - withSchoolNames: each card's school or institution (the school hubs' own
//     rule, lib/schoolJobsCore schoolForJob), so same-school postings group;
//   - viewerMatchFacts: for a signed-in tutor, the tuitions they match (the
//     shared teaser rule, lib/tutorTeasers matchingJobs) and the order rank
//     (own areas, then city — lib/compactBrowseCore viewerRank).
// Reads only; nothing is written. Safe inside a cached page build (the school
// dictionary is a public read).
import 'server-only'

import type { JobCardData } from '@/components/JobCard'
import { schoolDictionary } from '@/lib/schoolJobs'
import { schoolForJob } from '@/lib/schoolJobsCore'
import { matchingJobs } from '@/lib/tutorTeasers'
import { viewerRank } from '@/lib/compactBrowseCore'
import type { ResolvedTutor } from '@/lib/jobFeed'
import type { createClient } from '@/lib/supabase/server'

/** The cards with `school_name` set where the post names one (else null).
 *  Read off the FULL rows (before slimForCard trims the description). */
export async function withSchoolNames<T extends JobCardData>(jobs: T[]): Promise<T[]> {
  if (jobs.length === 0) return jobs
  const known = await schoolDictionary().catch(() => [])
  return jobs.map((j) => ({
    ...j,
    school_name:
      schoolForJob({ title: j.headline ?? j.title, description: j.description, city: j.city, jobTitle: j.teaching_mode }, known)?.name ?? null,
  }))
}

type JobFacts = { id: string; city: string | null; area?: string | null; teaching_mode: string | null; gender_preference?: string | null; created_at: string }

/** For a signed-in tutor: which of these tuitions match them, and each one's
 *  rank (0 own area, 1 own city, 2 elsewhere). Empty for no scope. */
export async function viewerMatchFacts(
  supabase: Awaited<ReturnType<typeof createClient>>,
  resolved: ResolvedTutor | null,
  jobs: readonly JobFacts[],
): Promise<{ matches: string[]; rank: Record<string, number> }> {
  if (!resolved || jobs.length === 0) return { matches: [], rank: {} }
  const ids = jobs.map((j) => j.id)
  const { data: subjectRows } = await supabase.from('job_subjects').select('job_id, master_id').in('job_id', ids)
  const masters = new Map<string, number[]>()
  for (const r of subjectRows ?? []) {
    const k = r.job_id as string
    ;(masters.get(k) ?? masters.set(k, []).get(k)!).push(r.master_id as number)
  }
  const matches = matchingJobs(
    jobs.map((j) => ({
      id: j.id,
      masterIds: masters.get(j.id) ?? [],
      city: j.city,
      jobType: j.teaching_mode,
      genderPreference: j.gender_preference ?? null,
      createdAt: j.created_at,
    })),
    { masterIds: resolved.subjectMasterIds, cities: resolved.cities, jobTypes: resolved.jobTypes, gender: resolved.gender },
  ).map((j) => j.id)
  const rank: Record<string, number> = {}
  for (const j of jobs) rank[j.id] = viewerRank({ city: j.city, area: j.area ?? null }, resolved)
  return { matches, rank }
}
