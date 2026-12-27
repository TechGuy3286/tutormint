// lib/matchingTutorsCore.ts — PURE, client-safe (PR-37, PR-38; owner 27 Dec 2026).
//
// The "Matching tutors" box on an open tuition's admin page: who is listed, in
// which section and order, and the ready WhatsApp message. lib/matchingTutors.ts
// does the I/O; scripts/test-pr37.ts and scripts/test-pr38.ts test these rules.
//
// PAID TUTORS ONLY (PR-38). Every row is a tutor who paid the Verification Fee.
// "Sent ✓" rows of unpaid tutors stay stored (and on their timelines); they are
// simply never listed here.
//
// SECTION 1 — "Matching tutors" (exact): the existing rule, not a second copy —
// lib/tutorTeasersCore jobMatches (subjects/levels overlap as taxonomy ids, the
// city / Job Type rule of lib/matchChip matchVisibilityCities, gender) with the
// eligibility of every WhatsApp update (lib/tutorTeasersCore teaserBlock —
// staff, test, seed, team, hidden, merged, erased or erase-requested,
// suspended, banned, self-paused, Not interested, unclaimed imports out).
//
// SECTION 2 — "Close matches", only when section 1 has fewer than
// CLOSE_MATCH_WHEN_FEWER rows; filled in this order up to CLOSE_MATCH_MAX:
//   1. same city (home) / any city (online), a subject in the tuition's subject
//      GROUP — its taxonomy category, legacy twins included ("Holy Quran" and
//      "Teaching of Holy Quran" are one group, `categoryFamily`) — any level:
//      "Related subject: <subject>";
//   2. same city, any subject at the tuition's level: "Same level, other
//      subject" (the taxonomy files every level under one category, so this
//      step only lists what step 1 did not);
//   3. home tuition only: the tuition's own subjects in a NEARBY city — the
//      shared rule lib/cityDistance nearbyCities (the tutor tuition feed's):
//      "Nearby city: <city>".
//
// GENDER (PR-38): a Female / Male tuition never lists a tutor of the other
// gender; a tutor with no gender on file is listed at the END of their section,
// marked "Gender not set". No preference: everyone is listed normally.
//
// WHATSAPP OPT-OUT (PR-38): a tutor who turned WhatsApp updates off is listed,
// greyed, "Opted out of WhatsApp", with no button (the send route refuses).
//
// NUMBER (PR-38): the separate WhatsApp number, else the OTP-verified mobile
// ("Using mobile number"), else "No number on file". Masked on screen.
//
// ORDER inside a section: gender set before "Gender not set"; then (close
// matches) the step; then the PR-37 order — not sent before sent, same area,
// more matching subjects, plan (Featured, Premium, Verified), most recently
// active, name.
//
// MESSAGE: plain English, no number, no budget or rupees, no staff name —
// "Assalam o Alaikum Sara, a parent in Gulberg, Lahore needs a female home
// tutor for Mathematics, Physics and Chemistry. See details and apply here:
// <link>" — the same for exact and close matches (the tutor decides). The link
// carries utm_source=whatsapp&utm_medium=staff_match&utm_campaign=TM-….

import { genderApplyBlocked, normaliseGenderPref } from '@/lib/genderPref'
import { normalisePkMobile } from '@/lib/phone'

export const MATCH_PAGE_SIZE = 20
export const MATCH_SUBJECTS_IN_MESSAGE = 4
export const MATCH_UTM = { utm_source: 'whatsapp', utm_medium: 'staff_match' } as const
export const NOT_OPEN_LINE = 'This tuition is not open'

export const CLOSE_MATCH_WHEN_FEWER = 5
export const CLOSE_MATCH_MAX = 20
export const EXACT_SECTION = 'Matching tutors'
export const CLOSE_SECTION = 'Close matches'
export const NO_MATCH_LINE = 'No paid tutor matches yet. The tuition stays open for applications.'
export const OPTED_OUT_LINE = 'Opted out of WhatsApp'
export const GENDER_NOT_SET_LINE = 'Gender not set'
export const USING_MOBILE_LINE = 'Using mobile number'
export const NO_NUMBER_LINE = 'No number on file'
export const SAME_LEVEL_REASON = 'Same level, other subject'
export const relatedReason = (subject: string) => `Related subject: ${subject}`
export const nearbyReason = (city: string) => `Nearby city: ${city}`

