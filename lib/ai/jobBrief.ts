// lib/ai/jobBrief.ts
//
// Turning a set of SELECTIONS into a job title and description.
//
// The parent picks: level, grade, subjects, city, area, mode, budget band,
// days and times. They write nothing. Two things can then produce the words:
//
//   composeJobCopy()   deterministic, always available, no network. This is
//                      the fallback AND the yardstick. Here.
//   generateJobCopy()  Claude, warmer and more natural, checked against the
//                      selections before it is returned. In lib/ai/jobCopy.ts.
//
// EVERYTHING IN THIS FILE IS PURE, and that is why it is its own file:
// jobCopy.ts reaches the Anthropic API through a module that imports
// 'server-only', which by design refuses to load anywhere but a server
// component -- including in a test runner. The composer and the verifier are
// the two parts most worth testing, so they are kept on this side of that
// line. Same reasoning as lib/feedGrouping.ts.
//
// THE RULE THAT SHAPES ALL OF IT: nothing may appear in the text that the
// parent did not select. A generated post is published under their name on a
// public board; a sentence saying "she is currently getting a C and needs to
// reach an A" is a claim about a real child that nobody made. So the prompt
// forbids invention, AND the output is verified against the selection set
// afterwards -- because an instruction in a prompt is a request, not a
// guarantee, and the verifier is the part that holds when the model is having
// an imaginative day.
//
// What the verifier can and cannot do is stated at `unsupportedFacts()`.

import { jobType } from '@/lib/display'
import { feeChipLabel } from '@/lib/feeBands'
import { isOnlineTitle, shortJobTitle } from '@/lib/jobTitlesCore'
import { placeLabel } from '@/lib/place'
import { buildTuitionTitle } from '@/lib/tuitionTitle'
import { displayGroups, type GradeGroup } from '@/lib/gradeSubjects'
import { institutionName, institutionVoiceRule, isInstitutionPost } from '@/lib/tuitionVoiceCore'

export type JobSelection = {
  /** Taxonomy level name, e.g. "O Levels". Resolved server-side from ids. */
  level: string | null
  /** Subject names, resolved server-side from taxonomy_master ids. */
  subjects: string[]
  city: string | null
  area: string | null
  /** The job's Job Type title (migration 77), e.g. "Home Tutor" / "O Levels Teacher". */
  mode: string | null
  budgetMin: number | null
  budgetMax: number | null
  /** Days and times, as picked from the schedule chips. */
  schedule: string | null
  /** The selected grades (item 17): the title's Class segment ("Grade 1–5"). */
  levels?: string[]
  /** Preferred tutor gender ('male' | 'female' | 'trans'), or null. */
  gender?: string | null
  /** Optional school or academy name; the title uses the area when empty. */
  school?: string | null
  /** Subjects per grade (owner, 7 Oct 2026), names resolved server-side. When
   *  present the description lists each grade's own subjects. */
  gradeSubjects?: GradeGroup[]
}

export type JobCopy = {
  title: string
  description: string
  /** 'claude' when the model wrote it, 'composed' when this file did. */
  source: 'claude' | 'composed'
  /** Set when a generation was attempted and did not produce usable text. */
  note?: string
}

export const MIN_WORDS = 60
export const MAX_WORDS = 100

// ---------------------------------------------------------------- pieces ---

function subjectPhrase(subjects: string[]): string {
  const s = subjects.filter(Boolean)
  if (s.length === 0) return ''
  if (s.length === 1) return s[0]
  if (s.length === 2) return `${s[0]} and ${s[1]}`
  return `${s.slice(0, -1).join(', ')} and ${s[s.length - 1]}`
}

/**
 * The per-grade subjects as one clause: "Grade 1: English and Urdu; Grade 2:
 * Mathematics" — or, when every grade has the same subjects, "Grades 1–3:
 * English and Urdu". Empty when there is no per-grade data (or only one grade,
 * where the plain subject list says it already).
 */
export function gradeSubjectsPhrase(sel: JobSelection): string {
  const groups = displayGroups(sel.gradeSubjects ?? [])
  if (groups.length === 0 || (groups.length === 1 && (sel.gradeSubjects ?? []).length <= 1)) return ''
  return groups.map((g) => `${g.label}: ${subjectPhrase(g.subjects)}`).join('; ')
}

