// PURE. PR-39 (owner, 28 Dec 2026): the compact Browse tuitions list (phone first).
//
//   - the 6 busiest cities as chips at the top (the full list moves to the end);
//   - the compact card's pieces: up to 3 subject chips then "+N", the
//     "Female tutor" / "Male tutor" tag, the one meta line;
//   - same-school postings grouped: open tuitions naming the same school or
//     institution in the same city, posted within 14 days of each other, become
//     one group (single postings are never grouped). PR-40: a group shows its
//     newest opening as a full compact card, then "+N more openings at
//     <School> ▾" opens the rest — a group never hides a real tuition;
//   - a signed-in tutor's order on a cached page: their own areas first, then
//     their city, then the rest (the PR85 feed's own order, applied in the
//     browser so the page stays one cached page for everyone).
// No imports: every rule here is tested in scripts/test-pr39.ts.

/** How many cities the top row shows before "More cities". */
export const TOP_CITY_CHIPS = 6

/** Same-school postings within this many days of each other are one group. */
export const SCHOOL_GROUP_DAYS = 14

/** Subject chips on a compact card before "+N". */
export const COMPACT_SUBJECT_CHIPS = 3

/** The busiest cities first (by open tuitions), ties by name; at most `n`. */
export function topCities<T extends { city: string; count: number }>(pages: readonly T[], n = TOP_CITY_CHIPS): T[] {
  return [...pages].sort((a, b) => b.count - a.count || a.city.localeCompare(b.city)).slice(0, n)
}

/** Up to `max` subject chips, then how many more there are (0 = no "+N"). */
export function subjectChips(subjects: readonly string[] | null | undefined, max = COMPACT_SUBJECT_CHIPS): { shown: string[]; more: number } {
  const all = [...new Set((subjects ?? []).map((s) => s.trim()).filter(Boolean))]
  return { shown: all.slice(0, max), more: Math.max(0, all.length - max) }
}

/** The small tag a compact card carries only when the parent asked for one. */
export function genderTag(pref: string | null | undefined): 'Female tutor' | 'Male tutor' | null {
  const g = (pref ?? '').trim().toLowerCase()
  return g === 'female' ? 'Female tutor' : g === 'male' ? 'Male tutor' : null
}

/** "Gulberg, Lahore" · "Home" · "Rs 15,000 / month" — the parts that exist, in order. */
export function compactMetaParts(p: { place: string | null; mode: string | null; fee: string | null }): string[] {
  return [p.place, p.mode, p.fee].map((s) => (s ?? '').trim()).filter(Boolean)
}

// ------------------------------------------------------------ school groups ---

export type GroupableJob = { id: string; created_at: string; city: string | null; school_name?: string | null }

export type ListItem<T> =
  | { kind: 'job'; job: T }
  | { kind: 'group'; key: string; school: string; city: string; jobs: T[] }

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
const DAY = 86_400_000

/**
 * The list with same-school postings folded into one group, kept in the list's
 * own order: a group sits where its first member was, its members in list
 * order. A group needs 2+ postings with the same school name and the same city,
 * every one within `days` of the group's first-posted member; a posting
 * outside that window starts (or joins) another group. Postings with no school
 * name are never grouped.
 */
export function groupSchoolPostings<T extends GroupableJob>(jobs: readonly T[], days = SCHOOL_GROUP_DAYS): ListItem<T>[] {
  // Candidate clusters per school + city, built oldest first so the window is
  // measured from the first-posted member.
  const byKey = new Map<string, T[]>()
  for (const j of jobs) {
    const school = norm(j.school_name)
    const city = norm(j.city)
    if (!school || !city) continue
    const k = `${school}|${city}`
    ;(byKey.get(k) ?? byKey.set(k, []).get(k)!).push(j)
  }
  const groupOf = new Map<string, { key: string; members: T[] }>()
  for (const [k, list] of byKey) {
    if (list.length < 2) continue
    const sorted = [...list].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    let cluster: T[] = []
    let start = 0
    let n = 0
    const flush = () => {
      if (cluster.length >= 2) {
        const g = { key: `${k}|${n++}`, members: cluster }
        for (const m of cluster) groupOf.set(m.id, g)
      }
    }
    for (const j of sorted) {
      const t = Date.parse(j.created_at)
      if (cluster.length === 0 || !(t - start <= days * DAY)) {
        flush()
        cluster = [j]
        start = t
      } else cluster.push(j)
    }
    flush()
  }

  // The list arrives in the board's own order (newest first), so a group sits
  // where its newest opening sits, and that opening leads it (PR-40: jobs[0]
  // is shown as a full card; the rest open under "+N more openings").
  const out: ListItem<T>[] = []
  const placed = new Set<string>()
  for (const j of jobs) {
    const g = groupOf.get(j.id)
    if (!g) {
      out.push({ kind: 'job', job: j })
      continue
    }
    if (placed.has(g.key)) continue
    placed.add(g.key)
    const ids = new Set(g.members.map((m) => m.id))
    const members = jobs.filter((x) => ids.has(x.id))
    // The name as the first member writes it; the city as stored.
    out.push({ kind: 'group', key: g.key, school: (members[0].school_name ?? '').trim(), city: (members[0].city ?? '').trim(), jobs: members })
  }
  return out
}

