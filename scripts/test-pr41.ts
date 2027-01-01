// scripts/test-pr41.ts — npm run test:pr41
//
// PR-41 (owner, 28 Dec 2026):
//   A. a light holiday snowfall, 15 Dec 00:00 – 2 Jan 23:59 Pakistan time, an
//      Owner-only On/Off (default On in code), never in admin / sign-in /
//      sign-up / OTP / password reset / onboarding / payment screens; loaded
//      after the page in its own chunk, server HTML unchanged;
//   B. tuition titles shown with tidy spacing ("FA (Part I"), written clean;
//   C. city intros group levels by name;
//   D. sideways chip rows open at their left edge;
//   E. a school group's shown card names the school first.
// Pure logic + source scans + renders with invented data; no database.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { ToastProvider } from '../components/ui/Toast'

import { cleanTuitionTitle, tidyTitle, tidyTitleSpacing } from '../lib/cleanTitle'
import { formatTitle } from '../lib/aiTuitionExtractCore'
import { displayTitle } from '../lib/titleCaseCore'
import { hubFactsFrom, hubIntro, introLevelGroups } from '../lib/hubCopy'
import {
  SNOW_FLAKES,
  SNOW_FPS,
  SNOW_Z_INDEX,
  isSnowSeason,
  makeFlake,
  parseSnowfall,
  snowExcludedPath,
  snowMayRun,
  stepFlake,
} from '../lib/holidaySnowCore'
import CompactJobList from '../components/browse/CompactJobList'
import HolidaySnowGate from '../components/snow/HolidaySnowGate'
import type { JobCardData } from '../components/JobCard'

const read = (f: string) => readFileSync(f, 'utf8')
const code = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} }
const render = (node: ReactNode) =>
  renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router as never }, createElement(ToastProvider, null, node)))
// A Pakistan wall-clock time → epoch ms (PKT = UTC+5).
const pkt = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) => Date.UTC(y, mo - 1, d, h - 5, mi, s)

// ------------------------------------------------------------------ part A ---

test('A2: the season is 15 Dec 00:00 – 2 Jan 23:59, Pakistan time, every year', () => {
  assert.equal(isSnowSeason(pkt(2026, 12, 14, 23, 59, 59)), false)
  assert.equal(isSnowSeason(pkt(2026, 12, 15, 0, 0, 0)), true)
  assert.equal(isSnowSeason(pkt(2026, 12, 28, 12)), true)
  assert.equal(isSnowSeason(pkt(2027, 1, 2, 23, 59, 59)), true)
  assert.equal(isSnowSeason(pkt(2027, 1, 3, 0, 0, 0)), false)
  assert.equal(isSnowSeason(pkt(2031, 12, 20)), true, 'every year')
  assert.equal(isSnowSeason(pkt(2027, 6, 1)), false)
  // 14 Dec 19:30 UTC is already 15 Dec 00:30 in Pakistan.
  assert.equal(isSnowSeason(Date.UTC(2026, 11, 14, 19, 30)), true)
})

test('A3: the Owner switch — default On, only "off" turns it off', () => {
  assert.equal(parseSnowfall(null), true, 'no row = On')
  assert.equal(parseSnowfall('on'), true)
  assert.equal(parseSnowfall('off'), false)
  assert.equal(parseSnowfall(' OFF '), false)
  const setting = read('lib/holidaySnowSetting.ts')
  assert.match(setting, /adminRole !== 'owner'/, 'Owner only')
  assert.match(setting, /action: 'settings\.holiday_snowfall'/, 'audited')
  const route = read('app/api/admin/settings/holiday-snowfall/route.ts')
  assert.match(route, /refuseUnlessOwner/)
  assert.match(route, /SCREEN_ACCESS\.tuitionSettings/)
  // PR-53: Seasonal themes has its own Owner-only page.
  const page = read('app/admin/settings/seasonal-themes/page.tsx')
  assert.match(page, /await requireOwnerOnly\(\)/)
  // PR-51: the switch now sits in the Winter & New Year card of "Seasonal themes".
  assert.match(page, /<SeasonalThemesForm settings=\{themes\} active=\{activeTheme\(themes, now\)\} snow=\{snow\} fireworks=\{fireworks\} nowMs=\{now\} \/>/)
  const form = read('app/admin/settings/seasonal-themes/SeasonalThemesForm.tsx')
  assert.match(form, />Seasonal themes</)
  assert.match(form, /label="Holiday snowfall"/)
  assert.match(form, /route="\/api\/admin\/settings\/holiday-snowfall"/)
  const mig = read('supabase/migrations/261_pr41_holiday_snowfall.sql')
  assert.ok(!/insert into public\.app_settings/i.test(mig), 'no setting row is written — the default is in code')
  assert.equal((mig.match(/as restrictive/g) ?? []).length, 3)
  // When Off (or the Winter theme is not on) the public answer is no, and
  // nothing loads (PR-51: the Winter theme's effects read the switch).
  assert.match(read('lib/seasonalThemesSetting.ts'), /active === 'winter' \? await Promise\.all\(\[loadSnowfallOn\(\), loadFireworksOn\(\)\]\)/)
  assert.match(read('app/api/seasonal/route.ts'), /CACHE_PUBLIC_SWITCH/)
  assert.ok(!/export const revalidate/.test(read('app/api/seasonal/route.ts')), 'API routes stay dynamic (PR-28)')
})