export function placePhrase(sel: JobSelection): string {
  // Never repeat the city (owner, 5 Oct 2026) — one builder, lib/place.ts.
  return placeLabel(sel.area, sel.city)
}

export function budgetPhrase(sel: JobSelection): string {
  if (sel.budgetMin === null && sel.budgetMax === null) return ''
  return feeChipLabel(
    sel.budgetMin === null ? '' : String(sel.budgetMin),
    sel.budgetMax === null ? '' : String(sel.budgetMax),
  )
}

/**
 * The budget as ONE grammatical clause that drops straight into a sentence —
 * "over Rs 20,000", "between Rs 10,000 and Rs 20,000", "under Rs 5,000" — so the
 * generator never joins two phrasings ("between over Rs 20,000") (PR46 §4).
 *
 * It reads the band label `budgetPhrase` produces and turns each shape into its
 * clause: a hyphen range ("Rs 10,000 - 20,000") becomes "between Rs A and Rs B";
 * an "Over"/"Under" band lowercases its lead word; the "From"/"Up to" open-ended
 * forms (a hand-set URL) become "from Rs X" / "up to Rs X"; and a degenerate
 * range whose ends match collapses to the single figure. Empty when no budget.
 */
export function budgetSentence(sel: JobSelection): string {
  const phrase = budgetPhrase(sel)
  if (!phrase) return ''
  // A range — the band label ("Rs 5,000 - 10,000") or a free pair — where the
  // second number carries no "Rs".
  const range = phrase.match(/^Rs\s+([\d,]+)\s*-\s*(?:Rs\s+)?([\d,]+)$/i)
  if (range) {
    return range[1] === range[2] ? `Rs ${range[1]}` : `between Rs ${range[1]} and Rs ${range[2]}`
  }
  if (/^under\s+/i.test(phrase)) return phrase.replace(/^under\s+/i, 'under ')
  if (/^over\s+/i.test(phrase)) return phrase.replace(/^over\s+/i, 'over ')
  if (/^from\s+/i.test(phrase)) return phrase.replace(/^from\s+/i, 'from ')
  if (/^up to\s+/i.test(phrase)) return phrase.replace(/^up to\s+/i, 'up to ')
  return phrase
}

export function modePhrase(sel: JobSelection): string {
  const m = jobType(sel.mode)
  if (!m) return ''
  if (isOnlineTitle(m)) return 'online'
  if (m === 'Home Tutor') return 'in person'
  // A specific teacher / school title (e.g. "O Levels Teacher") carries its own
  // meaning; there is no in-person/online phrase to add for it.
  return ''
}

/**
 * The tuition title (owner, 6 Oct 2026, item 17): "Post type | Class | School
 * name | City" — e.g. "Female Home Tutor Required | Grade 6 | Johar Town |
 * Lahore". Built by lib/tuitionTitle from the poster's own selections, so it is
 * the same whether Claude or the composer writes the description, and the city
 * is never repeated. The poster can still edit it before posting.
 */
export function buildJobTitle(sel: JobSelection): string {
  return buildTuitionTitle({
    mode: sel.mode,
    gender: sel.gender ?? null,
    levels: sel.levels && sel.levels.length > 0 ? sel.levels : sel.level ? [sel.level] : [],
    school: sel.school ?? null,
    area: sel.area,
    city: sel.city,
  })
}

// ------------------------------------------------------------- composed ----

/**
 * The plain version, built from the selections and nothing else.
 *
 * This is what a parent gets when there is no API key, when the call fails,
 * and when the generated text does not survive the verifier. It is meant to be
 * unremarkable and correct, not good -- a parent can edit it, and an
 * unremarkable post that is true beats an absent one every time.
 */