/** PR-40: the line under a group's lead card — "+2 more openings at Beaconhouse School". */
export function moreOpeningsLine(school: string, more: number): string {
  return `+${more} more opening${more === 1 ? '' : 's'} at ${schoolTitleCase(school)}`
}

// ------------------------------------------------------------- Title Case ---

/** Small words kept lowercase unless they come first (PR-40). */
const SMALL_WORDS = new Set(['of', 'and', 'the', 'for', 'in'])

const letters = (w: string) => w.replace(/[^\p{L}]/gu, '')
const isCaps = (w: string) => {
  const l = letters(w)
  return l.length > 0 && l === l.toUpperCase() && l !== l.toLowerCase()
}
const capWord = (w: string) => w.replace(/[\p{L}\p{N}]+/gu, (part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())

/**
 * PR-40 (owner, 28 Dec 2026): a school or group name in Title Case, for display
 * only (the stored post is never changed). "aspire group of college" →
 * "Aspire Group of College". Small words (of, and, the, for, in) stay lowercase
 * unless first. A word already all capitals (LGS, DHA, KIPS) stays as it is —
 * except when the WHOLE name is shouted ("ASPIRE GROUP OF COLLEGE"): then only
 * capital words of up to 4 letters are kept, as initials. A word typed with a
 * capital inside it ("McDonald") is kept as typed.
 */
export function schoolTitleCase(name: string): string {
  const words = name.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  const shouted = words.length > 1 && words.every((w) => isCaps(w) || letters(w).length === 0)
  return words
    .map((w, i) => {
      const bare = letters(w)
      if (!bare) return w
      const small = SMALL_WORDS.has(bare.toLowerCase()) && bare.length === w.length
      if (i > 0 && small) return w.toLowerCase()
      if (isCaps(w) && (!shouted || bare.length <= 4)) return w
      if (!isCaps(w) && /\p{Lu}/u.test(bare.slice(1))) return w
      return capWord(w)
    })
    .join(' ')
}

// -------------------------------------------------------- the tutor's order ---

/** 0 = one of the tutor's own areas in their city, 1 = their city, 2 = elsewhere.
 *  Area and city compared case-insensitively, as the PR85 feed does. */
export function viewerRank(
  job: { city: string | null; area: string | null },
  tutor: { cities: readonly string[]; areasByCity: Readonly<Record<string, readonly string[]>> },
): 0 | 1 | 2 {
  const city = norm(job.city)
  if (!city) return 2
  const own = tutor.cities.find((c) => norm(c) === city)
  if (!own) return 2
  const areaKey = Object.keys(tutor.areasByCity).find((c) => norm(c) === city)
  const areas = new Set((areaKey ? tutor.areasByCity[areaKey] : []).map(norm))
  const area = norm(job.area)
  return area && areas.has(area) ? 0 : 1
}

/** The list re-ordered by rank (stable: the list's own order inside each rank).
 *  A group takes its best member's rank, and (PR-40) that member becomes the
 *  group's shown card — the card on show always decides the place, and a
 *  tutor's own-area tuition is never the one folded away. Ids with no rank
 *  keep rank 2. */
export function orderByRank<T extends { id: string }>(items: readonly ListItem<T>[], rank: Readonly<Record<string, number>>): ListItem<T>[] {
  const rk = (id: string) => rank[id] ?? 2
  const led = items.map((it): ListItem<T> =>
    it.kind === 'job' ? it : { ...it, jobs: it.jobs.map((j, i) => ({ j, i })).sort((a, b) => rk(a.j.id) - rk(b.j.id) || a.i - b.i).map((x) => x.j) },
  )
  const r = (it: ListItem<T>) => rk(it.kind === 'job' ? it.job.id : it.jobs[0].id)
  return led
    .map((it, i) => ({ it, i, r: r(it) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.it)
}
