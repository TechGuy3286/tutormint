// scripts/test-pr38.ts — npm run test:pr38
//
// PR-38 (owner, 27 Dec 2026) — the admin "Matching tutors" box:
//   A. paid tutors only (no "Not paid yet" section, no unpaid message);
//   B. "Close matches" when fewer than 5 exact: related subject (the subject
//      group, legacy twins together), same level, nearby city (the shared rule);
//   C. the number: separate WhatsApp, else the OTP-verified mobile, else none;
//   D. WhatsApp opt-out: listed, greyed, no button, the send refuses;
//   E. gender not set: last in its section on a gendered tuition.
// Pure logic + source scans with invented data; nothing touches a database.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import {
  buildSections,
  categoryFamily,
  CLOSE_MATCH_MAX,
  CLOSE_MATCH_WHEN_FEWER,
  CLOSE_SECTION,
  closeMatch,
  compareMatchRows,
  countsLine,
  EXACT_SECTION,
  genderFit,
  GENDER_NOT_SET_LINE,
  matchMessage,
  NO_MATCH_LINE,
  NO_NUMBER_LINE,
  OPTED_OUT_LINE,
  pickTutorNumber,
  SAME_LEVEL_REASON,
  USING_MOBILE_LINE,
  type CloseJob,
  type MatchRow,
} from '../lib/matchingTutorsCore'
import { matchVisibilityCities } from '../lib/matchChip'
import { nearbyCities, NEARBY_CITY_COUNT, orderCitiesByDistance } from '../lib/cityDistance'

const read = (p: string) => readFileSync(p, 'utf8')
const T0 = Date.parse('2026-12-27T08:00:00Z')
const iso = (ms: number) => new Date(ms).toISOString()

const row = (o: Partial<MatchRow> & { tutorId: string }): MatchRow => ({
  name: o.tutorId,
  badges: [],
  plan: 'verified',
  area: null,
  city: 'Faisalabad',
  sameArea: false,
  subjects: [],
  matchCount: 1,
  lastActiveAt: null,
  maskedPhone: '0300 •••• 123',
  hasNumber: true,
  usingMobile: false,
  optedOut: false,
  genderNotSet: false,
  tier: 0,
  reason: null,
  sent: null,
  ...o,
})

// --------------------------------------------------------- A. paid only ---

