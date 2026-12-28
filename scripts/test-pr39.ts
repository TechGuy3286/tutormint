// scripts/test-pr39.ts — npm run test:pr39
//
// PR-39 (owner, 28 Dec 2026):
//   A. the "I'm on it" bar is the first thing under the member tabs (above "Not
//      interested" and the summary), not sticky;
//   B. Browse tuitions, phone first: 6 top city chips + "More cities" (the full
//      list with counts at the end, every link in the server HTML); the compact
//      card; same-school postings grouped (same school + city, within 14 days,
//      each tuition keeping its own card and link); the sticky filter row; a
//      signed-in tutor's "Matches you" and own-areas-first order, worked out in
//      the browser / a separate request so the cached page stays one page.
// Pure logic + source scans with invented data; nothing touches a database.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { ToastProvider } from '../components/ui/Toast'

import {
  compactMetaParts,
  genderTag,
  moreOpeningsLine,
  groupSchoolPostings,
  orderByRank,
  SCHOOL_GROUP_DAYS,
  subjectChips,
  TOP_CITY_CHIPS,
  topCities,
  viewerRank,
} from '../lib/compactBrowseCore'
import JobCard, { type JobCardData } from '../components/JobCard'

const read = (f: string) => readFileSync(f, 'utf8')
const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} }
const render = (node: ReactNode) =>
  renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router as never }, createElement(ToastProvider, null, node)))
const day = (n: number) => new Date(Date.UTC(2026, 11, 1) + n * 86_400_000).toISOString()

// ------------------------------------------------------------------ part A ---

