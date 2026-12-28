// lib/hubCopy.ts
//
// The words on a hub page (owner, 12 Oct 2026): a short intro and three
// questions and answers, built ONLY from the page's own live data — the count,
// the areas, the levels, the budgets present. Because each of those differs by
// page, no two hubs read the same, and nothing here is invented: a fact the
// page does not hold is left out with its sentence.
//
// Pure. The FAQ a page shows and the FAQPage JSON-LD it emits are the same
// array, so the structured data can never say what the page does not.

import { fitTitle, seoDescription, BRAND } from '@/lib/seo'
import { liveDaysLabel } from '@/lib/tuitionStatus'
import { FREE_PROFILE_APPLY_LINE } from '@/lib/feePositioningCore'
import { tidyTitleSpacing } from '@/lib/cleanTitle'

export type HubFacts = {
  count: number
  /** Areas represented, busiest first. */
  areas: string[]
  /** Class levels represented ("Grade 6–8", "O Levels"). */
  levels: string[]
  /** Job Types represented ("Home Tutor", "Primary Teacher"). */
  jobTypes: string[]
  budgetMin: number | null
  budgetMax: number | null
  /** PR-40: the typical (median) monthly pay on the posts, rounded to Rs 500. */
  budgetTypical?: number | null
  /** PR-41: the levels the INTRO names, grouped by level name (introLevelGroups). */
  introLevels?: string[]
}

export type HubKind = 'city' | 'area' | 'female' | 'online' | 'school'
export type Faq = { q: string; a: string }

const rs = (n: number) => `Rs ${n.toLocaleString('en-PK')}`
const plural = (n: number, one: string, many = one + 's') => (n === 1 ? one : many)

function words(items: string[], max = 3): string {
  const xs = items.filter(Boolean).slice(0, max)
  if (xs.length === 0) return ''
  if (xs.length === 1) return xs[0]
  return `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`
}

export function distinctWords(values: (string | null | undefined)[], max = 5): string[] {
  const out: string[] = []
  for (const v of values) {
    const t = (v ?? '').trim()
    if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t)
    if (out.length >= max) break
  }
  return out
}

/** PR-40: tidy the spacing a post carries — "FA ( Part I" → "FA (Part I", "ICS ," → "ICS,".
 *  PR-41: the one rule shared with tuition titles (lib/cleanTitle). */
export function tidySpacing(s: string): string {
  return tidyTitleSpacing(s)
}

/**
 * PR-40 (owner, 28 Dec 2026): the distinct levels / subjects the posts cover.
 * A post's level line can hold several ("FSC Part I & Part II, ICS"), so each
 * is split on commas first; then spacing is tidied and repeats are dropped,
 * compared without case, spaces or dots ("I Com" = "I.Com"). At most `max`.
 */
export function distinctItems(values: (string | null | undefined)[], max = 4): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const v of values) {
    for (const part of (v ?? '').split(',')) {
      const t = tidySpacing(part).replace(/^(and|&)\s+/i, '')
      const key = t.toLowerCase().replace(/[\s.]+/g, '')
      if (!key || seen.has(key)) continue
      seen.add(key)
      out.push(t)
      if (out.length >= max) return out
    }
  }
  return out
}

// ------------------------------------------------- PR-41: intro level groups ---

/** Pakistan's school bands: a grade is grouped with the others in its band. */
const GRADE_BANDS: readonly [number, number][] = [[1, 5], [6, 8], [9, 10], [11, 12]]
const bandOf = (n: number) => GRADE_BANDS.findIndex(([lo, hi]) => n >= lo && n <= hi)

const GRADE_RE = /^grade\s+(\d{1,2})(?:\s*[–—-]\s*(\d{1,2}))?\b/i
const FA_FSC_RE = /^(fa|f\.?\s?sc)\b/i
const O_LEVEL_RE = /^o[\s-]*levels?\b/i
const A_LEVEL_RE = /^a[\s-]*levels?\b/i

/**
 * PR-41 (owner, 28 Dec 2026): the levels a city intro names, grouped by their
 * level name so the sentence stays short. Used by the intro ONLY (the FAQ and
 * the meta description keep their own list).
 *   - "Grade 9–10 - Arts", "Grade 10 - Science", "Grade 9 - Science" → "Grade 9–10"
 *     (the stream is dropped; grades merge inside their school band — 1–5,
 *     6–8, 9–10, 11–12 — and show only the grades the posts really have);
 *   - "FA (Part I & Part II)", "FSC Part I & Part II" → "FA / FSC (Part I & II)";
 *   - any O Level / A Level line → "O Levels" / "A Levels";
 *   - anything else as written (spacing tidied), repeats dropped.
 * Kept in the order the groups first appear; at most `max`.
 */