export type MatchPlan = 'featured' | 'premium' | 'verified' | null

/** 0 = exact match; close matches 1 related subject, 2 same level, 3 nearby city. */
export type MatchTier = 0 | 1 | 2 | 3

// ------------------------------------------------------------- gender ---

export type GenderFit = 'ok' | 'blocked' | 'not_set'

/** A Female / Male tuition: the other gender is blocked, no gender on file is
 *  "not_set" (listed last). No preference: everyone is "ok". */
export function genderFit(pref: string | null | undefined, tutorGender: string | null | undefined): GenderFit {
  if (!normaliseGenderPref(pref)) return 'ok'
  if (!(tutorGender ?? '').trim()) return 'not_set'
  return genderApplyBlocked(pref, tutorGender) ? 'blocked' : 'ok'
}

// ------------------------------------------------------------- number ---

export type NumberSource = 'whatsapp' | 'mobile' | null

/** The number "WhatsApp tutor" uses: the separate WhatsApp number, else the
 *  OTP-verified mobile, else none. Returns the 92XXXXXXXXXX form. */
export function pickTutorNumber(n: { whatsapp: string | null; mobile: string | null; mobileVerified: boolean }): { source: NumberSource; msisdn: string | null } {
  const wa = normalisePkMobile(n.whatsapp)
  if (wa) return { source: 'whatsapp', msisdn: wa }
  const mobile = n.mobileVerified ? normalisePkMobile(n.mobile) : null
  if (mobile) return { source: 'mobile', msisdn: mobile }
  return { source: null, msisdn: null }
}

// -------------------------------------------------------------- areas ---

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ')

/** Is one of the tutor's chosen areas in this tuition's city the tuition's
 *  area? A posted area like "Gattwala Park, Paradise Valley phase 2" matches a
 *  chosen "Gattwala Park" (each comma part is compared). */
export function sameAreaMatch(jobArea: string | null | undefined, tutorAreasInCity: readonly string[]): boolean {
  const whole = norm(jobArea)
  if (!whole) return false
  const parts = new Set([whole, ...whole.split(',').map((p) => p.trim()).filter(Boolean)])
  return tutorAreasInCity.some((a) => parts.has(norm(a)))
}

/** The tutor's chosen area to show: the one that matched, else the first in
 *  the tuition's city, else their first area anywhere. */
export function shownArea(jobArea: string | null | undefined, areasInCity: readonly string[], allAreas: readonly string[]): string | null {
  const hit = areasInCity.find((a) => sameAreaMatch(jobArea, [a]))
  return hit ?? areasInCity[0] ?? allAreas[0] ?? null
}

// ------------------------------------------------------ close matches ---

/** The subject group of a taxonomy category, legacy twins together: "Teaching
 *  of Holy Quran" = "Holy Quran", "Pre - Primary / Pre - School" =
 *  "Pre-Primary / Pre-School", "Matriculation / Secondary" = "Matriculation". */
export function categoryFamily(name: string | null | undefined): string {
  const lower = (name ?? '').trim().toLowerCase().replace(/^teaching of\s+/, '')
  return lower.split('/')[0].replace(/[^a-z0-9]+/g, '')
}

export type CloseJob = {
  online: boolean
  city: string | null
  jobType: string | null
  /** The tuition's own taxonomy ids (nearby city). */
  jobIds: ReadonlySet<number>
  /** Every taxonomy id in the tuition's subject group → its subject label. */
  familyIds: ReadonlyMap<number, string>
  /** Every taxonomy id at the tuition's level(s). */
  levelIds: ReadonlySet<number>
  /** The tuition's subject names (a related label naming one wins). */
  subjectNames: readonly string[]
}

export type CloseTutor = { masterIds: readonly number[]; cities: readonly string[]; jobTypes: readonly string[] }

type Visibility = (jobType: string | null, jobCity: string | null, tutorTypes: readonly string[], tutorCities: readonly string[]) => 'same_city' | 'online' | 'exclude'

