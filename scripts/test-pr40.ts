// scripts/test-pr40.ts — npm run test:pr40
//
// PR-40 (owner, 28 Dec 2026), Browse tuitions polish:
//   A. a school group never hides a real tuition: its newest opening is a full
//      compact card in that opening's own place, "+N more openings at <School> ▾"
//      opens the rest; every card and link stays in the HTML;
//   B. the fee is never cut (short form, its own run; place · mode then fee ·
//      time on a phone), no stray gap before "·", chips + Apply on one row;
//   C. the city intro: no repeats, ≤ 4 items, tidy spacing, two sentences,
//      "Read more" on phones with the full text in the HTML;
//   D. school names in Title Case (display only);
//   E. compact loading placeholders;
//   F. the filter panels and the typeahead load lazily (first screen from the
//      server HTML).
// Pure logic + source scans + renders with invented data; no database.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { ToastProvider } from '../components/ui/Toast'

import { groupSchoolPostings, moreOpeningsLine, orderByRank, schoolTitleCase } from '../lib/compactBrowseCore'
import { compactBudgetLabel } from '../lib/feeBands'
import { distinctItems, hubFactsFrom, hubIntro, tidySpacing, typicalPay } from '../lib/hubCopy'
import CompactJobList from '../components/browse/CompactJobList'
import ClampedIntro from '../components/seo/ClampedIntro'
import { CompactJobCardSkeletons } from '../components/Skeletons'
import type { JobCardData } from '../components/JobCard'

const read = (f: string) => readFileSync(f, 'utf8')
const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} }
const render = (node: ReactNode) =>
  renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router as never }, createElement(ToastProvider, null, node)))
const day = (n: number) => new Date(Date.UTC(2026, 11, 1) + n * 86_400_000).toISOString()

const job = (id: string, d: number, school: string | null, extra: Partial<JobCardData> = {}): JobCardData =>
  ({
    id,
    job_tx_id: null,
    ref_id: `TM-${id}`,
    public_slug: `teacher-tm-${id}`,
    status: 'open',
    title: `Invented teacher post ${id}`,
    headline: null,
    subjects: ['Maths'],
    class_level: 'Grade 5',
    city: 'Lahore',
    area: 'Karianwala',
    teaching_mode: 'Primary Teacher',
    budget_pkr: null,
    budget_min_pkr: 20000,
    budget_max_pkr: null,
    description: 'Invented.',
    created_at: day(d),
    is_featured: false,
    parent_id: null,
    posted_by_team: true,
    school_name: school,
    ...extra,
  }) as unknown as JobCardData

// ------------------------------------------------------------------ part A ---

test('A: the group shows its newest opening as a full card, then "+N more openings"', () => {
  // The board's order: newest first.
  const list = [job('9003', 10, 'aspire group of college'), job('9004', 9, null), job('9001', 8, 'Aspire Group of College'), job('9002', 7, 'ASPIRE GROUP OF COLLEGE')]
  const items = groupSchoolPostings(list)
  assert.deepEqual(items.map((o) => (o.kind === 'job' ? o.job.id : o.jobs.map((x) => x.id).join('+'))), ['9003+9001+9002', '9004'], 'the group sits where its newest opening sits')
  const html = render(createElement(CompactJobList, { jobs: list, signedIn: false, showApply: true }))
  // Every tuition's own card and link are in the HTML.
  for (const id of ['9001', '9002', '9003', '9004']) assert.match(html, new RegExp(`href="/tuitions/lahore/teacher-tm-${id}"`), id)
  // The first row is a real card: the first compact card comes before the
  // "+N more" line, and is the newest opening.
  const firstCard = html.indexOf('data-compact-card')
  const more = html.indexOf('data-more-openings')
  assert.ok(firstCard >= 0 && firstCard < more, 'a real card first, the more line under it')
  assert.ok(html.indexOf('teacher-tm-9003') < more, 'the newest opening is the card on show')
  assert.match(html, /\+2 more openings at Aspire Group of College/)
  assert.equal(moreOpeningsLine('LGS', 1), '+1 more opening at LGS')
  // The rest sit inside the <details> body (closed, but in the HTML).
  const body = html.slice(html.indexOf('data-group-body'))
  assert.ok(body.includes('teacher-tm-9001') && body.includes('teacher-tm-9002') && !body.includes('teacher-tm-9003'))
})

test('A: a signed-in tutor re-order: the best-ranked opening leads, and decides the place', () => {
  const items = groupSchoolPostings([job('1', 9, null), job('2', 8, 'LGS'), job('3', 7, 'LGS')])
  const ordered = orderByRank(items, { '1': 1, '2': 2, '3': 0 })
  assert.deepEqual(ordered.map((o) => (o.kind === 'job' ? o.job.id : o.jobs.map((x) => x.id).join('+'))), ['3+2', '1'])
  // Without ranks the order is the list's own.
  assert.deepEqual(orderByRank(items, {}).map((o) => (o.kind === 'job' ? o.job.id : o.jobs[0].id)), ['1', '2'])
})