export function composeJobCopy(sel: JobSelection): JobCopy {
  const subject = subjectPhrase(sel.subjects)
  const place = placePhrase(sel)
  const mode = modePhrase(sel)
  const budget = budgetSentence(sel)

  const title = buildJobTitle(sel)

  const lines: string[] = []
  const perGrade = gradeSubjectsPhrase(sel)

  // PR-27: a school or academy speaks as the institution — "We are hiring a STEM
  // Teacher for Grade 3–5 at Step School…" — never about "our child".
  const voice = { jobType: sel.mode, school: sel.school ?? null, city: sel.city }
  if (isInstitutionPost(voice)) {
    const role = shortJobTitle(jobType(sel.mode) ?? '') || 'teacher'
    const at = institutionName(voice)
    const levelText = sel.levels && sel.levels.length > 0 ? sel.levels.join(', ') : sel.level
    lines.push(
      `We are hiring ${/^[aeiou]/i.test(role) ? 'an' : 'a'} ${role}${levelText ? ` for ${levelText}` : ''}${at ? ` at ${at}` : ''}.`,
    )
    if (perGrade) lines.push(`The subjects are ${perGrade}.`)
    else if (subject) lines.push(`The subjects are ${subject}.`)
    if (place) lines.push(`We are based in ${place}.`)
    if (mode) lines.push(`Classes are ${mode}.`)
    if (sel.schedule) lines.push(`Classes are ${sel.schedule}.`)
    if (budget) lines.push(`The monthly salary is ${budget}.`)
    lines.push('Please apply if this suits you and tell us about your teaching experience.')
    return { title, description: lines.join(' '), source: 'composed' }
  }

  lines.push(
    perGrade
      ? `We are looking for a tutor for these subjects — ${perGrade}.`
      : subject
        ? `We are looking for a tutor for ${subject}${sel.level ? ` at ${sel.level}` : ''}.`
        : `We are looking for a tutor${sel.level ? ` for ${sel.level}` : ''}.`,
  )
  if (place) lines.push(`We are in ${place}.`)
  if (mode) lines.push(`Lessons can be ${mode}.`)
  if (sel.schedule) lines.push(`We are hoping for ${sel.schedule}.`)
  // budgetSentence already reads as one clause ("over Rs 20,000", "between
  // Rs 10,000 and Rs 20,000") — never two phrasings joined (PR46 §4).
  if (budget) lines.push(`Our monthly budget is ${budget}.`)
  lines.push('Please get in touch if this suits you and tell us about your experience.')

  return { title, description: lines.join(' '), source: 'composed' }
}

// -------------------------------------------------------------- verifier ---

/**
 * Facts in the text that the parent did not select.
 *
 * WHAT IT CATCHES, and it is deliberately narrow: NUMBERS. Almost every way
 * this could embarrass a parent is numeric -- an exam grade, a percentage, a
 * fee, a number of days or hours, a child's age, a year. Those are the claims
 * that read as specific and checkable, and they are the ones a reader will
 * believe. A number that appears in the output and in none of the selections
 * was invented, and that is a decidable question rather than a judgement call.
 *
 * WHAT IT DOES NOT CATCH: invented prose. "She is a bright girl who has always
 * enjoyed the subject" is unsupported and this will not see it. That is the
 * accepted limit -- the prompt argues against it, the 60-100 word ceiling
 * leaves little room for it, and the parent reads and edits everything before
 * it posts. The verifier exists for the class of invention that is both likely
 * and damaging, not for every possible one.
 *
 * Ordinals inside a selected name ("Grade 9 & 10", "Semester 1 - 8") are
 * supported by definition, because the selection text is searched too.
 */
