// lib/ai/jobCopy.ts
//
// The Claude half of "Write this for me".
//
// The deterministic composer and the verifier live in lib/ai/jobBrief.ts and
// are pure; this file is the part that talks to the API, so it is the part
// that can only run on a server. Everything here falls back to
// `composeJobCopy` -- never to an error -- because the member is trying to
// post a job and a generation problem must not become their problem.

import { jobType } from '@/lib/display'
import { complete, isConfigured } from './anthropic'
import { hasParentVoice, institutionName, isInstitutionPost } from '@/lib/tuitionVoiceCore'
import {
  gradeSubjectsPhrase,
  buildJobTitle,
  budgetSentence,
  composeJobCopy,
  jobCopySystem,
  modePhrase,
  placePhrase,
  unsupportedFacts,
  MIN_WORDS,
  MAX_WORDS,
  type JobCopy,
  type JobSelection,
} from './jobBrief'

export { composeJobCopy, jobCopySystem, unsupportedFacts } from './jobBrief'
export type { JobCopy, JobSelection } from './jobBrief'

function wordCount(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length
}


function factsBlock(sel: JobSelection): string {
  const facts: string[] = []
  // The Job Type LEADS the title, so it must be a fact the model is given
  // (PR50 §3). Without it the model was told to "start with the job type" but
  // never told what it was, so it dropped it or invented "Home Tutor".
  const type = jobType(sel.mode)
  if (type) facts.push(`Job type: ${type}`)
  const voice = { jobType: sel.mode, school: sel.school ?? null, city: sel.city }
  if (isInstitutionPost(voice)) facts.push(`Posted by: ${institutionName(voice) ?? 'a school or academy'}`)
  if (sel.level) facts.push(`Level: ${sel.level}`)
  // Per grade when known (owner, 7 Oct 2026): each grade's own subjects.
  const perGrade = gradeSubjectsPhrase(sel)
  if (perGrade) facts.push(`Subjects by grade: ${perGrade}`)
  else if (sel.subjects.length > 0) facts.push(`Subjects: ${sel.subjects.join(', ')}`)
  const place = placePhrase(sel)
  if (place) facts.push(`Location: ${place}`)
  const mode = modePhrase(sel)
  if (mode) facts.push(`Lessons: ${mode}`)
  if (sel.schedule) facts.push(`Days and times: ${sel.schedule}`)
  // The finished clause ("over Rs 20,000", "between Rs 10,000 and Rs 20,000"),
  // so the model has nothing to reformat into "between over Rs 20,000" (PR46 §4).
  const budget = budgetSentence(sel)
  if (budget) facts.push(`Monthly budget: ${budget}`)
  return facts.join('\n')
}

/**
 * Write the post, and check it before handing it back.
 *
 * Falls back to `composeJobCopy` -- never to an error -- on every failure
 * path: no key, a bad response, unparseable JSON, the wrong length, or a
 * number the parent did not select. The member is trying to post a job; a
 * generation problem must not become their problem.
 */
export async function generateJobCopy(sel: JobSelection): Promise<JobCopy> {
  const fallback = composeJobCopy(sel)

  if (!isConfigured()) {
    return { ...fallback, note: 'unconfigured' }
  }

  const facts = factsBlock(sel)
  if (!facts.trim()) return { ...fallback, note: 'nothing selected' }

  const result = await complete({
    system: jobCopySystem(sel),
    prompt: `Facts:\n${facts}\n\nWrite the advert.`,
  })

  if (!result.ok) {
    console.error('[jobCopy] generation failed:', result.reason)
    return { ...fallback, note: 'failed' }
  }

  let parsed: { title?: unknown; description?: unknown }
  try {
    // Be forgiving about a model that wraps JSON in prose or a fence: take the
    // outermost braces. Being strict here would spend a real API call to
    // produce a fallback we could have had for free.
    const raw = result.text
    const start = raw.indexOf('{')
    const end = raw.lastIndexOf('}')
    if (start === -1 || end <= start) throw new Error('no JSON object in reply')
    parsed = JSON.parse(raw.slice(start, end + 1)) as typeof parsed
  } catch (e) {
    console.error('[jobCopy] unparseable reply:', String(e))
    return { ...fallback, note: 'failed' }
  }

  // Item 17: the title is ALWAYS the standard one built from the selections.
  const modelTitle = typeof parsed.title === 'string' ? parsed.title.trim() : ''
  const title = modelTitle ? buildJobTitle(sel) : ''
  const description = typeof parsed.description === 'string' ? parsed.description.trim() : ''

  if (!title || !description) return { ...fallback, note: 'failed' }
  if (title.length > 200) return { ...fallback, note: 'failed' }

  const words = wordCount(description)
  // A little slack either side of the brief: a 58-word description is not a
  // reason to throw away a good one, but 200 words is a different thing from
  // what was asked for.
  if (words < MIN_WORDS - 10 || words > MAX_WORDS + 20) {
    console.error(`[jobCopy] rejected: ${words} words, wanted ${MIN_WORDS}-${MAX_WORDS}`)
    return { ...fallback, note: 'failed' }
  }

  // PR-27: a school/academy post that came back speaking as a parent is not used.
  if (isInstitutionPost({ jobType: sel.mode, school: sel.school ?? null, city: sel.city }) && hasParentVoice(description)) {
    console.error('[jobCopy] rejected: parent voice in a school/academy post')
    return { ...fallback, note: 'failed' }
  }

  const invented = unsupportedFacts(`${title} ${description}`, sel)
  if (invented.length > 0) {
    console.error('[jobCopy] rejected, unselected figures:', invented.join(', '))
    return { ...fallback, note: 'unverified' }
  }

  return { title, description, source: 'claude' }
}
