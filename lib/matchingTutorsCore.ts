// lib/matchingTutorsCore.ts — PURE, client-safe (PR-37, owner 27 Dec 2026).
//
// The "Matching tutors" box on an open tuition's admin page: who matches, in
// what order, and the ready WhatsApp message. lib/matchingTutors.ts does the
// I/O; scripts/test-pr37.ts tests these rules.
//
// WHO MATCHES is the existing rule, not a second copy: lib/tutorTeasersCore
// jobMatches (subjects/levels overlap as taxonomy ids, the city / Job Type rule
// of lib/matchChip matchVisibilityCities, the gender preference) with the
// eligibility of every WhatsApp update (lib/tutorTeasersCore teaserBlock —
// staff, test, seed, team, hidden, merged, erased or erase-requested,
// suspended, banned, self-paused, Not interested, unclaimed imports out). Two
// owner refinements for this box only:
//   - Gender is STRICT: a "Female" tuition lists female tutors only, "Male"
//     male only (a tutor with no gender on file is left out; the Apply rule
//     itself, lib/genderPref, still lets them apply).
//   - Area only ORDERS the list: same area first, then same city only.
// Tutors who already applied are left out (the pre-filter reads applications).
//
// ORDER: Paid first, then "Not paid yet" (two sections). In each: not sent
// before sent ("moves to the bottom"), same area before same city only, more
// matching subjects, plan (Featured, Premium, Verified/Basic), most recently
// active, then name.
//
// MESSAGE: plain English, no number, no budget or rupees, no staff name —
// "Assalam o Alaikum Sara, a parent in Gulberg, Lahore needs a female home
// tutor for Mathematics, Physics and Chemistry. See details and apply here:
// <link>"; an unpaid tutor gets "Complete your TutorMint verification to
// apply: <link>" as the second sentence. The link carries
// utm_source=whatsapp&utm_medium=staff_match (lib/utm first touch → "Where
// sign-ups came from", and payments).

import { genderApplyBlocked, normaliseGenderPref } from '@/lib/genderPref'

export const MATCH_PAGE_SIZE = 20
export const MATCH_SUBJECTS_IN_MESSAGE = 4
export const MATCH_UTM = { utm_source: 'whatsapp', utm_medium: 'staff_match' } as const
export const NOT_PAID_SECTION = 'Not paid yet'
export const NOT_OPEN_LINE = 'This tuition is not open'

export type MatchPlan = 'featured' | 'premium' | 'verified' | null

/** Strict gender for the box: a preference lists only tutors of that gender. */
export function strictGenderBlocked(pref: string | null | undefined, tutorGender: string | null | undefined): boolean {
  if (genderApplyBlocked(pref, tutorGender)) return true
  return !!normaliseGenderPref(pref) && !(tutorGender ?? '').trim()
}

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

export type MatchSent = { at: string; by: string | null }

export type MatchRow = {
  tutorId: string
  name: string
  paid: boolean
  badges: ('Verified' | 'Premium' | 'Featured')[]
  plan: MatchPlan
  area: string | null
  city: string | null
  sameArea: boolean
  /** The tuition's subjects this tutor teaches (names). */
  subjects: string[]
  matchCount: number
  lastActiveAt: string | null
  /** "0348 •••• 733" — the admin mask; never the number. */
  maskedPhone: string | null
  hasNumber: boolean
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

export type MatchSections = { paid: MatchRow[]; unpaid: MatchRow[] }

/** Paid first, then "Not paid yet", each in the box's order. */
export function splitAndOrder(rows: readonly MatchRow[]): MatchSections {
  return {
    paid: rows.filter((r) => r.paid).sort(compareMatchRows),
    unpaid: rows.filter((r) => !r.paid).sort(compareMatchRows),
  }
}

/** "X paid · Y not paid yet · Z already sent". */
export function countsLine(s: MatchSections): string {
  const sent = [...s.paid, ...s.unpaid].filter((r) => !!r.sent).length
  return `${s.paid.length} paid · ${s.unpaid.length} not paid yet · ${sent} already sent`
}

/** One page of a section: `offset` rows already shown, MATCH_PAGE_SIZE more. */
export function pageOf<T>(rows: readonly T[], offset: number, size = MATCH_PAGE_SIZE): { rows: T[]; more: boolean } {
  const from = Math.max(0, Math.floor(offset) || 0)
  return { rows: rows.slice(from, from + size), more: rows.length > from + size }
}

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
  paid: boolean
}): string {
  const name = p.firstName.trim()
  const place = [safePlacePart(p.area), safePlacePart(p.city)].filter(Boolean).join(', ')
  const words = [normaliseGenderPref(p.genderPref), p.mode, 'tutor'].filter(Boolean).join(' ')
  const article = /^[aeiou]/i.test(words) ? 'an' : 'a'
  const first = `Assalam o Alaikum${name ? ` ${name}` : ''}, a parent${place ? ` in ${place}` : ''} needs ${article} ${words} for ${subjectsPhrase(p.subjects)}.`
  const second = p.paid ? `See details and apply here: ${p.link}` : `Complete your TutorMint verification to apply: ${p.link}`
  return `${first} ${second}`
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