export function unsupportedFacts(text: string, sel: JobSelection): string[] {
  const allowed = new Set<string>()

  // Both forms of every figure. The band label a person would write is
  // "Rs 10,000 - 20,000" while the stored bounds are 10000 and 19999, and a
  // digits-only scan of the label yields "10","000","20","000" -- which
  // matches nothing in an output that writes "20,000". Collecting the
  // comma-separated run AND its bare form is what makes the two comparable.
  const addNumbers = (s: string | null | undefined) => {
    for (const m of String(s ?? '').matchAll(/\d[\d,]*/g)) {
      allowed.add(m[0])
      allowed.add(m[0].replace(/,/g, ''))
    }
  }

  addNumbers(sel.level)
  sel.subjects.forEach(addNumbers)
  ;(sel.gradeSubjects ?? []).forEach((g) => { addNumbers(g.grade); g.subjects.forEach(addNumbers) })
  addNumbers(sel.city)
  addNumbers(sel.area)
  addNumbers(sel.schedule)
  addNumbers(sel.school)
  ;(sel.levels ?? []).forEach(addNumbers)
  if (sel.budgetMin !== null) {
    addNumbers(String(sel.budgetMin))
    // "Rs 10,000" and "10000" are the same figure written two ways, and the
    // model will reasonably write the readable one.
    addNumbers(sel.budgetMin.toLocaleString('en-PK'))
  }
  if (sel.budgetMax !== null) {
    addNumbers(String(sel.budgetMax))
    addNumbers(sel.budgetMax.toLocaleString('en-PK'))
  }
  // The band label is what a person would actually write: "Rs 10,000 - 20,000"
  // for a band stored as 10000/19999. Both ends of the phrasing are allowed.
  addNumbers(budgetPhrase(sel))

  const found: string[] = []
  for (const m of text.matchAll(/\d[\d,]*/g)) {
    const raw = m[0]
    const bare = raw.replace(/,/g, '')
    if (allowed.has(bare) || allowed.has(raw)) continue
    // A number written with separators is checked in both forms, since
    // "10,000" in the output and "10000" in the selection are one figure.
    if ([...allowed].some((a) => a.replace(/,/g, '') === bare)) continue
    found.push(raw)
  }
  return [...new Set(found)]
}

function wordCount(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length
}

// ------------------------------------------------------- the AI prompt ---

const PARENT_VOICE =
  'You are writing in the parent\'s own voice: first person plural ("we"), plain and warm, the way a parent in Lahore or Karachi would actually write a note.'
const NO_CHILD = '- Do NOT describe the child. You have not met them and the parent has not told you anything about them.'

const SYSTEM_LINES = [
  'You write short tuition adverts for TutorMint, a Pakistani platform where parents find tutors.',
  PARENT_VOICE,
  'Rules you must not break:',
  '- Use ONLY the facts given to you. Invent nothing.',
  '- Do NOT mention a grade, mark, percentage, exam result, age, budget, fee, day or time unless it is in the facts.',
  '- Write the monthly budget EXACTLY as it appears in the facts (for example "over Rs 20,000" or "between Rs 10,000 and Rs 20,000"). Do NOT put another word such as "between", "around", "about" or "up to" in front of it.',
  NO_CHILD,
  '- No corporate filler: no "passionate", no "dynamic", no "we are seeking a highly qualified individual".',
  '- No greeting, no sign-off, no emoji, no hashtags, no markdown.',
  `- The description must be between ${MIN_WORDS} and ${MAX_WORDS} words.`,
  // The TITLE is built from the selections in code (owner, 6 Oct 2026, item 17:
  // "Post type | Class | School name | City"), not by the model, so the model's
  // title is replaced. A title is still asked for to keep the reply shape.
  '- The title can be one short line; it is replaced by a standard title built from the facts.',
  '- Write the location EXACTLY as the "Location" fact gives it. Never repeat the city: "Bahria Town, Lahore", never "Bahria Town Lahore, Lahore".',
  'Reply as JSON only, exactly: {"title": "...", "description": "..."}',
]

/**
 * The system prompt for this post (PR-27, owner 2 Dec 2026): a school or
 * academy's post is written as the institution ("We are hiring a STEM Teacher
 * for Grade 3–5 at Step School…"), never about "our child"; every other post
 * keeps the parent's voice.
 */
export function jobCopySystem(sel: JobSelection): string {
  const rule = institutionVoiceRule({ jobType: sel.mode, school: sel.school ?? null, city: sel.city })
  if (!rule) return SYSTEM_LINES.join('\n')
  return SYSTEM_LINES.map((l) =>
    l === PARENT_VOICE
      ? rule
      : l === NO_CHILD
        ? '- Do NOT describe pupils or a child, and do NOT say the classes are at anyone\'s home.'
        : l.replace('where parents find tutors', 'where parents, schools and academies find tutors'),
  ).join('\n')
}
