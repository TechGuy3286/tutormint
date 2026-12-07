// lib/tuitionVoiceCore.ts
//
// Who is speaking in a tuition's description (PR-27, owner 2 Dec 2026).
//
// A tuition from a school or academy — its Job Type is a school/academy
// teacher role, or a school/academy name is set — is written in the
// INSTITUTION's voice: "We are hiring a STEM Teacher for Grade 3–5 at Step
// School…", never "our child". A home/online tuition from a parent keeps the
// parent's voice. Pure: the description generator ("Write this for me"), the
// Paste a post / Read from image mapping and the one-off re-check of open
// tuitions all read the same rule.

import { schoolFromTitle } from '@/lib/schoolJobsCore'

const HOME_TUTOR = 'home tutor'
const ONLINE_TUTOR = 'online tutor'

export type VoiceInput = {
  /** The Job Type (jobs.teaching_mode), e.g. "STEM Teacher", "Home Tutor". */
  jobType: string | null | undefined
  /** The school or academy name, when the form had it. */
  school?: string | null
  /** The tuition title — the school is read back from it when not given. */
  title?: string | null
  city?: string | null
}

/** The school or academy a post names (the form field first, else its title). */
export function institutionName(p: VoiceInput): string | null {
  const own = (p.school ?? '').replace(/\s+/g, ' ').trim()
  if (own) return own
  return schoolFromTitle(p.title ?? null, p.city ?? null)
}

/**
 * Whether the tuition is posted by a school or academy.
 *
 *   * a school/academy teacher role (any Job Type other than Home Tutor and
 *     Online Tutor — "STEM Teacher", "Primary Teacher", "Principal"…) → yes;
 *   * an Online Tutor post that names a school/academy (an academy hiring
 *     online tutors) → yes;
 *   * a Home Tutor post → never: a school named there is the child's school,
 *     not an employer (the same rule as lib/schoolJobsCore `schoolForJob`).
 */
export function isInstitutionPost(p: VoiceInput): boolean {
  const type = (p.jobType ?? '').trim().toLowerCase()
  if (!type) return false
  if (type === HOME_TUTOR) return false
  if (type === ONLINE_TUTOR) return !!institutionName(p)
  return true
}

/** A parent's words about their own child — wrong in an institution's post. */
export const PARENT_VOICE_RE =
  /\b(?:our|my)\s+(?:(?:little|young|elder|younger|eldest|youngest|two|three)\s+)?(?:child|children|kid|kids|son|sons|daughter|daughters|ward|wards|baby|boy|girl|boys|girls)\b|\bfor\s+my\s+(?:nephew|niece|brother|sister)\b/i

/** Whether a description speaks as a parent about their child. */
export function hasParentVoice(text: string | null | undefined): boolean {
  return PARENT_VOICE_RE.test(text ?? '')
}

/**
 * A plain institution-voice description built only from the form's fields —
 * used when an AI fill for a school/academy post still came back speaking as a
 * parent: "We are hiring a STEM Teacher for Grade 3–5 at Step School in Bahria
 * Town, Lahore. The subjects are Science and Computer Science."
 */
export function institutionDescription(p: VoiceInput & { levels?: string[]; subjects?: string[]; area?: string | null }): string {
  const role = (p.jobType ?? '').replace(/\s*\([^)]*\)\s*$/, '').trim() || 'teacher'
  const at = institutionName(p)
  const levels = (p.levels ?? []).filter(Boolean)
  const where = [p.area, p.city].map((s) => (s ?? '').trim()).filter(Boolean)
  const placeText = where.length > 1 && where[0].toLowerCase() === where[1].toLowerCase() ? where[0] : where.join(', ')
  const subjects = (p.subjects ?? []).filter(Boolean)
  const lines = [
    `We are hiring ${/^[aeiou]/i.test(role) ? 'an' : 'a'} ${role}${levels.length ? ` for ${levels.join(', ')}` : ''}${at ? ` at ${at}` : ''}${placeText ? ` in ${placeText}` : ''}.`,
  ]
  if (subjects.length) lines.push(`The subjects are ${subjects.length > 1 ? `${subjects.slice(0, -1).join(', ')} and ${subjects[subjects.length - 1]}` : subjects[0]}.`)
  lines.push('Please apply if this suits you and tell us about your teaching experience.')
  return lines.join(' ')
}

/** The voice instruction for the AI, or '' for a parent's tuition. */
export function institutionVoiceRule(p: VoiceInput): string {
  if (!isInstitutionPost(p)) return ''
  const name = institutionName(p)
  return [
    `This post is from a school or academy${name ? ` (${name})` : ''}, not a parent.`,
    `Write as the institution, first person plural: "We are hiring a <job type> for <level>${name ? ` at ${name}` : ''}…".`,
    'Never write "our child", "my child", "my son", "my daughter" or anything about a child of the poster.',
  ].join(' ')
}