test('A: the "I\'m on it" bar sits directly under the member tabs', () => {
  const page = read('app/admin/users/[id]/page.tsx')
  const tabs = page.indexOf('<MemberTabs memberId={id} current="profile"')
  const bar = page.indexOf('data-on-it-bar=""')
  const ni = page.indexOf('{(niMark || niButton) && (')
  const summary = page.indexOf('{/* -------------------------------------------------------- summary --- */}')
  assert.ok(tabs > 0 && bar > tabs && ni > bar && summary > ni, 'tabs → I\'m on it → Not interested → summary')
  assert.equal(page.split('<OnItButton').length - 1, 1, 'one bar on the page')
  const section = page.slice(bar, page.indexOf('>', bar))
  assert.ok(!/sticky|fixed/.test(section), 'not sticky')
  // Between the tabs and the bar: only its comment and its own condition.
  const between = page.slice(page.indexOf('\n', tabs), bar)
  assert.match(between, /^\s*\{\/\* "I'm on it"[\s\S]*?\*\/\}\s*\{onItAllowed && \(\s*<section $/, 'nothing above the bar')
})

// ------------------------------------------------------------- B1 cities ---

test('B1: the 6 busiest cities first, ties by name', () => {
  const pages = [
    { city: 'Multan', count: 39 },
    { city: 'Lahore', count: 383 },
    { city: 'Karachi', count: 293 },
    { city: 'Abbottabad', count: 39 },
    { city: 'Peshawar', count: 119 },
    { city: 'Islamabad', count: 84 },
    { city: 'Hyderabad', count: 47 },
  ]
  assert.equal(TOP_CITY_CHIPS, 6)
  assert.deepEqual(topCities(pages).map((p) => p.city), ['Lahore', 'Karachi', 'Peshawar', 'Islamabad', 'Hyderabad', 'Abbottabad'])
  assert.equal(topCities(pages, 100).length, 7)
})

test('B1: chips at the top, the full list at the end, all real links', () => {
  const view = read('app/(site)/browse/tuitions/BrowseTuitionsView.tsx')
  assert.match(view, /<TopCityChips \/>/)
  assert.ok(view.indexOf('<TopCityChips />') < view.indexOf('<JobFilterBar'), 'chips above the list')
  const end = view.indexOf('<PopularLandingLinks kind="tuitions" />')
  assert.ok(end > 0 && view.indexOf('<CityJobsLinks variant="list"') > end, 'full list in the Popular searches area')
  assert.ok(!/<CityJobsLinks \/>/.test(view), 'the long strip is no longer at the top')
  const chips = read('components/tuitionJobs/TopCityChips.tsx')
  assert.ok(!/'use client'/.test(chips), 'server component: links in the HTML')
  assert.match(chips, /<details data-more-cities/, 'More cities opens without a script')
  assert.match(chips, /More cities/)
  assert.match(chips, /href=\{cityPagePath\(p\.citySlug\)\}/)
  assert.match(read('components/tuitionJobs/CityJobsLinks.tsx'), /variant === 'list'[\s\S]*\{p\.city\} \(\{p\.count\}\)/)
})

// -------------------------------------------------------------- B2 card ---

test('B2: card pieces — 3 chips then +N, gender tag only when asked, one meta line', () => {
  assert.deepEqual(subjectChips(['Maths', 'Physics', 'Chemistry', 'English', 'Urdu']), { shown: ['Maths', 'Physics', 'Chemistry'], more: 2 })
  assert.deepEqual(subjectChips(['Maths', 'Maths ']), { shown: ['Maths'], more: 0 })
  assert.deepEqual(subjectChips(null), { shown: [], more: 0 })
  assert.equal(genderTag('female'), 'Female tutor')
  assert.equal(genderTag('Male'), 'Male tutor')
  assert.equal(genderTag(null), null)
  assert.equal(genderTag('trans'), null)
  assert.deepEqual(compactMetaParts({ place: 'Gulberg, Lahore', mode: 'Home', fee: null }), ['Gulberg, Lahore', 'Home'])
})

const baseJob = {
  id: '11111111-1111-1111-1111-111111111111',
  job_tx_id: null,
  ref_id: 'TM-9001',
  public_slug: 'home-tutor-gulberg-tm-9001',
  status: 'open',
  title: 'Home Tutor | Female | Maths, Physics, Chemistry, English | Grade 9 | Gulberg',
  headline: null,
  subjects: ['Maths', 'Physics', 'Chemistry', 'English'],
  grade_groups: [{ grade: 'Grade 9', subjects: ['Maths'] }],
  class_level: 'Grade 9',
  city: 'Lahore',
  area: 'Gulberg',
  teaching_mode: 'Home Tutor',
  budget_pkr: 15000,
  description: 'Invented description for a test card.',
  contactTeaser: '0300••••••',
  created_at: day(0),
  is_featured: false,
  parent_id: null,
  parent_name: 'Invented Parent',
  parent_avatar_url: null,
  parent_badges: [],
  parent_can_hire: false,
  posted_by_team: true,
  gender_preference: 'female',
  schedule: 'Mon, Tue: Evening',
} as unknown as JobCardData

test('B2: the compact card shows the short set and leaves the rest to the tuition page', () => {
  const html = render(createElement(JobCard, { job: baseJob, compact: true, showApply: true, headingLevel: 'h2' }))
  assert.match(html, /data-compact-card/)
  assert.match(html, /line-clamp-2/, 'title, 2 lines')
  assert.match(html, /Verified tuition/, 'the Verified tuition tick')
  assert.match(html, /Gulberg, Lahore/)
  assert.match(html, /Home/)
  assert.match(html, /Rs 15,000\/month/, 'fee, short form (PR-40)')
  assert.match(html, /<time/, 'posted time')
  assert.match(html, /Female tutor/)
  assert.match(html, />\+1</, 'three chips then +N')
  assert.match(html, />Apply</)
  assert.match(html, /after:absolute after:inset-0/, 'the whole card opens the tuition page')
  for (const gone of ['Contact:', 'View number', 'Mon, Tue: Evening', 'Invented description', 'Job type:', 'Mode:', 'View details']) {
    assert.ok(!html.includes(gone), `not on the compact card: ${gone}`)
  }
  assert.ok(!/Matches you/.test(html), 'no match tag for a guest')
  const matched = render(createElement(JobCard, { job: baseJob, compact: true, showApply: true, matchesYou: true }))
  assert.match(matched, /data-matches-you=""[^>]*>Matches you</)
  // The full card is unchanged where it is still used (dashboards, the blog…).
  const full = render(createElement(JobCard, { job: baseJob, showApply: true }))
  assert.match(full, /View details/)
  assert.match(full, /Contact:/)
})

// ------------------------------------------------------------ B3 groups ---

type J = { id: string; created_at: string; city: string | null; school_name?: string | null }
const j = (id: string, d: number, school: string | null, city = 'Lahore'): J => ({ id, created_at: day(d), city, school_name: school })

test('B3: same school + same city within 14 days → one group, in the list order', () => {
  const list = [j('a', 10, 'Beaconhouse School'), j('b', 9, null), j('c', 8, 'beaconhouse school'), j('d', 7, 'Beaconhouse School', 'Karachi'), j('e', 1, 'Beaconhouse School')]
  const out = groupSchoolPostings(list)
  assert.equal(SCHOOL_GROUP_DAYS, 14)
  assert.deepEqual(out.map((o) => (o.kind === 'job' ? o.job.id : o.jobs.map((x) => x.id).join('+'))), ['a+c+e', 'b', 'd'])
  const g = out[0]
  assert.ok(g.kind === 'group')
  // PR-40: the newest opening leads; the line under it counts the rest.
  assert.equal(moreOpeningsLine(g.school, g.jobs.length - 1), '+2 more openings at Beaconhouse School')
})

test('B3: postings more than 14 days apart are not grouped; single postings never', () => {
  const out = groupSchoolPostings([j('a', 30, 'LGS'), j('b', 15, 'LGS'), j('c', 0, 'LGS')])
  // a–b 15 days apart; b–c 15 days apart: no two within 14 days of each other.
  assert.ok(out.every((o) => o.kind === 'job'))
  const two = groupSchoolPostings([j('a', 14, 'LGS'), j('b', 0, 'LGS'), j('c', 20, 'City School')])
  assert.deepEqual(two.map((o) => o.kind), ['group', 'job'], 'exactly 14 days is inside the window')
  assert.ok(groupSchoolPostings([j('a', 0, 'LGS')]).every((o) => o.kind === 'job'))
  assert.ok(groupSchoolPostings([j('a', 0, null), j('b', 0, null)]).every((o) => o.kind === 'job'))
})

test('B3: a group is a native <details>: every card and link stays in the HTML', () => {
  const list = read('components/browse/CompactJobList.tsx')
  assert.match(list, /<div data-school-group=""[^>]*>\s*(?:\{\/\*[^*]*\*\/\}\s*)?\{card\(it\.jobs\[0\][^}]*\)\}\s*<details data-more-openings/, 'PR-40: the lead card, then the rest under <details>')
  assert.match(list, /<div data-group-body=""[^>]*>\s*\{it\.jobs\.slice\(1\)\.map\((?:card|\(j\) => card\(j\))\)\}/)
  // JobPosting stays on each tuition's own page, unchanged.
  assert.match(read('app/(site)/tuitions/[city]/[slug]/page.tsx'), /JobPosting|jobPosting/)
})

// ---------------------------------------------------------- B4 filters ---

test('B4: the sticky row uses the existing filters, shows the count and Clear, sits under the header', () => {
  const bar = read('app/(site)/browse/tuitions/JobFilterBar.tsx')
  for (const label of ["'City'", "'Subject'", "'Level'", "'Female/Male'", "'Home/Online'"]) assert.ok(bar.includes(label), label)
  assert.match(bar, /className="sticky top-\[69px\] z-30/, 'sticky, below the header (z-50)')
  assert.match(bar, /document\.querySelector\('header\.sticky'\)/, 'its top is the measured header height')
  assert.match(bar, /\{activeCount\} active/)
  assert.match(bar, />\s*Clear\s*</)
  assert.match(bar, /router\.push\(href\)/, 'one search: the URL, re-rendered by the server')
  assert.match(bar, /return \(\n    <>\n      <SearchBox/, 'a fragment, so the row sticks for the whole list')
  const view = read('app/(site)/browse/tuitions/BrowseTuitionsView.tsx')
  assert.match(view, /genderPreference: gender \|\| null/, 'gender → the existing JobFilters.genderPreference')
  assert.match(view, /\['subject', 'city', 'mode', 'budgetMin', 'budgetMax', 'q', 'gender'\]/, 'Load more carries it')
  assert.match(read('app/api/browse/tuitions/route.ts'), /genderPreference: \(\['male', 'female', 'trans'\] as const\)\.find\(\(g\) => g === get\('gender'\)\)/)
  const city = read('components/tuitionJobs/CityJobsView.tsx')
  assert.match(city, /<JobFilterBar\s+pinnedCity=\{page\.city\}/)
  assert.match(city, /<CompactJobList jobs=\{jobs\} signedIn=\{false\} showApply reorder \/>/)
})

// ---------------------------------------------------------- B5 matches ---

test('B5: own areas first, then the city, then elsewhere (stable)', () => {
  const tutor = { cities: ['Lahore'], areasByCity: { Lahore: ['Gulberg', 'DHA'] } }
  assert.equal(viewerRank({ city: 'lahore', area: 'gulberg' }, tutor), 0)
  assert.equal(viewerRank({ city: 'Lahore', area: 'Johar Town' }, tutor), 1)
  assert.equal(viewerRank({ city: 'Lahore', area: null }, tutor), 1)
  assert.equal(viewerRank({ city: 'Karachi', area: 'Gulberg' }, tutor), 2)
  const items = groupSchoolPostings([j('x', 9, null), j('y', 8, null), j('z', 7, 'LGS'), j('w', 6, 'LGS')])
  const ordered = orderByRank(items, { x: 2, y: 1, z: 2, w: 0 })
  assert.deepEqual(ordered.map((o) => (o.kind === 'job' ? o.job.id : o.jobs.map((q) => q.id).join('+'))), ['w+z', 'y', 'x'], 'PR-40: the best-ranked opening leads its group')
})

test('B5: matches come from the shared rule, in a separate request; the cached page reads nothing', () => {
  const helper = read('lib/compactBrowse.ts')
  assert.match(helper, /matchingJobs\(/, 'lib/tutorTeasers matchingJobs (jobMatches)')
  assert.match(read('app/api/viewer/jobs/route.ts'), /viewerMatchFacts\(/)
  assert.match(read('app/api/viewer/jobs/route.ts'), /force-dynamic/)
  assert.match(read('app/api/browse/tuitions/route.ts'), /matchesYou: matched\.has\(j\.id\)/)
  assert.match(read('components/JobCard.tsx'), /matchesYou=\{!!props\.matchesYou \|\| \(v\.isTutor && !!v\.matches\?\.includes\(id\)\)\}/)
  // The cached pages stay cached and read no request data.
  const browse = read('app/(site)/browse/tuitions/page.tsx')
  assert.match(browse, /export const revalidate = 3600/)
  assert.ok(!/cookies|headers\(/.test(browse))
  const view = read('app/(site)/browse/tuitions/BrowseTuitionsView.tsx')
  assert.match(view, /if \(user\) \{\n\s+if \(isTutor && tutorEnt && jobs\.length > 0\) \{[\s\S]*viewerMatchFacts/, 'only for a signed-in tutor (the live /qs twin)')
  assert.ok(!/cookies|headers\(/.test(read('components/tuitionJobs/CityJobsView.tsx')))
  assert.ok(!/cookies|headers\(/.test(read('lib/compactBrowse.ts')))
})

test('no plan prices, no Urdu changed on these surfaces', () => {
  for (const f of ['components/browse/CompactJobList.tsx', 'components/tuitionJobs/TopCityChips.tsx', 'lib/compactBrowseCore.ts']) {
    const s = read(f)
    assert.ok(!/Rs\.? ?199|Verification Fee|\/month plan/i.test(s), f)
    assert.ok(!/[\u0600-\u06FF]/.test(s), `${f}: no Urdu added`)
  }
})