test('A: JobPosting stays on each tuition page; the list pages carry none', () => {
  assert.match(read('app/(site)/tuitions/[city]/[slug]/page.tsx'), /JobPosting|jobPosting/)
  for (const f of ['components/browse/CompactJobList.tsx', 'components/tuitionJobs/CityJobsView.tsx', 'app/(site)/browse/tuitions/BrowseTuitionsView.tsx']) {
    assert.ok(!/JobPosting/.test(read(f).replace(/\/\/.*$/gm, '')), `${f}: no JobPosting on a list page`)
  }
})

// ------------------------------------------------------------------ part B ---

test('B1: the short fee form, same meaning as the band', () => {
  assert.equal(compactBudgetLabel(20000, null, null), 'Rs 20,000+/month', 'was "Over Rs 20,000 / month"')
  assert.equal(compactBudgetLabel(10000, 19999, null), 'Rs 10,000–20,000/month', 'the band "Rs 10,000 - 20,000"')
  assert.equal(compactBudgetLabel(5000, 9999, null), 'Rs 5,000–10,000/month')
  assert.equal(compactBudgetLabel(null, 4999, null), 'Under Rs 5,000/month')
  assert.equal(compactBudgetLabel(12000, 18000, null), 'Rs 12,000–18,000/month')
  assert.equal(compactBudgetLabel(15000, 15000, null), 'Rs 15,000/month')
  assert.equal(compactBudgetLabel(null, 8000, null), 'Up to Rs 8,000/month')
  assert.equal(compactBudgetLabel(null, null, 15000), 'Rs 15,000/month')
  assert.equal(compactBudgetLabel(null, null, null), null)
})

test('B1–B3: the fee is its own run, never truncated; no min-width gap; chips and Apply on one row', () => {
  const html = render(createElement(CompactJobList, { jobs: [job('9010', 0, null, { area: 'Karianwala' })], signedIn: false, showApply: true }))
  const meta = html.slice(html.indexOf('data-compact-meta'), html.indexOf('data-compact-actions'))
  assert.match(meta, /Karianwala, Lahore/)
  assert.match(meta, /data-compact-fee=""[^>]*>Rs 20,000\+\/month</)
  // The fee span carries no truncate / shrink; the place is the only one that may shorten.
  assert.ok(!/data-compact-fee=""[^>]*(truncate|shrink)/.test(meta), 'the fee is never cut')
  assert.ok(!/min-w-\[7\.5rem\]/.test(read('components/JobCard.tsx')), 'no fixed min width before "·" (the stray gap)')
  // Phone: two runs (block spans → two lines); from 640px one flex line.
  assert.match(html, /data-compact-meta="" class="[^"]*sm:flex sm:flex-wrap/)
  // Desktop: chips left, Apply right, centred on one row.
  assert.match(html, /data-compact-actions="" class="mt-1\.5 flex items-center gap-2"/)
  assert.ok(!/flex items-end gap-2/.test(read('components/JobCard.tsx').slice(read('components/JobCard.tsx').indexOf('if (compact)'), read('components/JobCard.tsx').indexOf('return (\n    <>\n      <article className="relative rounded-2xl'))))
})

// ------------------------------------------------------------------ part C ---

test('C1: no repeated levels, at most 4, spacing fixed', () => {
  assert.equal(tidySpacing('FA ( Part I & Part II)'), 'FA (Part I & Part II)')
  assert.equal(tidySpacing('ICS ,  I Com'), 'ICS, I Com')
  const items = distinctItems(['FA ( Part I & Part II), FSC Part I & Part II, ICS, I Com', 'FSC Part I & Part II', 'fsc part i &  part ii, ICS', 'I.Com', 'Grade 5', 'O Levels'])
  assert.deepEqual(items, ['FA (Part I & Part II)', 'FSC Part I & Part II', 'ICS', 'I Com'])
})

