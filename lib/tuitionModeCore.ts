// lib/tuitionModeCore.ts
//
// "Mode" vs "Job type" on a tuition (PR-27, owner 2 Dec 2026).
//
// Seen live: "Mode: STEM Teacher". `jobs.teaching_mode` holds the JOB TYPE (one
// of the job_titles, migration 77), so it was shown under the wrong label. Now
// a tuition shows two rows:
//   Job type — the title as stored ("STEM Teacher", "Home Tutor")
//   Mode     — how the teaching happens: Home · Online · At school · At academy
//              · At school or academy · Home or Online
// Pure; the tuition page and the cards read the same rule.

import { jobType } from '@/lib/display'
import { institutionName } from '@/lib/tuitionVoiceCore'

export type TuitionMode = 'Home' | 'Online' | 'At school' | 'At academy' | 'At school or academy' | 'Home or Online'

const ACADEMY_WORD = /\b(academy|academies|institute|coaching|cent(?:re|er)|tuition cent)/i

/** The mode a school or academy post is taught in, from the name it gives. */
function placeOfWork(name: string | null): TuitionMode {
  if (!name) return 'At school or academy'
  return ACADEMY_WORD.test(name) && !/\bschool\b/i.test(name) ? 'At academy' : 'At school'
}

/**
 * How the tuition happens, or null when there is no Job Type at all.
 *
 *   Home Tutor (and the old 'home' / 'in_person' values)  → Home
 *   Online Tutor (and 'online' / 'remote')                → Online
 *   the old 'both' / 'either' / 'any'                     → Home or Online
 *   every school/academy teacher title                    → At school / At academy
 *                                                            (the name decides; none → At school or academy)
 */
export function tuitionMode(p: { jobType: string | null | undefined; title?: string | null; city?: string | null }): TuitionMode | null {
  const raw = (p.jobType ?? '').trim()
  if (!raw) return null
  const k = raw.toLowerCase()
  if (k === 'both' || k === 'either' || k === 'any') return 'Home or Online'
  const label = jobType(raw)
  if (label === 'Home Tutor') return 'Home'
  if (label === 'Online Tutor') return 'Online'
  return placeOfWork(institutionName({ jobType: raw, title: p.title, city: p.city }))
}