/** Which close-match step (if any) lists this tutor, with its grey reason.
 *  The caller has already ruled out exact matches, gender and eligibility. */
export function closeMatch(
  job: CloseJob,
  t: CloseTutor,
  nearby: readonly string[],
  visibility: Visibility,
): { tier: 1 | 2 | 3; reason: string; matchCount: number } | null {
  const inJobCity = !job.city || t.cities.some((c) => norm(c) === norm(job.city))
  const visible = visibility(job.jobType, job.city, t.jobTypes, t.cities) !== 'exclude'

  // 1. Related subject: same city (home) / any city (online), any level.
  const related = t.masterIds.filter((m) => job.familyIds.has(m))
  if (related.length > 0 && visible) {
    const labels = [...new Set(related.map((m) => job.familyIds.get(m) as string).filter(Boolean))]
    const wanted = new Set(job.subjectNames.map(norm))
    const label = labels.find((l) => wanted.has(norm(l))) ?? [...labels].sort((a, b) => a.localeCompare(b))[0]
    if (label) return { tier: 1, reason: relatedReason(label), matchCount: related.length }
  }

  // 2. Same level, other subject: same city only.
  const level = t.masterIds.filter((m) => job.levelIds.has(m))
  if (level.length > 0 && visible && inJobCity) return { tier: 2, reason: SAME_LEVEL_REASON, matchCount: level.length }

  // 3. Nearby city: home tuition only, the tuition's own subjects.
  if (!job.online && nearby.length > 0) {
    const own = t.masterIds.filter((m) => job.jobIds.has(m))
    if (own.length > 0) {
      for (const city of nearby) {
        const mine = t.cities.find((c) => norm(c) === norm(city))
        if (mine && visibility(job.jobType, city, t.jobTypes, t.cities) !== 'exclude') return { tier: 3, reason: nearbyReason(city), matchCount: own.length }
      }
    }
  }
  return null
}

// ---------------------------------------------------------------- rows ---

export type MatchSent = { at: string; by: string | null }

export type MatchRow = {
  tutorId: string
  name: string
  badges: ('Verified' | 'Premium' | 'Featured')[]
  plan: MatchPlan
  area: string | null
  city: string | null
  sameArea: boolean
  /** Exact: the tuition's subjects this tutor teaches. Close: their related ones. */
  subjects: string[]
  matchCount: number
  lastActiveAt: string | null
  /** "0348 •••• 733" — the admin mask of the number used; never the number. */
  maskedPhone: string | null
  hasNumber: boolean
  /** The number is the verified mobile (no separate WhatsApp number). */
  usingMobile: boolean
  /** Turned WhatsApp updates off: listed greyed, no button. */
  optedOut: boolean
  /** A gendered tuition and no gender on file: listed last. */
  genderNotSet: boolean
  tier: MatchTier
  /** Close matches: "Related subject: …" / "Same level, other subject" / "Nearby city: …". */
  reason: string | null
  sent: MatchSent | null
}

const PLAN_RANK: Record<string, number> = { featured: 0, premium: 1, verified: 2 }
const planRank = (p: MatchPlan) => (p ? (PLAN_RANK[p] ?? 3) : 3)
const ms = (iso: string | null | undefined) => {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isFinite(t) ? t : -Infinity
}

/** The order inside one section (see the header). */
export function compareMatchRows(a: MatchRow, b: MatchRow): number {
  if (a.genderNotSet !== b.genderNotSet) return a.genderNotSet ? 1 : -1
  if (a.tier !== b.tier) return a.tier - b.tier
  if (!!a.sent !== !!b.sent) return a.sent ? 1 : -1
  if (a.sameArea !== b.sameArea) return a.sameArea ? -1 : 1
  if (a.matchCount !== b.matchCount) return b.matchCount - a.matchCount
  const pr = planRank(a.plan) - planRank(b.plan)
  if (pr) return pr
  const la = ms(a.lastActiveAt)
  const lb = ms(b.lastActiveAt)
  if (la !== lb) return lb > la ? 1 : -1
  return a.name.localeCompare(b.name) || a.tutorId.localeCompare(b.tutorId)
}