test('A4: where it snows', () => {
  for (const p of ['/', '/browse/tuitions', '/tuition-jobs/lahore', '/tuitions/lahore/x', '/tutor/dashboard', '/parent/dashboard', '/blog/x', '/membership-plans', '/messages']) {
    assert.equal(snowExcludedPath(p), false, p)
  }
  for (const p of ['/admin', '/admin/users', '/login', '/register', '/forgot-password', '/verify-phone', '/verify-email', '/account/password', '/tutor/login', '/tutor/register', '/tutor/verify', '/parent/login', '/parent/verify', '/tutor/onboarding', '/tutor/onboarding/step', '/tutor/complete-profile', '/pay/choose', '/pay/manual', '/pay/return']) {
    assert.equal(snowExcludedPath(p), true, p)
  }
  assert.equal(snowExcludedPath('/loginx'), false, 'a prefix is a whole path segment')
  const base = { pathname: '/', nowMs: pkt(2026, 12, 28), reducedMotion: false, saveData: false }
  assert.equal(snowMayRun(base), true)
  assert.equal(snowMayRun({ ...base, reducedMotion: true }), false, 'prefers-reduced-motion')
  assert.equal(snowMayRun({ ...base, saveData: true }), false, 'Save-Data')
  assert.equal(snowMayRun({ ...base, nowMs: pkt(2027, 3, 1) }), false, 'out of season')
  assert.equal(snowMayRun({ ...base, pathname: '/login' }), false)
  // Mounted in the public chrome only (public pages + member dashboards); /admin
  // has its own shell and never loads it.
  assert.match(read('components/SiteChrome.tsx'), /<HolidaySnowGate \/>/)
  assert.ok(!/HolidaySnow/.test(read('app/admin/layout.tsx')))
  assert.ok(!/HolidaySnow/.test(read('app/layout.tsx')))
})