// ------------------------------------------- re-voicing existing tuitions ---
//
// PR-27 Part B.2: open school/academy tuitions whose AI-written description
// speaks as a parent are rewritten in the institution's voice — the description
// only (never the title, numbers or any other field). Staff-typed text is left.

/** How "Write this for me" and the AI fills open a description. Text that does
 *  not open like this (and was not an AI fill) is treated as staff-written. */
export const GENERATED_OPENING_RE = /^\s*(?:we are looking for|we're looking for|we need an? |we are seeking|we require)/i

/** Whether a stored description was written by the AI (an AI fill, or the
 *  generator's own opening), so it may be rewritten. */
export function isAiWritten(description: string | null | undefined, source: 'ai' | 'manual' | null): boolean {
  if (source === 'ai') return true
  return GENERATED_OPENING_RE.test(description ?? '')
}

export const REVOICE_SYSTEM = [
  'You rewrite one tuition advert for TutorMint, a Pakistani platform where parents, schools and academies find tutors.',
  'The advert is from a school or academy but was written as if by a parent. Rewrite it as the institution, first person plural:',
  '"We are hiring a <job type> for <class> at <school>…".',
  'Rules you must not break:',
  '- Keep every fact that is in the advert (job type, classes, subjects, place, days and times, pay) and add none.',
  '- Keep every number exactly as written. Do not add a number.',
  '- Never write "our child", "my child", "our children", "my son", "my daughter", or anything about a child of the poster.',
  '- Never say the classes are at a home or "our home"; give the place only as an area and city.',
  '- Call the pay the monthly salary.',
  '- No greeting, no sign-off, no emoji, no hashtags, no markdown, no superlatives.',
  '- Keep it about the same length as the advert.',
  'Reply as JSON only, exactly: {"description": "..."}',
].join('\n')

export function revoicePrompt(p: { jobType: string; school: string; description: string }): string {
  const by = p.school.trim()
    ? p.school
    : 'a school or academy whose name is not given. Do not invent a name: write "We are hiring a <job type> for <class>…" with no school name.'
  return [`Job type: ${p.jobType}`, `Posted by: ${by}`, '', 'Advert:', p.description].join('\n')
}

// ---------------------------------- PR-28 Part F: posts with no school name ---
//
// PR-27 left 29 open teacher-type posts that name no school and still say "our
// child". Only those whose Mode (lib/tuitionModeCore) is At school / At academy
// / At school or academy are rewritten — a Home or Online one (old both/either
// values read "Home or Online") is left. Same limits: description only,
// AI-written only, a description with anything number-shaped is skipped, and a
// rewrite that adds a number — or names a school the post never named — is
// refused.

export const SCHOOL_MODES = ['At school', 'At academy', 'At school or academy'] as const

/** Is this an open post the PR-28 pass may rewrite (before the AI-written and
 *  number checks)? A teacher-type post with NO school name, in a school Mode,
 *  speaking as a parent. */
export function unnamedSchoolCandidate(p: VoiceInput & { description: string | null | undefined; mode: string | null }): boolean {
  if (!isInstitutionPost(p) || institutionName(p)) return false
  if (!p.mode || !(SCHOOL_MODES as readonly string[]).includes(p.mode)) return false
  return hasParentVoice(p.description)
}

const INVENTED_NAME_RE = /\b(?:at|from)\s+(?:[A-Z][\w'&.-]*\s+){1,5}(?:School|Academy|College|Institute|System|Campus)s?\b/

/** revoiceProblem, plus: a post that named no school must not gain one. */
export function revoiceProblemUnnamed(before: string, after: string): string | null {
  const p = revoiceProblem(before, after)
  if (p) return p
  if (INVENTED_NAME_RE.test(after) && !INVENTED_NAME_RE.test(before)) return 'invented name'
  return null
}

const numbersIn = (s: string): string[] => (s.match(/\d[\d,]*/g) ?? []).map((n) => n.replace(/,/g, ''))

/** Why a rewrite cannot be used, or null when it can. */
export function revoiceProblem(before: string, after: string): string | null {
  const text = (after ?? '').trim()
  if (!text) return 'empty'
  if (hasParentVoice(text)) return 'parent voice'
  if (/\b(?:our|my)\s+(?:own\s+)?home\b|\bat\s+home\b/i.test(text)) return 'home'
  const had = new Set(numbersIn(before))
  if (numbersIn(text).some((n) => !had.has(n))) return 'new number'
  const words = text.split(/\s+/).length
  const was = (before ?? '').trim().split(/\s+/).length
  if (words < Math.min(20, was) || words > Math.max(160, was * 1.6)) return 'length'
  return null
}