test('C2: the Lahore-style intro: two short sentences, no repeats, the pay, browsing free', () => {
  const jobs = [
    { area: 'Badian Road', class_level: 'FA ( Part I & Part II), FSC Part I & Part II', budget_min_pkr: 10000, budget_max_pkr: 19999 },
    { area: 'Bahria Town', class_level: 'ICS, I Com, FSC Part I & Part II', budget_min_pkr: 20000, budget_max_pkr: null },
    { area: 'DHA', class_level: 'FSC Part I & Part II', budget_pkr: 15000 },
    { area: 'DHA', class_level: 'FSC Part I & Part II, ICS', budget_min_pkr: 10000, budget_max_pkr: 19999 },
  ]
  const f = hubFactsFrom(17, jobs, ['Badian Road', 'Bahria Town', 'DHA'])
  const intro = hubIntro('city', 'Lahore', f)
  assert.equal(
    intro,
    // PR-41: the intro groups levels by name — FA and FSC are one item.
    '17 open tuition and teaching jobs in Lahore are listed, covering FA / FSC (Part I & II), ICS and I Com in Badian Road, Bahria Town and DHA. Typical monthly pay is around Rs 15,000, and browsing is free and needs no account.',
  )
  assert.equal(intro.split(/(?<=\.)\s+(?=[A-Z0-9])/).length, 2, 'two sentences')
  assert.equal((intro.match(/FSC/g) ?? []).length, 1, 'no repeats')
  assert.ok(!/\( /.test(intro))
  assert.equal(typicalPay([{ budget_min_pkr: 10000, budget_max_pkr: 19999 }, { budget_pkr: 30000 }, { budget_min_pkr: 20000 }]), 20000)
  // No pay on the posts: the second sentence is the browsing line alone.
  assert.match(hubIntro('city', 'Multan', { count: 1, areas: [], levels: [], jobTypes: [], budgetMin: null, budgetMax: null }), /^1 open tuition and teaching job in Multan is listed\. Browsing is free and needs no account\.$/)
})

test('C3: two lines with "Read more" on phones; the full text in the HTML', () => {
  const text = 'x'.repeat(60) + ' — an invented intro long enough to need more than two phone lines of text here.'
  const html = render(createElement(ClampedIntro, { text }))
  assert.ok(html.includes(text), 'the full text is in the server HTML')
  assert.match(html, /line-clamp-2 peer-checked:line-clamp-none sm:line-clamp-none/)
  assert.match(html, />Read more</)
  assert.match(html, /sm:hidden/, 'no Read more from 640px')
  assert.ok(!/'use client'/.test(read('components/seo/ClampedIntro.tsx')), 'no script')
  assert.ok(!/Read more/.test(render(createElement(ClampedIntro, { text: 'Short intro.' }))), 'no Read more when it fits')
  assert.match(read('components/tuitionJobs/CityJobsView.tsx'), /<ClampedIntro text=\{intro\} \/>/, 'every city page and variant')
})

// ------------------------------------------------------------------ part D ---

test('D: school names in Title Case, display only', () => {
  assert.equal(schoolTitleCase('Aspire group of college'), 'Aspire Group of College')
  assert.equal(schoolTitleCase('american international group of schools'), 'American International Group of Schools')
  assert.equal(schoolTitleCase('aisha bawany academy'), 'Aisha Bawany Academy')
  assert.equal(schoolTitleCase('the city school'), 'The City School', 'a small word first is capitalised')
  assert.equal(schoolTitleCase('LGS  johar town'), 'LGS Johar Town', 'capitals kept')
  assert.equal(schoolTitleCase('KIPS college for girls'), 'KIPS College for Girls')
  assert.equal(schoolTitleCase('DHA school and college'), 'DHA School and College')
  assert.equal(schoolTitleCase('ASPIRE GROUP OF COLLEGE'), 'Aspire Group of College', 'a shouted name')
  assert.equal(schoolTitleCase('LGS'), 'LGS')
  assert.equal(schoolTitleCase('al-huda school (pvt)'), 'Al-Huda School (Pvt)')
  // The stored post is never changed: only display code calls it.
  assert.ok(!/schoolTitleCase/.test(read('lib/compactBrowse.ts')), 'not applied where school_name is set')
})

// ------------------------------------------------------------------ part E ---

test('E: Load more placeholders are compact cards (and a group shape)', () => {
  const html = render(createElement(CompactJobCardSkeletons, { count: 3 }))
  assert.equal((html.match(/data-compact-skeleton/g) ?? []).length, 3)
  assert.match(html, /aria-busy="true"/)
  assert.match(read('app/(site)/browse/tuitions/MoreJobs.tsx'), /skeleton=\{<CompactJobCardSkeletons count=\{3\} \/>\}/)
})

// ------------------------------------------------------------------ part F ---

test('F: the filter panels and the typeahead are not in the first JavaScript', () => {
  const bar = read('app/(site)/browse/tuitions/JobFilterBar.tsx')
  assert.match(bar, /dynamic\(\(\) => import\('\.\/JobFilterPanels'\), \{ ssr: false/)
  assert.match(bar, /const loadTypeahead = \(\) => import\('@\/components\/search\/Typeahead'\)/)
  for (const heavy of ["from '@/components/search/Typeahead'", "from '@/components/forms/CityPicker'", "from '@/lib/taxonomy'", "from '@/lib/jobTitles'", "from '@/lib/useBrowseCities'"]) {
    assert.ok(!bar.includes(heavy), `the bar no longer imports ${heavy} statically`)
  }
  // "More cities" is a native <details> in the server HTML: no script.
  assert.ok(!/'use client'/.test(read('components/tuitionJobs/TopCityChips.tsx')))
  // The search box is a typeahead (no search button): the plain box becomes it on focus.
  assert.match(bar, /onFocus=\{wake\}/)
  assert.ok(!/type="submit"/.test(bar), 'no search button')
})

test('no plan prices, no Urdu added on these surfaces', () => {
  for (const f of ['components/browse/CompactJobList.tsx', 'components/seo/ClampedIntro.tsx', 'lib/compactBrowseCore.ts', 'app/(site)/browse/tuitions/JobFilterPanels.tsx']) {
    const s = read(f)
    assert.ok(!/Rs\.? ?199|Verification Fee/i.test(s), f)
    assert.ok(!/[\u0600-\u06FF]/.test(s), `${f}: no Urdu added`)
  }
})