export type MatchSections = { exact: MatchRow[]; close: MatchRow[] }

/** Are close matches wanted at all? Fewer than 5 exact matches. */
export const wantsCloseMatches = (exactCount: number) => exactCount < CLOSE_MATCH_WHEN_FEWER

/** The two sections: exact in order; close matches (only when fewer than 5
 *  exact) in order, at most CLOSE_MATCH_MAX. */
export function buildSections(exact: readonly MatchRow[], closePool: readonly MatchRow[]): MatchSections {
  const e = [...exact].sort(compareMatchRows)
  const close = wantsCloseMatches(e.length) ? [...closePool].sort(compareMatchRows).slice(0, CLOSE_MATCH_MAX) : []
  return { exact: e, close }
}

/** "X matching · Y close matches · Z already sent". */
export function countsLine(s: MatchSections): string {
  const sent = [...s.exact, ...s.close].filter((r) => !!r.sent).length
  return `${s.exact.length} matching · ${s.close.length} close matches · ${sent} already sent`
}

/** One page of a section: `offset` rows already shown, MATCH_PAGE_SIZE more. */
export function pageOf<T>(rows: readonly T[], offset: number, size = MATCH_PAGE_SIZE): { rows: T[]; more: boolean } {
  const from = Math.max(0, Math.floor(offset) || 0)
  return { rows: rows.slice(from, from + size), more: rows.length > from + size }
}

// ------------------------------------------------------------ message ---

/** "Mathematics, Physics and Chemistry"; over 4 → "A, B, C, D and more". */
export function subjectsPhrase(subjects: readonly string[]): string {
  const list = [...new Set(subjects.map((s) => s.trim()).filter(Boolean))]
  if (list.length === 0) return 'a few subjects'
  if (list.length > MATCH_SUBJECTS_IN_MESSAGE) return `${list.slice(0, MATCH_SUBJECTS_IN_MESSAGE).join(', ')} and more`
  if (list.length === 1) return list[0]
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`
}

/** Never a number in the message: a place with a long digit run is dropped. */
function safePlacePart(v: string | null | undefined): string | null {
  const t = (v ?? '').replace(/\s+/g, ' ').trim()
  if (!t) return null
  if (/\d[\d\s\-().]{5,}\d/.test(t)) return null
  return t.slice(0, 80)
}

/** "home" / "online" / null — the Job Type in the sentence. */
export function modeWord(jobType: string | null | undefined, isOnline: boolean): 'home' | 'online' | null {
  if (isOnline) return 'online'
  return norm(jobType) === 'home tutor' || !norm(jobType) ? 'home' : null
}

/** The ready WhatsApp message (plain English; see the header). */
export function matchMessage(p: {
  firstName: string
  area: string | null
  city: string | null
  genderPref: string | null
  mode: 'home' | 'online' | null
  subjects: readonly string[]
  link: string
}): string {
  const name = p.firstName.trim()
  const place = [safePlacePart(p.area), safePlacePart(p.city)].filter(Boolean).join(', ')
  const words = [normaliseGenderPref(p.genderPref), p.mode, 'tutor'].filter(Boolean).join(' ')
  const article = /^[aeiou]/i.test(words) ? 'an' : 'a'
  const first = `Assalam o Alaikum${name ? ` ${name}` : ''}, a parent${place ? ` in ${place}` : ''} needs ${article} ${words} for ${subjectsPhrase(p.subjects)}.`
  return `${first} See details and apply here: ${p.link}`
}

/** The public tuition link with the box's source tracking. */
export function trackedLink(publicUrl: string, ref: string | null): string {
  const u = new URL(publicUrl)
  u.searchParams.set('utm_source', MATCH_UTM.utm_source)
  u.searchParams.set('utm_medium', MATCH_UTM.utm_medium)
  if (ref && /^TM-\d+$/.test(ref)) u.searchParams.set('utm_campaign', ref)
  return u.toString()
}

/** "Already sent by Sana at 27 Dec, 3:40 pm. Send again?" */
export function sendAgainQuestion(sent: MatchSent, when: string): string {
  return `Already sent by ${sent.by ?? 'a staff member'} at ${when}. Send again?`
}