export function introLevelGroups(values: (string | null | undefined)[], max = 4): string[] {
  type G = { key: string; label: () => string }
  const order: G[] = []
  const seen = new Map<string, G>()
  const bands = new Map<number, Set<number>>()
  const fa = { names: new Set<string>(), p1: false, p2: false }
  const add = (key: string, label: () => string) => {
    if (seen.has(key)) return
    const g = { key, label }
    seen.set(key, g)
    order.push(g)
  }
  for (const v of values) {
    for (const part of (v ?? '').split(',')) {
      const t = tidySpacing(part).replace(/^(and|&)\s+/i, '')
      if (!t) continue
      const g = t.match(GRADE_RE)
      if (g) {
        const a = Number(g[1])
        const b = g[2] ? Number(g[2]) : a
        for (let n = Math.min(a, b); n <= Math.max(a, b); n++) {
          const band = bandOf(n)
          if (band < 0) continue
          ;(bands.get(band) ?? bands.set(band, new Set()).get(band)!).add(n)
          add(`band:${band}`, () => {
            const ns = [...(bands.get(band) ?? [])].sort((x, y) => x - y)
            return ns.length > 1 ? `Grade ${ns[0]}–${ns[ns.length - 1]}` : `Grade ${ns[0]}`
          })
        }
        if (bandOf(a) < 0 && bandOf(b) < 0) add(t.toLowerCase(), () => t)
        continue
      }
      const f = t.match(FA_FSC_RE)
      if (f) {
        fa.names.add(/^fa$/i.test(f[1]) ? 'FA' : 'FSC')
        const rest = t.slice(f[0].length)
        if (/\bpart\s*(i\b|1\b)|\bi\s*&|\(\s*i\b/i.test(rest)) fa.p1 = true
        if (/\bii\b|\b2\b/i.test(rest)) fa.p2 = true
        add('fa-fsc', () => {
          const names = ['FA', 'FSC'].filter((n) => fa.names.has(n)).join(' / ')
          const parts = fa.p1 && fa.p2 ? ' (Part I & II)' : fa.p2 ? ' (Part II)' : fa.p1 ? ' (Part I)' : ''
          return names + parts
        })
        continue
      }
      if (O_LEVEL_RE.test(t)) { add('o-levels', () => 'O Levels'); continue }
      if (A_LEVEL_RE.test(t)) { add('a-levels', () => 'A Levels'); continue }
      add(t.toLowerCase().replace(/[\s.]+/g, ''), () => t)
    }
  }
  return order.slice(0, max).map((g) => g.label())
}

/** What the page lists, as a noun phrase: "teaching jobs in Bahria Town, Lahore". */
export function hubNoun(kind: HubKind, name: string): string {
  if (kind === 'school') return `teaching jobs at ${name}`
  if (kind === 'female') return `female teaching jobs in ${name}`
  if (kind === 'online') return `online tuition jobs in ${name}`
  if (kind === 'area') return `teaching jobs in ${name}`
  return `tuition and teaching jobs in ${name}`
}

export function hubHeading(kind: HubKind, name: string): string {
  if (kind === 'school') return `${name} teacher jobs`
  if (kind === 'female') return `Female teaching jobs in ${name}`
  if (kind === 'online') return `Online tuition jobs in ${name}`
  if (kind === 'area') return `Teaching jobs in ${name}`
  return `Tuition and teaching jobs in ${name}`
}

/** ≤ 60 characters: the full pattern first, shorter forms after it. */
export function hubTitle(kind: HubKind, name: string, count: number, shortName?: string): string {
  if (kind === 'school') {
    const s = shortName ?? name
    return fitTitle([
      `${s} Teacher Jobs – ${count} Open ${plural(count, 'Vacancy', 'Vacancies')} | ${BRAND}`,
      `${s} Teacher Jobs – ${count} Open | ${BRAND}`,
      `${s} Teacher Jobs – ${count} Open`,
      `${s} Teacher Jobs`,
    ])
  }
  const lead =
    kind === 'female'
      ? `Female Teacher Jobs in ${name}`
      : kind === 'online'
        ? `Online Tuition Jobs in ${name}`
        : kind === 'area'
          ? `Teaching Jobs in ${name}`
          : `Tuition & Teaching Jobs in ${name}`
  return fitTitle([`${lead} – ${count} Open | ${BRAND}`, `${lead} – ${count} Open`, `${lead} | ${BRAND}`, lead])
}

export function hubDescription(kind: HubKind, name: string, f: HubFacts): string {
  const levels = f.levels.length ? ` for ${words(f.levels)}` : ''
  return seoDescription(
    `${f.count} open ${hubNoun(kind, name)}${levels}, updated daily. ${FREE_PROFILE_APPLY_LINE}`,
  )
}

/**
 * PR-40 (owner, 28 Dec 2026): two short plain sentences from the page's own
 * numbers — the count, what the posts cover (at most 4 distinct items) and
 * where; then the typical monthly pay and that browsing is free. Nothing is
 * repeated (the levels arrive through distinctItems).
 */
export function hubIntro(kind: HubKind, name: string, f: HubFacts): string {
  if (f.count === 0) {
    return 'There are no open posts here right now. New ones are added most days, and the list below updates as they arrive.'
  }
  const noun = f.count === 1 ? hubNoun(kind, name).replace(/\bjobs\b/, 'job') : hubNoun(kind, name)
  // PR-41: grouped by level name ("Grade 9–10", "FA / FSC (Part I & II)").
  const levels = f.introLevels ?? introLevelGroups(f.levels, 4)
  const areas = kind !== 'area' ? distinctItems(f.areas, 3) : []
  const cover = levels.length ? `, covering ${words(levels, 4)}` : ''
  const where = areas.length ? ` in ${words(areas)}` : ''
  const first = `${f.count} open ${noun} ${f.count === 1 ? 'is' : 'are'} listed${cover}${where}.`
  const typical = f.budgetTypical ?? (f.budgetMin != null && f.budgetMin === f.budgetMax ? f.budgetMin : null)
  const second = typical != null && typical > 0
    ? `Typical monthly pay is around ${rs(typical)}, and browsing is free and needs no account.`
    : 'Browsing is free and needs no account.'
  return `${first} ${second}`
}

/** PR-40: the typical (median) monthly pay — each post's own figure (the
 *  middle of its range, or its floor when open-ended), rounded to Rs 500. */
export function typicalPay(jobs: { budget_pkr?: number | null; budget_min_pkr?: number | null; budget_max_pkr?: number | null }[]): number | null {
  const each = jobs
    .map((j) => {
      const lo = j.budget_min_pkr ?? null
      const hi = j.budget_max_pkr ?? null
      if (lo != null && hi != null) return (lo + hi + 1) / 2
      return lo ?? hi ?? j.budget_pkr ?? null
    })
    .filter((n): n is number => typeof n === 'number' && n > 0)
    .sort((x, y) => x - y)
  if (each.length === 0) return null
  const m = each.length % 2 ? each[(each.length - 1) / 2] : (each[each.length / 2 - 1] + each[each.length / 2]) / 2
  return Math.round(m / 500) * 500
}

/** The facts the intro, the description and the FAQ are built from. */
export function hubFactsFrom(
  count: number,
  jobs: { area?: string | null; class_level?: string | null; teaching_mode?: string | null; budget_pkr?: number | null; budget_min_pkr?: number | null; budget_max_pkr?: number | null }[],
  areas?: string[],
): HubFacts {
  const mins = jobs.map((j) => j.budget_min_pkr ?? j.budget_pkr).filter((n): n is number => typeof n === 'number' && n > 0)
  const maxs = jobs.map((j) => j.budget_max_pkr ?? j.budget_pkr).filter((n): n is number => typeof n === 'number' && n > 0)
  return {
    count,
    areas: areas ?? distinctWords(jobs.map((j) => j.area), 4),
    // PR-40: each post's level line split, tidied and de-duplicated.
    levels: distinctItems(jobs.map((j) => j.class_level), 4),
    introLevels: introLevelGroups(jobs.map((j) => j.class_level), 4),
    jobTypes: distinctWords(jobs.map((j) => j.teaching_mode), 4),
    budgetMin: mins.length ? Math.min(...mins) : null,
    budgetMax: maxs.length ? Math.max(...maxs) : null,
    budgetTypical: typicalPay(jobs),
  }
}

/** Three questions a job seeker asks of this page, answered from its data. */
/** `liveDays`: the Owner's pause setting (lib/tuitionPauseSetting, PR-31). */
export function hubFaq(kind: HubKind, name: string, f: HubFacts, liveDays: number): Faq[] {
  const noun = hubNoun(kind, name)
  const out: Faq[] = [
    {
      q: `How many ${noun} are open right now?`,
      a: `${f.count} ${plural(f.count, 'post is', 'posts are')} open today. The list is updated daily: new posts are added as they come in, and a post that is not renewed is paused after ${liveDaysLabel(liveDays)}.`,
    },
  ]
  if (f.levels.length || f.areas.length || f.jobTypes.length) {
    const bits = [
      f.jobTypes.length ? `The open roles are ${words(f.jobTypes, 4)}.` : '',
      f.levels.length ? `The classes are ${words(f.levels, 4)}.` : '',
      kind !== 'area' && f.areas.length ? `The areas include ${words(f.areas, 4)}.` : '',
    ].filter(Boolean)
    out.push({ q: `Which classes and roles are these jobs for?`, a: bits.join(' ') })
  } else {
    out.push({
      q: `What do these jobs pay?`,
      a:
        f.budgetMin != null && f.budgetMax != null
          ? `Each post shows its own monthly pay. On the posts open now it runs from ${rs(f.budgetMin)} to ${rs(f.budgetMax)} a month.`
          : `Each post shows its own monthly pay where the family or school gave one.`,
    })
  }
  out.push({
    q: `How do I apply for ${kind === 'school' ? `a job at ${name}` : `one of these jobs`}?`,
    a: `Open the post and press Apply. You need a TutorMint tutor account with a verified mobile number, and a verified profile to send an application. Joining is free.`,
  })
  return out
}

/** The three Q&As on a city × subject landing page. */
export function landingFaq(
  kind: 'tutors' | 'tuitions',
  subject: string,
  city: string,
  f: { count: number; feeMin: number | null; feeMax: number | null; areas: string[] },
  liveDays: number,
): Faq[] {
  if (kind === 'tutors') {
    return [
      {
        q: `How many ${subject} tutors are there in ${city}?`,
        a: `${f.count} ${subject} ${plural(f.count, 'tutor is', 'tutors are')} listed in ${city} today${f.areas.length ? `, in areas including ${words(f.areas)}` : ''}. The list changes as tutors join.`,
      },
      {
        q: `What does a ${subject} tutor in ${city} charge?`,
        a:
          f.feeMin != null && f.feeMax != null
            ? f.feeMin === f.feeMax
              ? `Each tutor sets their own monthly fee. The tutors listed here ask around ${rs(f.feeMin)} a month.`
              : `Each tutor sets their own monthly fee. The tutors listed here ask from ${rs(f.feeMin)} to ${rs(f.feeMax)} a month.`
            : `Each tutor sets their own monthly fee, shown on their profile where they have given one.`,
      },
      {
        q: `How do I contact a tutor?`,
        a: `Browsing is free and needs no account. To message a tutor or ask for a demo lesson, sign up as a parent and verify your mobile number.`,
      },
    ]
  }
  return [
    {
      q: `How many ${subject} tuitions are open in ${city}?`,
      a: `${f.count} ${subject} ${plural(f.count, 'tuition is', 'tuitions are')} open in ${city} today${f.areas.length ? `, in areas including ${words(f.areas)}` : ''}. A tuition that is not renewed is paused after ${liveDaysLabel(liveDays)}.`,
    },
    {
      q: `What do ${subject} tuitions in ${city} pay?`,
      a:
        f.feeMin != null && f.feeMax != null
          ? f.feeMin === f.feeMax
            ? `Each tuition shows the family's own monthly budget. The ones open now are around ${rs(f.feeMin)} a month.`
            : `Each tuition shows the family's own monthly budget. The ones open now run from ${rs(f.feeMin)} to ${rs(f.feeMax)} a month.`
          : `Each tuition shows the family's own monthly budget where they gave one.`,
    },
    {
      q: `How do I apply for a tuition?`,
      a: `Open the tuition and press Apply. You need a TutorMint tutor account with a verified mobile number, and a verified profile to send an application. Joining is free.`,
    },
  ]
}
