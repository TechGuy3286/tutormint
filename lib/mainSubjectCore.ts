// lib/mainSubjectCore.ts — PURE, client-safe (PR-24, owner 29 Nov 2026).
//
// Every tutor has ONE main subject (a subject + level, i.e. one of their own
// taxonomy_master rows). It leads the profile's title and meta description, the
// OG text, the Person/ProfilePage structured data, the first subject chip on the
// profile and on Browse cards, and the creatives — so a Computer Science tutor
// is never called an "Arabic and English tutor" because those come first
// alphabetically.
//
// Chosen automatically, in order (`MAIN_SUBJECT_SOURCES`):
//   1. 'experience'  the strongest teaching-experience entry in the tutor's
//                    subjects (most years). TutorMint stores no experience
//                    entries today (only the experience band), so the input is
//                    optional and normally empty — the rule is ready for them.
//   2. 'about'       the subject the tagline (×3) and About text (×1) name most.
//   3. 'degree'      the subject named by the highest degree.
//   4. 'most_taught' the subject with the most levels on the profile.
// A tutor may pick it in Edit Profile ('hand'); a hand pick is never overwritten
// while it is still one of their subjects.
//
// Experience for display ("Computer Science · 12+ years"): an experience
// entry's years; else an exact number the tutor wrote in the tagline/About
// ("12+ years", "over 12 years"); else the experience band ("10+ years").
// Unit-tested by scripts/test-pr24.ts.

export const MAIN_SUBJECT_SOURCES = ['experience', 'about', 'degree', 'most_taught'] as const
export type AutoSource = (typeof MAIN_SUBJECT_SOURCES)[number]
export type MainSubjectSource = AutoSource | 'hand'

/** One of the tutor's own taxonomy rows. `rank` orders levels (higher = more
 *  advanced: category sort, then level sort). */
export type SubjectRow = {
  masterId: number
  subjectSlug: string | null
  subjectName: string | null
  levelSlug: string
  levelName: string
  rank: number
}

export type ExperienceEntry = { title: string; years: number; teaching: boolean }

export type MainSubjectInput = {
  subjects: SubjectRow[]
  headline?: string | null
  bio?: string | null
  /** Degree titles as written ("MSc IT/Computer Sci", "BS Physics"). */
  degrees?: string[]
  experience?: ExperienceEntry[]
  /** The tutor's own pick (master id), if any. */
  hand?: number | null
}

export type MainSubject = { masterId: number; source: MainSubjectSource }

// ------------------------------------------------------------------ text

const norm = (s: string) =>
  ` ${s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `

/** Words that alone stand for a subject in a tutor's own text. Keyed by a
 *  word in the subject's name; each value is matched as a whole word. */
const ALIASES: Record<string, string[]> = {
  mathematics: ['math', 'maths'],
  'computer science': ['cs', 'computer'],
  'information technology': ['it'],
  ict: ['it', 'computer'],
  islamiat: ['islamiyat', 'islamiat'],
  islamiyat: ['islamiyat', 'islamiat'],
  'islamic studies': ['islamiyat', 'islamiat'],
  quran: ['quran', 'qur an'],
  biology: ['bio'],
  chemistry: ['chem'],
  physics: ['physics'],
  english: ['english'],
  urdu: ['urdu'],
}

/** The phrases that mean this subject in free text: its whole name, each part
 *  of a "A / B" name, then the short aliases (weaker). */
export function subjectPhrases(name: string): { phrase: string; strong: boolean }[] {
  const out: { phrase: string; strong: boolean }[] = []
  const add = (p: string, strong: boolean) => {
    const n = norm(p).trim()
    if (n && !out.some((x) => x.phrase === n)) out.push({ phrase: n, strong })
  }
  add(name, true)
  for (const part of name.split('/')) add(part.replace(/\(.*?\)/g, ''), true)
  const whole = norm(name).trim()
  for (const [key, words] of Object.entries(ALIASES)) {
    if (whole === key || (whole.includes(key) && whole.split(' ').length <= key.split(' ').length + 1)) for (const w of words) add(w, false)
  }
  return out
}

function countPhrase(text: string, phrase: string): number {
  if (!phrase) return 0
  let n = 0
  let i = text.indexOf(` ${phrase} `)
  while (i >= 0) {
    n++
    i = text.indexOf(` ${phrase} `, i + phrase.length + 1)
  }
  return n
}

type Subj = { key: string; name: string; rows: SubjectRow[] }

/** The tutor's subjects grouped by subject (a level-only row is its own subject). */
export function groupSubjects(rows: SubjectRow[]): Subj[] {
  const by = new Map<string, Subj>()
  for (const r of rows) {
    const key = r.subjectSlug ? `s:${r.subjectSlug}` : `l:${r.levelSlug}`
    const name = (r.subjectSlug ? r.subjectName : r.levelName) ?? ''
    if (!name.trim()) continue
    const g = by.get(key) ?? { key, name: name.trim(), rows: [] }
    g.rows.push(r)
    by.set(key, g)
  }
  return [...by.values()]
}