test('A paid tutors only: no "Not paid yet" section, no unpaid message, the new counts line', () => {
  const core = read('lib/matchingTutorsCore.ts')
  const box = read('components/admin/MatchingTutorsBox.tsx')
  const lib = read('lib/matchingTutors.ts')
  for (const src of [core, box, lib]) {
    assert.ok(!/Not paid yet/.test(src), 'no "Not paid yet" section')
    assert.ok(!/Complete your TutorMint verification/.test(src), 'no unpaid message')
  }
  // The loader keeps paid tutors only, and the pre-filter is paid-only.
  assert.match(lib, /\.filter\(\(t\) => !!t\.facts\.feePaidAt/)
  const sql = read('supabase/migrations/260_pr38_matching_paid_candidates.sql')
  assert.match(sql, /verified_fee_paid_at is not null/)
  assert.match(sql, /revoke all on function public\.admin_matching_paid_candidates\(uuid, integer\[\], text\) from public, anon, authenticated/)
  assert.ok(!/\bbegin;|\bcommit;/i.test(sql))
  assert.ok(!/\b(delete|update|insert)\b/i.test(sql.replace(/--.*$/gm, '')), 'no row is changed')
  // Stored sends are never deleted.
  assert.ok(!/from\('tuition_match_sends'\)\s*\.delete/.test(lib))

  const s = buildSections([row({ tutorId: 'a' }), row({ tutorId: 'b', sent: { at: iso(T0), by: 'Sana' } })], [row({ tutorId: 'c', tier: 1, reason: 'Related subject: Nazra Quran' })])
  assert.equal(countsLine(s), '2 matching · 1 close matches · 1 already sent')
  assert.equal(EXACT_SECTION, 'Matching tutors')
  assert.equal(CLOSE_SECTION, 'Close matches')
  assert.equal(NO_MATCH_LINE, 'No paid tutor matches yet. The tuition stays open for applications.')
  assert.match(box, /NO_MATCH_LINE/)
})

// ----------------------------------------------------- B. close matches ---

test('B.2 close matches only when fewer than 5 exact; at most 20', () => {
  assert.equal(CLOSE_MATCH_WHEN_FEWER, 5)
  assert.equal(CLOSE_MATCH_MAX, 20)
  const pool = Array.from({ length: 30 }, (_, i) => row({ tutorId: `c${String(i).padStart(2, '0')}`, tier: 1, reason: 'Related subject: X' }))
  const four = Array.from({ length: 4 }, (_, i) => row({ tutorId: `e${i}` }))
  const five = Array.from({ length: 5 }, (_, i) => row({ tutorId: `e${i}` }))
  assert.equal(buildSections(four, pool).close.length, 20)
  assert.equal(buildSections(five, pool).close.length, 0)
  assert.equal(buildSections([], []).close.length, 0)
})

test('B.1 the subject group is the taxonomy category, legacy twins together', () => {
  assert.equal(categoryFamily('Teaching of Holy Quran'), categoryFamily('Holy Quran'))
  assert.equal(categoryFamily('Pre - Primary / Pre - School'), categoryFamily('Pre-Primary / Pre-School'))
  assert.equal(categoryFamily('Matriculation / Secondary'), categoryFamily('Matriculation'))
  assert.equal(categoryFamily('Sports & Games'), 'sportsgames')
  assert.notEqual(categoryFamily('Primary'), categoryFamily('Pre-Primary / Pre-School'))
  assert.notEqual(categoryFamily('Sports & Games'), categoryFamily('Holy Quran'))
})

// Invented taxonomy: 1, 2 = the tuition's rows (Quran, current level);
// 3 = a legacy Quran level-leaf; 4 = another current Quran subject at the
// tuition's level; 9 = Mathematics (another group).
const quranJob = (o: Partial<CloseJob> = {}): CloseJob => ({
  online: false,
  city: 'Faisalabad',
  jobType: 'Home Tutor',
  jobIds: new Set([1, 2]),
  familyIds: new Map([
    [1, 'Nazra Quran'],
    [2, 'Hifz ul Quran'],
    [3, 'Nazra Quran'],
    [4, 'Tajweed'],
  ]),
  levelIds: new Set([1, 2, 4]),
  subjectNames: ['Nazra Quran', 'Hifz ul Quran'],
  ...o,
})
const tutor = (masterIds: number[], cities: string[], jobTypes: string[] = []) => ({ masterIds, cities, jobTypes })

test('B.2a related subject: same city (home), any level — legacy Quran rows count, the tuition\'s own subject named first', () => {
  const m = closeMatch(quranJob(), tutor([3], ['Faisalabad']), [], matchVisibilityCities)
  assert.deepEqual(m, { tier: 1, reason: 'Related subject: Nazra Quran', matchCount: 1 })
  const t = closeMatch(quranJob(), tutor([4, 9], ['Faisalabad']), [], matchVisibilityCities)
  assert.equal(t?.reason, 'Related subject: Tajweed')
  // Another city: not a related-subject match for a home tuition.
  assert.equal(closeMatch(quranJob(), tutor([3], ['Lahore']), [], matchVisibilityCities), null)
  // Online: any city.
  const online = quranJob({ online: true, jobType: 'Online Tutor' })
  assert.equal(closeMatch(online, tutor([3], ['Lahore'], ['Online Tutor']), [], matchVisibilityCities)?.tier, 1)
  // A tutor who teaches nothing in the group is not listed.
  assert.equal(closeMatch(quranJob(), tutor([9], ['Faisalabad']), [], matchVisibilityCities), null)
  // A home-only Job Type rule still applies (a tutor who only teaches online).
  assert.equal(closeMatch(quranJob(), tutor([3], ['Faisalabad'], ['Online Tutor']), [], matchVisibilityCities), null)
})

test('B.2b same level, other subject: same city only', () => {
  // A level outside the group map (an invented case — the real taxonomy files
  // every level under one category, so step 1 normally lists these first).
  const job = quranJob({ familyIds: new Map([[1, 'Nazra Quran']]), levelIds: new Set([1, 7]) })
  assert.deepEqual(closeMatch(job, tutor([7], ['Faisalabad']), [], matchVisibilityCities), { tier: 2, reason: SAME_LEVEL_REASON, matchCount: 1 })
  assert.equal(closeMatch(job, tutor([7], ['Lahore']), [], matchVisibilityCities), null)
  const online = { ...job, online: true, jobType: 'Online Tutor' }
  assert.equal(closeMatch(online, tutor([7], ['Lahore'], ['Online Tutor']), [], matchVisibilityCities), null, 'same city even online')
})

test('B.2c nearby city: home tuition only, its own subjects, the shared nearby rule', () => {
  const near = nearbyCities(['Faisalabad'], ['Karachi', 'Jhang', 'Lahore', 'Chiniot', 'Sargodha'])
  assert.equal(near.length, NEARBY_CITY_COUNT)
  assert.deepEqual(near, orderCitiesByDistance(['Faisalabad'], ['Karachi', 'Jhang', 'Lahore', 'Chiniot', 'Sargodha']).slice(0, 3))
  assert.ok(!near.includes('Karachi'))
  const m = closeMatch(quranJob(), tutor([1], [near[0]]), near, matchVisibilityCities)
  assert.deepEqual(m, { tier: 3, reason: `Nearby city: ${near[0]}`, matchCount: 1 })
  assert.equal(closeMatch(quranJob(), tutor([1], ['Karachi']), near, matchVisibilityCities), null, 'not a nearby city')
  assert.equal(closeMatch(quranJob(), tutor([9], [near[0]]), near, matchVisibilityCities), null, 'not its subjects')
  assert.equal(closeMatch(quranJob({ online: true, jobType: 'Online Tutor' }), tutor([9], [near[0]]), near, matchVisibilityCities), null, 'never for online')
  // The feed uses the same rule.
  const feed = read('lib/jobFeed.ts')
  assert.match(feed, /return nearbyCities\(r\.cities, cities\)/)
  assert.match(read('lib/matchingTutors.ts'), /nearbyCities\(\[job\.city\]/)
})

test('B.2 order: related, then same level, then nearby; PR-37 order inside each step', () => {
  const s = buildSections([], [
    row({ tutorId: 'near', tier: 3, reason: 'Nearby city: Jhang', sameArea: true }),
    row({ tutorId: 'level', tier: 2, reason: SAME_LEVEL_REASON }),
    row({ tutorId: 'rel-old', tier: 1, lastActiveAt: iso(T0 - 9e8) }),
    row({ tutorId: 'rel-new', tier: 1, lastActiveAt: iso(T0) }),
    row({ tutorId: 'rel-sent', tier: 1, plan: 'featured', sent: { at: iso(T0), by: null } }),
  ])
  assert.deepEqual(s.close.map((r) => r.tutorId), ['rel-new', 'rel-old', 'rel-sent', 'level', 'near'])
})

test('B.4 the message is the same for exact and close matches', () => {
  const lib = read('lib/matchingTutors.ts')
  assert.equal((lib.match(/matchMessage\(/g) ?? []).length, 1, 'one message for every row')
  const text = matchMessage({ firstName: 'Sara', area: null, city: 'Faisalabad', genderPref: 'female', mode: 'home', subjects: ['Nazra Quran'], link: 'https://www.tutormint.org/x' })
  assert.equal(text, 'Assalam o Alaikum Sara, a parent in Faisalabad needs a female home tutor for Nazra Quran. See details and apply here: https://www.tutormint.org/x')
})

// ------------------------------------------------------------ C. number ---

test('C the number: WhatsApp, else the verified mobile ("Using mobile number"), else none', () => {
  assert.deepEqual(pickTutorNumber({ whatsapp: '0300 1234567', mobile: '03111234567', mobileVerified: true }), { source: 'whatsapp', msisdn: '923001234567' })
  assert.deepEqual(pickTutorNumber({ whatsapp: null, mobile: '03111234567', mobileVerified: true }), { source: 'mobile', msisdn: '923111234567' })
  assert.deepEqual(pickTutorNumber({ whatsapp: '', mobile: '03111234567', mobileVerified: false }), { source: null, msisdn: null }, 'an unverified mobile is not used')
  assert.deepEqual(pickTutorNumber({ whatsapp: 'n/a', mobile: null, mobileVerified: true }), { source: null, msisdn: null })
  assert.equal(USING_MOBILE_LINE, 'Using mobile number')
  assert.equal(NO_NUMBER_LINE, 'No number on file')
  const box = read('components/admin/MatchingTutorsBox.tsx')
  assert.match(box, /row\.usingMobile && <span className="text-\[10px\] text-gray-500">\{USING_MOBILE_LINE\}/)
  assert.match(box, /\{NO_NUMBER_LINE\}/)
  // Only the mask reaches the page; the number is dropped before sending.
  const lib = read('lib/matchingTutors.ts')
  assert.match(lib, /maskPhoneDisplay\(usedRaw\)/)
  assert.match(lib, /delete out\.msisdn/)
  assert.match(read('lib/tutorTeasers.ts'), /phone_verified_at/)
})

// ----------------------------------------------------------- D. opt-out ---

test('D opted out: listed, greyed, no button; the send refuses', () => {
  assert.equal(OPTED_OUT_LINE, 'Opted out of WhatsApp')
  const box = read('components/admin/MatchingTutorsBox.tsx')
  assert.match(box, /row\.optedOut \? \(\s*<span[^>]*>\{OPTED_OUT_LINE\}<\/span>/)
  assert.match(box, /row\.optedOut \? ' rounded-lg bg-gray-50/)
  assert.ok(!/optedOut \? ' [^']*opacity/.test(box), 'greyed by a fill, not opacity (the text keeps AA contrast)')
  const lib = read('lib/matchingTutors.ts')
  assert.match(lib, /optedOut: !t\.whatsappUpdates/)
  assert.match(lib, /if \(row\.optedOut\) return \{ ok: false/)
  // Everyone else's exclusions are the shared WhatsApp-update ones.
  assert.match(lib, /t\.block === null \|\| t\.block === 'too_soon'/)
})

// ------------------------------------------------------------ E. gender ---

test('E gender not set: listed at the end of its section on a gendered tuition; normal with no preference', () => {
  assert.equal(genderFit('female', ''), 'not_set')
  assert.equal(genderFit(null, ''), 'ok')
  assert.equal(GENDER_NOT_SET_LINE, 'Gender not set')
  const s = buildSections(
    [row({ tutorId: 'unset', genderNotSet: true, sameArea: true, plan: 'featured' }), row({ tutorId: 'set' }), row({ tutorId: 'sent', sent: { at: iso(T0), by: null } })],
    [row({ tutorId: 'c-unset', tier: 1, genderNotSet: true }), row({ tutorId: 'c-near', tier: 3 })],
  )
  assert.deepEqual(s.exact.map((r) => r.tutorId), ['set', 'sent', 'unset'])
  assert.deepEqual(s.close.map((r) => r.tutorId), ['c-near', 'c-unset'])
  assert.ok(compareMatchRows(row({ tutorId: 'a', genderNotSet: true }), row({ tutorId: 'b', tier: 3 })) > 0)
  const lib = read('lib/matchingTutors.ts')
  assert.match(lib, /genderBlocked: \(pref, g\) => genderFit\(pref, g\) === 'blocked'/)
})

// ------------------------------------------------------------- wiring ---

test('kept from PR-37: Sent tracking, follow-up, utm link, Send again?, Load more, its own call', () => {
  const lib = read('lib/matchingTutors.ts')
  assert.match(lib, /recordFollowUp\(\{[\s\S]{0,200}channel: 'whatsapp'[\s\S]{0,200}source: MATCH_SOURCE/)
  assert.match(lib, /from\('tuition_match_sends'\)\s*\.insert/)
  assert.match(lib, /trackedLink\(job\.publicUrl, job\.ref\)/)
  assert.match(lib, /waSendHref\(/)
  assert.ok(!/wa\.me\/|api\.whatsapp\.com/.test(lib))
  const box = read('components/admin/MatchingTutorsBox.tsx')
  assert.match(box, /sendAgainQuestion\(/)
  assert.match(box, /Load more/)
  assert.match(box, /\/matching-tutors`/)
  assert.match(box, /min-h-\[44px\]/)
})