test('A5: after load, its own chunk, light on the phone', () => {
  const gate = code('components/snow/HolidaySnowGate.tsx')
  // The engine is only ever imported dynamically (never in the first JavaScript).
  assert.match(gate, /import\('\.\/holidaySnowEngine'\)/)
  assert.ok(!/^import .*holidaySnowEngine/m.test(gate))
  for (const f of ['components/SiteChrome.tsx', 'app/layout.tsx']) assert.ok(!/holidaySnowEngine/.test(read(f)), f)
  // After the page has loaded and the browser is idle; nothing before.
  assert.match(gate, /document\.readyState === 'complete'/)
  assert.match(gate, /addEventListener\('load'/)
  assert.match(gate, /requestIdleCallback/)
  // PR-51: no request at all — the theme stylesheet names the effects
  // (--tm-fx); the engine loads only when it names one, after the browser rules.
  assert.ok(gate.indexOf('quiet()') < gate.indexOf("getPropertyValue('--tm-fx')"))
  assert.ok(!gate.includes("fetch('/api/seasonal')"))
  assert.match(gate, /prefers-reduced-motion: reduce/)
  assert.match(gate, /saveData/)
  assert.match(gate, /return null/, 'renders nothing — the server HTML is unchanged')
  // It renders nothing on the server.
  assert.equal(renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router as never }, createElement(HolidaySnowGate))), '', 'nothing in the server HTML')

  const engine = code('components/snow/holidaySnowEngine.ts')
  assert.match(engine, /pointerEvents: 'none'/)
  assert.match(engine, /aria-hidden/)
  assert.match(engine, /zIndex: String\(SNOW_Z_INDEX\)/)
  assert.match(engine, /visibilitychange/, 'paused while the tab is hidden')
  assert.match(engine, /doc\.hidden/)
  assert.match(engine, /translate3d/)
  // transform / opacity only: no top/left/margin animation.
  assert.ok(!/style\.(top|left|marginTop|marginLeft)\s*=/.test(engine))
  assert.match(engine, /frameMs = 1000 \/ SNOW_FPS/)
  assert.equal(SNOW_FPS <= 30, true, 'frame rate capped')
  assert.ok(SNOW_FLAKES >= 25 && SNOW_FLAKES <= 30)
  // Under dialogs (z-100+), the header (z-50), the dock and bottom bars (z-40)
  // and the sticky filter bar (z-30).
  assert.ok(SNOW_Z_INDEX < 10, 'under card Apply buttons and hearts (z-10) too')
  // Faint edge so white flakes show on white; semi-transparent; no raw hex.
  assert.match(engine, /boxShadow: '0 0 2px 0\.5px rgb\(100 116 139 \/ 0\.45\)'/)
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(engine))
})

test('A1: flakes are small, slow, drift a little and come back from the top', () => {
  let seed = 1
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  for (let i = 0; i < 200; i++) {
    const f = makeFlake(rand, 360, 740)
    assert.ok(f.size >= 3 && f.size <= 7)
    assert.ok(f.speed >= 18 && f.speed <= 45)
    assert.ok(f.opacity >= 0.55 && f.opacity < 0.9)
    assert.ok(f.drift <= 20)
  }
  const f = { x: 10, y: 100, size: 4, speed: 30, drift: 8, phase: 0, opacity: 0.7 }
  assert.equal(stepFlake(f, 1, 360, 740, rand).y, 130)
  const gone = stepFlake({ ...f, y: 760 }, 1, 360, 740, rand)
  assert.ok(gone.y < 0, 'starts again above the top')
})

// ------------------------------------------------------------------ part B ---