/** How strongly a text names each subject: whole names 2, aliases 1; a longer
 *  name that contains a shorter one ("Computer Science & Entrepreneurship")
 *  takes those words, so the shorter one is not counted twice there. */
/** Words about the LANGUAGE a tutor teaches in ("English medium", "teach in
 *  Urdu", "fluent in English") are not a subject. */
const MEDIUM_RE = / (?:(?:in|through|via|fluent in|good in|both) (?:english|urdu)(?: and (?:english|urdu))?|(?:english|urdu)(?: and (?:english|urdu))? (?:medium|language|languages|speaking|communication|fluency)) /g

export function withoutMediumWords(normText: string): string {
  let t = normText
  for (let i = 0; i < 3; i++) t = t.replace(MEDIUM_RE, '  ')
  return t
}

function textScores(text: string, subjects: Subj[]): Map<string, number> {
  const t = withoutMediumWords(norm(text))
  const scores = new Map<string, number>()
  const strong = subjects
    .flatMap((s) => subjectPhrases(s.name).filter((p) => p.strong).map((p) => ({ s, p: p.phrase })))
    .sort((a, b) => b.p.length - a.p.length)
  let rest = t
  for (const { s, p } of strong) {
    const n = countPhrase(rest, p)
    if (n > 0) {
      scores.set(s.key, (scores.get(s.key) ?? 0) + 2 * n)
      rest = rest.split(` ${p} `).join('  ')
    }
  }
  for (const s of subjects) {
    for (const p of subjectPhrases(s.name).filter((x) => !x.strong)) {
      const n = countPhrase(rest, p.phrase)
      if (n > 0) scores.set(s.key, (scores.get(s.key) ?? 0) + n)
    }
  }
  return scores
}

/** The best subject by score; ties → more levels taught, then name. Null if none scored. */
function best(subjects: Subj[], score: (s: Subj) => number): Subj | null {
  const ranked = subjects
    .map((s) => ({ s, n: score(s) }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || b.s.rows.length - a.s.rows.length || a.s.name.localeCompare(b.s.name))
  return ranked[0]?.s ?? null
}

// ------------------------------------------------------------------ degrees

const DEGREE_RANK: [RegExp, number][] = [
  [/\b(phd|ph d|doctorate|dphil)\b/, 6],
  [/\b(mphil|m phil|ms|m s|msc|m sc|ma|m a|mba|mcs|mit|med|m ed|master|masters|llm|meng)\b/, 5],
  [/\b(bs|b s|bsc|b sc|ba|b a|bba|bcs|bit|bed|b ed|bachelor|bachelors|llb|be|beng|mbbs|bds|pharm d|pharmd|dvm)\b/, 4],
  [/\b(adp|associate|diploma|dae)\b/, 3],
  [/\b(fsc|f sc|fa|f a|ics|i com|icom|intermediate|a level|a levels|hssc)\b/, 2],
  [/\b(matric|matriculation|ssc|o level|o levels)\b/, 1],
]

export function degreeRank(title: string): number {
  const t = norm(title)
  for (const [re, n] of DEGREE_RANK) if (re.test(t)) return n
  return 0
}

/** Does a degree title name this subject? Every word of the subject's name (3+
 *  letters) appears in the title, a word written short counting ("Sci" for
 *  Science); or one of its aliases is a word of the title. */
export function degreeNames(title: string, subjectName: string): boolean {
  const words = norm(title).trim().split(' ')
  for (const { phrase, strong } of subjectPhrases(subjectName)) {
    const need = phrase.split(' ').filter((w) => w.length >= 3 || !strong)
    if (need.length === 0) continue
    if (!strong) {
      if (need.length === 1 && words.includes(need[0])) return true
      continue
    }
    if (need.every((w) => words.some((x) => x === w || (x.length >= 3 && w.startsWith(x))))) return true
  }
  return false
}

// ------------------------------------------------------------------ choose

function levelFor(s: Subj, text: string): SubjectRow {
  // A level the tutor's own words name ("O Level", "FSc"), else the most advanced.
  const t = norm(text)
  const named = s.rows.filter((r) => countPhrase(t, norm(r.levelName).trim()) > 0)
  const pool = named.length ? named : s.rows
  return [...pool].sort((a, b) => b.rank - a.rank || a.masterId - b.masterId)[0]
}

/** The automatic choice (ignores a hand pick). Null when the tutor has no subjects. */
export function autoMainSubject(input: MainSubjectInput): { masterId: number; source: AutoSource } | null {
  const subjects = groupSubjects(input.subjects)
  if (subjects.length === 0) return null
  const text = `${input.headline ?? ''} ${input.bio ?? ''}`

  // 1. The strongest teaching entry that is one of their subjects.
  const entries = (input.experience ?? []).filter((e) => e.teaching && e.years > 0).sort((a, b) => b.years - a.years)
  for (const e of entries) {
    const s = best(subjects, (x) => textScores(e.title, [x]).get(x.key) ?? 0)
    if (s) return { masterId: levelFor(s, `${e.title} ${text}`).masterId, source: 'experience' }
  }

  // 2. Tagline (counts three times) and About.
  const head = textScores(input.headline ?? '', subjects)
  const bio = textScores(input.bio ?? '', subjects)
  const fromText = best(subjects, (s) => 3 * (head.get(s.key) ?? 0) + (bio.get(s.key) ?? 0))
  if (fromText) return { masterId: levelFor(fromText, text).masterId, source: 'about' }

  // 3. The highest degree that names one of their subjects.
  const degrees = (input.degrees ?? []).map((d) => d.trim()).filter(Boolean).sort((a, b) => degreeRank(b) - degreeRank(a))
  for (const d of degrees) {
    const s = best(subjects, (x) => (degreeNames(d, x.name) ? 1 : 0))
    if (s) return { masterId: levelFor(s, text).masterId, source: 'degree' }
  }

  // 4. The subject taught at the most levels.
  const most = [...subjects].sort((a, b) => b.rows.length - a.rows.length || Math.max(...b.rows.map((r) => r.rank)) - Math.max(...a.rows.map((r) => r.rank)) || a.name.localeCompare(b.name))[0]
  return { masterId: levelFor(most, text).masterId, source: 'most_taught' }
}

/** The main subject: the tutor's own pick while it is still one of their
 *  subjects, else the automatic choice. */
export function chooseMainSubject(input: MainSubjectInput): MainSubject | null {
  if (input.hand != null && input.subjects.some((s) => s.masterId === input.hand)) return { masterId: input.hand, source: 'hand' }
  return autoMainSubject(input)
}

// ------------------------------------------------------------------ display

/** The main subject's display name (the level's name for a level-only row). */
export function mainSubjectName(row: Pick<SubjectRow, 'subjectName' | 'levelName'> | null | undefined): string | null {
  const n = (row?.subjectName || row?.levelName || '').trim()
  return n || null
}

/** An exact number of years the tutor wrote ("12+ years", "over 12 years",
 *  "12 yrs"), as shown: "12+ years". Null when none (or not believable). */
export function writtenYears(text: string | null | undefined): string | null {
  const t = (text ?? '').toLowerCase()
  let bestN = 0
  let plus = false
  // (?<!\d): "2026 years" is not "26 years".
  const re = /(over|more than|above)?\s*(?<![\d.])(\d{1,2})\s*(\+)?\s*(?:years?|yrs?)\b/g
  for (let m = re.exec(t); m; m = re.exec(t)) {
    const n = Number(m[2])
    if (n < 1 || n > 50) continue
    if (n > bestN) {
      bestN = n
      plus = !!m[3] || !!m[1]
    }
  }
  if (!bestN) return null
  return `${bestN}${plus ? '+' : ''} year${bestN === 1 && !plus ? '' : 's'}`
}

/** The experience band as words ("10+ years", "3–5 years"), from the shared bands. */
export type BandLabel = (years: number | null | undefined) => { en: string }

/**
 * "12+ years" for display: an experience entry's years, else a number the
 * tutor wrote, else the band. Null for "New to teaching" / nothing on file.
 */
export function experienceYearsText(o: { entryYears?: number | null; headline?: string | null; bio?: string | null; bandYears?: number | null; band: BandLabel }): string | null {
  if (o.entryYears && o.entryYears > 0) return `${o.entryYears} year${o.entryYears === 1 ? '' : 's'}`
  const written = writtenYears(o.headline) ?? writtenYears(o.bio)
  if (written) return written
  if (o.bandYears && o.bandYears > 0) return o.band(o.bandYears).en
  return null
}

/** "Computer Science · 12+ years" (profile, cards). Just the subject when no years. */
export function mainSubjectLine(subject: string | null, years: string | null): string | null {
  if (!subject) return null
  return years ? `${subject} · ${years}` : subject
}

/** The creatives' short line instead of the tagline: "Computer Science · 12+
 *  years teaching"; "Computer Science tutor" when no years; null with no subject. */
export function creativeShortLine(subject: string | null, years: string | null): string | null {
  if (!subject) return null
  return years ? `${subject} · ${years} teaching` : `${subject} tutor`
}

/** Put the main subject's items first, keeping the rest in order. */
export function mainFirst<T>(items: T[], isMain: (t: T) => boolean): T[] {
  return [...items.filter(isMain), ...items.filter((t) => !isMain(t))]
}