test('B1: titles shown with tidy spacing; stored text and slugs untouched', () => {
  assert.equal(tidyTitle('FA ( Part I & Part II)'), 'FA (Part I & Part II)')
  assert.equal(tidyTitle('Home Tutor  |  FA ( Part I & Part II) | Lahore'), 'Home Tutor | FA (Part I & Part II) | Lahore')
  assert.equal(tidyTitle('Maths , Physics  and  Chemistry'), 'Maths, Physics and Chemistry')
  assert.equal(tidyTitle('Grade 9 ( Science )'), 'Grade 9 (Science)')
  assert.equal(tidyTitle('Maths,Physics'), 'Maths, Physics')
  assert.equal(tidyTitle('Fee 20,000 per month'), 'Fee 20,000 per month', 'digits keep their comma')
  assert.equal(tidyTitle('I.Com tutor needed .'), 'I.Com tutor needed.')
  assert.equal(tidyTitle('Grade 1–5 tutor'), 'Grade 1–5 tutor')
  assert.equal(tidyTitle(null), '')
  assert.equal(tidySpacingIdem('FA (Part I & Part II)'), true)
  // The data layer every public surface reads (cards, tuition page, page
  // title, JobPosting, dashboards, share text) shows the tidy form.
  const feed = read('lib/jobFeed.ts')
  assert.match(feed, /maskTuitionText\(tidyTitle\(j\.title as string \| null\) \|\| null\)/)
  assert.match(feed, /headline: maskedHeadline\.masked \? maskedHeadline\.text : \(tidyTitle\(j\.title as string \| null\) \|\| null\)/)
  assert.match(feed, /title: maskTuitionText\(tidyTitle\(composedTitle/)
  assert.match(feed, /public_slug: \(j\.public_slug as string\) \?\? null/, 'slug as stored')
  // Admin, dashboards and messages.
  for (const f of ['lib/adminJobs.ts', 'lib/applicationTracking.ts', 'lib/applicantForwards.ts', 'app/admin/jobs/[id]/page.tsx', 'app/(site)/parent/dashboard/page.tsx', 'app/(site)/parent/dashboard/jobs/page.tsx', 'app/(site)/tutor/dashboard/applications/page.tsx', 'lib/applications.ts', 'lib/jobs.ts', 'lib/waUpdates.ts', 'lib/featuredMatches.ts', 'lib/applicationWhatsApp.ts', 'lib/newestTuitions.ts', 'app/api/admin/jobs/action/route.ts']) {
    assert.match(read(f), /tidyTitle\(/, f)
  }
  assert.equal(displayTitle('FA ( Part I & Part II) TUTOR'), 'FA (Part I & Part II) Tutor')
})

function tidySpacingIdem(s: string) {
  return tidyTitleSpacing(s) === s && tidyTitleSpacing(tidyTitleSpacing(s)) === tidyTitleSpacing(s)
}

test('B2: the title writer produces clean titles', () => {
  assert.equal(
    formatTitle({ jobType: 'Home Tutor', levels: ['FA ( Part I & Part II)'], school: '', area: '  DHA ', city: 'Lahore' }),
    'Home Tutor | FA (Part I & Part II) | DHA | Lahore',
  )
  assert.equal(cleanTuitionTitle('Female Home Tutor Required  | Grade 3 | -'), 'Female Home Tutor Required | Grade 3')
  assert.equal(cleanTuitionTitle('O Level ( Maths ) , Physics'), 'O Level (Maths), Physics')
  // Every save path runs it (parent, staff, edits).
  assert.ok((read('lib/jobs.ts').match(/title: cleanTuitionTitle\(input\.title\)/g) ?? []).length >= 3)
})

// ------------------------------------------------------------------ part C ---

test('C: city intros group levels by their name, ≤ 4, two sentences', () => {
  assert.deepEqual(
    introLevelGroups(['Grade 9–10 - Arts, Grade 10 - Science', 'Grade 9 - Science', 'Grade 9–10 - Science']),
    ['Grade 9–10'],
  )
  assert.deepEqual(
    introLevelGroups(['Grade 10 - Science, Grade 9 - Science', 'Pre Nursery / Play Group / KG I', 'Grade 6–8']),
    ['Grade 9–10', 'Pre Nursery / Play Group / KG I', 'Grade 6–8'],
  )
  assert.deepEqual(introLevelGroups(['FA ( Part I & Part II), FSC Part I & Part II, ICS, I Com']), ['FA / FSC (Part I & II)', 'ICS', 'I Com'])
  assert.deepEqual(introLevelGroups(['O Level Maths', 'O Levels', 'A Level Physics', 'Grade 3', 'Grade 5', 'Grade 7']), ['O Levels', 'A Levels', 'Grade 3–5', 'Grade 7'])
  assert.deepEqual(introLevelGroups(['FSC Part I']), ['FSC (Part I)'])
  assert.deepEqual(introLevelGroups(['Grade 1', 'Grade 2', 'Grade 9', 'Grade 11', 'O Levels', 'Quran']).length, 4, 'at most 4')
  assert.deepEqual(introLevelGroups(['ICS', 'ics', 'I.Com', 'I Com']), ['ICS', 'I.Com'], 'repeats dropped')

  const jobs = [
    { area: 'Gulshan-e-Iqbal', class_level: 'Grade 9–10 - Arts, Grade 10 - Science', budget_min_pkr: 10000, budget_max_pkr: 19999 },
    { area: 'Gulistan-e-Johar', class_level: 'Grade 9 - Science', budget_pkr: 15000 },
    { area: 'North Karachi', class_level: 'Grade 9–10 - Science, O Level Chemistry', budget_pkr: 15000 },
  ]
  const intro = hubIntro('city', 'Karachi', hubFactsFrom(157, jobs, ['Gulshan-e-Iqbal', 'Gulistan-e-Johar', 'North Karachi']))
  assert.equal(
    intro,
    '157 open tuition and teaching jobs in Karachi are listed, covering Grade 9–10 and O Levels in Gulshan-e-Iqbal, Gulistan-e-Johar and North Karachi. Typical monthly pay is around Rs 15,000, and browsing is free and needs no account.',
  )
  assert.equal(intro.split(/(?<=\.)\s+(?=[A-Z0-9])/).length, 2, 'two sentences')
  // The FAQ and description keep their own (ungrouped) list.
  assert.ok(hubFactsFrom(1, jobs).levels.includes('Grade 9–10 - Arts'))
})

// ------------------------------------------------------------------ part D ---

test('D: sideways chip rows open at their left edge with the page padding', () => {
  const city = read('components/tuitionJobs/CityJobsView.tsx')
  assert.match(city, /data-chip-row="" className="-mx-4 flex scroll-px-4 gap-2 overflow-x-auto px-4/)
  const bar = read('app/(site)/browse/tuitions/JobFilterBar.tsx')
  assert.match(bar, /data-chip-row="" className="flex items-center gap-1\.5 overflow-x-auto/)
  assert.match(bar, /useEffect\(\(\) => keepChipRowsAtStart\(\), \[\]\)/)
  // Every sideways row on Browse tuitions and the city pages is a chip row.
  for (const f of ['components/tuitionJobs/CityJobsView.tsx', 'app/(site)/browse/tuitions/JobFilterBar.tsx', 'components/browse/CompactJobList.tsx', 'components/tuitionJobs/TopCityChips.tsx', 'app/(site)/browse/tuitions/BrowseTuitionsView.tsx']) {
    for (const m of read(f).matchAll(/className="([^"]*overflow-x-(?:auto|scroll)[^"]*)"/g)) {
      const at = read(f).indexOf(m[0])
      assert.match(read(f).slice(Math.max(0, at - 40), at), /data-chip-row=""\s*$/, `${f}: ${m[1]}`)
    }
  }
  const core = read('lib/chipRowStart.ts')
  assert.match(core, /scrollLeft = 0/)
  assert.match(core, /'pageshow'/)
  for (const e of ['pointerdown', 'touchstart', 'wheel', 'keydown']) assert.ok(core.includes(`'${e}'`), `a ${e} there makes the row the visitor's`)
})

// ------------------------------------------------------------------ part E ---

const job = (id: string, d: number, school: string | null): JobCardData =>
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
    area: 'Sharqpur',
    teaching_mode: 'Primary Teacher',
    budget_pkr: null,
    budget_min_pkr: 20000,
    budget_max_pkr: null,
    description: 'Invented.',
    created_at: new Date(Date.UTC(2026, 11, 1) + d * 86_400_000).toISOString(),
    is_featured: false,
    parent_id: null,
    posted_by_team: true,
    school_name: school,
  }) as unknown as JobCardData

test('E: the group card leads its place line with the school (Title Case); the fee stays whole', () => {
  const list = [job('9003', 10, 'aspire group of college'), job('9004', 9, null), job('9001', 8, 'Aspire Group of College')]
  const html = render(createElement(CompactJobList, { jobs: list, signedIn: false, showApply: true }))
  const first = html.slice(html.indexOf('data-compact-card'), html.indexOf('data-more-openings'))
  assert.match(first, /data-compact-school=""[^>]*><span class="min-w-0 truncate">Aspire Group of College<\/span>/)
  // School, then place, then mode, in that order on the line.
  const meta = first.slice(first.indexOf('data-compact-meta'))
  assert.ok(meta.indexOf('Aspire Group of College') < meta.indexOf('Sharqpur, Lahore'))
  assert.ok(meta.indexOf('Sharqpur, Lahore') < meta.indexOf('At school'))
  // Its own line on a phone (a block-level flex run), "·" from 640px.
  assert.match(first, /data-compact-school="" class="flex min-w-0 items-center/)
  assert.match(first, /<span aria-hidden="true" class="mx-1 hidden sm:inline">·<\/span><\/span><span class="flex min-w-0 items-center"><span class="min-w-0 truncate">Sharqpur, Lahore/)
  // The fee run is untouched.
  assert.match(first, /data-compact-fee="" class="[^"]*">Rs 20,000\+\/month/)
  // Single cards and the folded openings carry no school line.
  const rest = html.slice(html.indexOf('data-more-openings'))
  assert.ok(!rest.includes('data-compact-school'))
  const single = render(createElement(CompactJobList, { jobs: [job('1', 1, 'LGS')], signedIn: false, showApply: true }))
  assert.ok(!single.includes('data-compact-school'))
})
