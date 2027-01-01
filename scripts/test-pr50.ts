// scripts/test-pr50.ts — npm run test:pr50
//
// PR-50 (owner, 1 Jan 2027): light New Year fireworks mixed with the holiday
// snow — small soft bursts every 4–5 s, 20–30 sparks, gone in ~1.5 s, gold /
// mint / brand red / white, semi-transparent; until 2 Jan 2027 23:59 PKT (code
// end date); an Owner-only "Holiday fireworks" switch (default On in code, no
// row written, audited); the snow's screens plus /account/documents excluded;
// off for reduced motion / Save-Data; the snow's lazy gate, chunk and loop.
// Pure logic + source scans + a render; no database.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime'

import {
  BURST_EVERY_MAX_S,
  BURST_EVERY_MIN_S,
  FIREWORKS_END_MS,
  FIREWORKS_KEY,
  SPARKS_MAX,
  SPARKS_MIN,
  SPARK_COLOURS,
  SPARK_LIFE_S,
  SPARK_MAX_OPACITY,
  fireworksExcludedPath,
  fireworksMayRun,
  isFireworksTime,
  makeBurst,
  nextBurstIn,
  parseFireworks,
  sparkOpacity,
} from '../lib/holidayFireworksCore'
import { snowExcludedPath, isSnowSeason } from '../lib/holidaySnowCore'
import { BRAND } from '../lib/brand'
import HolidaySnowGate from '../components/snow/HolidaySnowGate'
import { seasonalModes } from '../components/snow/holidaySnowEngine'

const read = (f: string) => readFileSync(f, 'utf8')
const code = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const pkt = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) => Date.UTC(y, mo - 1, d, h - 5, mi, s)
const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} }
let seed = 7
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)

test('end date: on until 2 Jan 2027 23:59:59 PKT, off from 3 Jan 00:00 PKT and forever after', () => {
  assert.equal(FIREWORKS_END_MS, pkt(2027, 1, 3, 0, 0, 0))
  assert.equal(isFireworksTime(pkt(2027, 1, 1, 0, 5)), true, 'deploy day')
  assert.equal(isFireworksTime(pkt(2027, 1, 2, 23, 59, 0)), true, '2 Jan 23:59')
  assert.equal(isFireworksTime(pkt(2027, 1, 2, 23, 59, 59)), true)
  assert.equal(isFireworksTime(pkt(2027, 1, 3, 0, 0, 0)), false)
  assert.equal(isFireworksTime(pkt(2027, 12, 31, 23)), false, 'not next New Year — a one-off end date')
  assert.equal(isFireworksTime(pkt(2028, 1, 1)), false)
  // 2 Jan 18:59 UTC is still 2 Jan 23:59 in Pakistan; 19:00 UTC is 3 Jan.
  assert.equal(isFireworksTime(Date.UTC(2027, 0, 2, 18, 59, 59)), true)
  assert.equal(isFireworksTime(Date.UTC(2027, 0, 2, 19, 0, 0)), false)
  // The snow keeps its own yearly window.
  assert.equal(isSnowSeason(pkt(2027, 12, 20)), true)
  // The public answer and the engine both check the end date.
  // PR-51: the theme rule decides (the Winter theme's fireworks pass the end date).
  assert.match(read('lib/seasonalThemesCore.ts'), /e === 'fireworks' && winter\.fireworksOn && isFireworksTime\(nowMs\)/)
  assert.match(code('components/snow/holidaySnowEngine.ts'), /if \(!isFireworksTime\(Date\.now\(\)\)\) return/)
})

test('excluded routes: the snow’s screens plus /account/documents and the payment result pages', () => {
  for (const p of ['/', '/browse/tuitions', '/tuition-jobs/lahore', '/tuitions/lahore/x', '/tutor/dashboard', '/parent/dashboard', '/blog/x', '/membership-plans', '/tutors/lahore']) {
    assert.equal(fireworksExcludedPath(p), false, p)
  }
  const out = [
    '/admin', '/admin/settings/tuitions', '/login', '/register', '/forgot-password', '/verify-phone', '/verify-email',
    '/account/password', '/tutor/login', '/tutor/register', '/tutor/verify', '/parent/login', '/parent/verify',
    '/tutor/onboarding', '/tutor/onboarding/step', '/tutor/complete-profile', '/pay/choose', '/pay/manual/TM-1',
    '/pay/return', '/paypro', '/paypro/uis', '/account/documents', '/account/documents/', '/auth/callback',
  ]
  for (const p of out) assert.equal(fireworksExcludedPath(p), true, p)
  // Every screen the snow skips, the fireworks skip too.
  for (const p of out) if (snowExcludedPath(p)) assert.equal(fireworksExcludedPath(p), true, p)
  assert.equal(snowExcludedPath('/account/documents'), false, 'the snow is unchanged')
  assert.equal(fireworksExcludedPath('/account/documentsx'), false, 'a prefix is a whole path segment')
  // Mounted only in the public chrome; never in the admin shell.
  assert.match(read('components/SiteChrome.tsx'), /<HolidaySnowGate \/>/)
  assert.ok(!/Fireworks|HolidaySnow/.test(read('app/admin/layout.tsx')))
})

test('reduced motion and Save-Data: nothing runs', () => {
  const base = { pathname: '/', nowMs: pkt(2027, 1, 1, 12), reducedMotion: false, saveData: false }
  assert.equal(fireworksMayRun(base), true)
  assert.equal(fireworksMayRun({ ...base, reducedMotion: true }), false)
  assert.equal(fireworksMayRun({ ...base, saveData: true }), false)
  assert.equal(fireworksMayRun({ ...base, pathname: '/login' }), false)
  assert.equal(fireworksMayRun({ ...base, pathname: '/account/documents' }), false)
  assert.equal(fireworksMayRun({ ...base, nowMs: pkt(2027, 1, 3) }), false)
  const gate = code('components/snow/HolidaySnowGate.tsx')
  assert.match(gate, /prefers-reduced-motion: reduce/)
  assert.match(gate, /saveData/)
  // The gate's browser check is the snow's; the fireworks' own rules run in the
  // lazy engine on every path it is handed.
  assert.match(code('components/snow/holidaySnowEngine.ts'), /fireworksMayRun\(\{ pathname: input\.pathname/)
  const x = { sparkle: false, bunting: false }
  const on = { snow: true, fireworks: true, ...x }
  const now = pkt(2027, 1, 1, 12)
  assert.deepEqual(seasonalModes({ ...on, pathname: '/' }, now), on)
  assert.deepEqual(seasonalModes({ ...on, pathname: '/account/documents' }, now), { snow: true, fireworks: false, ...x }, 'snow stays, fireworks skip the page')
  assert.deepEqual(seasonalModes({ ...on, pathname: '/' }, pkt(2027, 1, 3)), { snow: true, fireworks: false, ...x }, 'past the end date')
  assert.deepEqual(seasonalModes({ snow: true, fireworks: false, ...x, pathname: '/' }, now), { snow: true, fireworks: false, ...x }, 'Owner switch off')
  assert.deepEqual(seasonalModes({ snow: false, fireworks: true, ...x, pathname: '/browse/tuitions' }, now), { snow: false, fireworks: true, ...x })
})

test('the gate may use the snow check: fireworks time sits inside the snow season, their screens inside the snow’s', () => {
  for (let t = pkt(2027, 1, 1); t < FIREWORKS_END_MS; t += 15 * 60_000) assert.equal(isSnowSeason(t), true, new Date(t).toISOString())
  for (const p of ['/', '/login', '/admin', '/pay/choose', '/account/documents', '/tutor/onboarding', '/browse/tuitions', '/paypro'])
    if (snowExcludedPath(p)) assert.equal(fireworksExcludedPath(p), true, p)
  assert.match(read('lib/holidayFireworksCore.ts'), /snowExcludedPath\(pathname\)\) return true/, 'built on the snow list')
})

test('switch off = nothing loads: Owner only, default On in code, audited, no row written', () => {
  assert.equal(FIREWORKS_KEY, 'seasonal.fireworks')
  assert.equal(parseFireworks(null), true, 'no row = On')
  assert.equal(parseFireworks('off'), false)
  assert.equal(parseFireworks(' OFF '), false)
  assert.equal(parseFireworks('on'), true)
  const setting = read('lib/holidayFireworksSetting.ts')
  assert.match(setting, /adminRole !== 'owner'/)
  assert.match(setting, /action: 'settings\.holiday_fireworks'/)
  const route = read('app/api/admin/settings/holiday-fireworks/route.ts')
  assert.match(route, /refuseUnlessOwner/)
  assert.match(route, /SCREEN_ACCESS\.tuitionSettings/)
  assert.ok(!/export const revalidate/.test(route))
  const page = read('app/admin/settings/seasonal-themes/page.tsx') // PR-53: its own page
  assert.match(page, /await requireOwnerOnly\(\)/)
  assert.match(page, /loadFireworksOn\(\)/)
  // PR-51: the section is "Seasonal themes"; the two switches sit in the Winter card.
  const form = read('app/admin/settings/seasonal-themes/SeasonalThemesForm.tsx')
  assert.match(form, /Seasonal themes/)
  assert.match(form, /label="Holiday snowfall"/)
  assert.match(form, /label="Holiday fireworks"/)
  assert.match(form, /\/api\/admin\/settings\/holiday-fireworks/)
  const mig = read('supabase/migrations/267_pr50_holiday_fireworks.sql')
  assert.ok(!/insert into public\.app_settings/i.test(mig), 'no setting row is written — the default is in code')
  assert.equal((mig.match(/as restrictive/g) ?? []).length, 3)
  assert.ok(!/\bbegin\b|\bcommit\b/i.test(mig.replace(/--.*$/gm, '')))
  // Off → the public answer is no; both off → the gate never imports the chunk.
  const api = read('app/api/seasonal/route.ts')
  assert.match(api, /loadSeasonNow\(/)
  assert.match(read('lib/seasonalThemesSetting.ts'), /active === 'winter' \? await Promise\.all\(\[loadSnowfallOn\(\), loadFireworksOn\(\)\]\)/)
  assert.match(api, /CACHE_PUBLIC_SWITCH/)
  assert.ok(!/export const revalidate/.test(api))
  const gate = code('components/snow/HolidaySnowGate.tsx')
  // PR-51: the stylesheet's --tm-fx names the effects; nothing named → no import.
  assert.match(gate, /v\.includes\('fireworks'\)/, 'only a named effect turns them on')
  assert.match(gate, /\? a : null/)
  assert.match(gate, /if \(yes\) start\(yes\)/, 'no effects → no import')
  assert.ok(gate.indexOf('quiet() || seasonExcludedPath(pathname)') < gate.indexOf("--tm-fx"), 'the browser rules come first')
  assert.match(code('components/snow/holidaySnowEngine.ts'), /if \(raf \|\| doc\.hidden \|\| !animated\(\)\) return/, 'nothing to show → no loop')
})

test('lazy: the same gate, request and chunk as the snow; nothing in the server HTML', () => {
  const gate = code('components/snow/HolidaySnowGate.tsx')
  assert.ok(!/^import .*holidaySnowEngine/m.test(gate))
  assert.ok(!/holidayFireworksSetting|holidaySnowEngine/.test(read('components/SiteChrome.tsx')))
  assert.match(gate, /requestIdleCallback/)
  assert.match(gate, /document\.readyState === 'complete'/)
  assert.ok(!/fetch\('\/api\/seasonal'\)/.test(gate), 'PR-51: no request — the theme stylesheet carries the answer')
  assert.equal((gate.match(/fetch\(/g) ?? []).length, 1, 'only the Owner preview asks')
  assert.equal(renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router as never }, createElement(HolidaySnowGate))), '')
  // No change to first-load JavaScript: nothing of the fireworks is imported by
  // the gate (it is in the lazy chunk only); the core has no server code.
  assert.ok(!/holidayFireworks/.test(gate), 'the gate imports no fireworks code')
  assert.ok(!/server-only|supabase/.test(read('lib/holidayFireworksCore.ts')))
})

test('one layer, one loop; transform/opacity only; capped; under everything', () => {
  const engine = code('components/snow/holidaySnowEngine.ts')
  assert.equal((engine.match(/requestAnimationFrame\(tick\)/g) ?? []).length, 2, 'one loop (start + next frame)')
  assert.equal((engine.match(/createElement\('div'\)/g) ?? []).length, 2, 'one animated layer + the static PR-51 bunting')
  assert.match(engine, /frameMs = 1000 \/ SNOW_FPS/)
  assert.match(engine, /pointerEvents: 'none'/)
  assert.match(engine, /zIndex: String\(SNOW_Z_INDEX\)/)
  assert.match(engine, /visibilitychange/)
  assert.ok(!/style\.(top|left|marginTop|marginLeft)\s*=/.test(engine), 'no layout animation')
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(engine), 'no raw hex in components/')
  assert.ok(!/Audio|\.play\(/.test(engine), 'no sound')
  // The deck (z-40), dock (z-40) and dialogs sit above the layer (z-index 5).
  assert.match(read('components/tutor/deck/TuitionDeck.tsx'), /fixed inset-0 z-40/)
})

test('bursts: 4–5 s apart, 20–30 sparks in the upper half, gone in 1.5 s, the brand colours, semi-transparent', () => {
  assert.deepEqual([BURST_EVERY_MIN_S, BURST_EVERY_MAX_S], [4, 5])
  for (let i = 0; i < 200; i++) {
    const gap = nextBurstIn(rand)
    assert.ok(gap >= 4 && gap <= 5)
    const b = makeBurst(rand, 360, 740)
    assert.ok(b.length >= SPARKS_MIN && b.length <= SPARKS_MAX && SPARKS_MIN === 20 && SPARKS_MAX === 30)
    assert.ok(b[0].cy <= 740 / 2, 'upper half')
    assert.ok(b[0].cx > 0 && b[0].cx < 360)
    for (const s of b) assert.ok(s.size <= 4, 'tiny')
  }
  assert.equal(SPARK_LIFE_S, 1.5)
  assert.equal(sparkOpacity(0), 0)
  assert.equal(sparkOpacity(1.5), 0)
  assert.equal(sparkOpacity(2), 0)
  for (let t = 0.01; t < 1.5; t += 0.05) assert.ok(sparkOpacity(t) <= SPARK_MAX_OPACITY && sparkOpacity(t) > 0)
  assert.ok(SPARK_MAX_OPACITY < 1, 'semi-transparent')
  const hex = (rgb: string) => '#' + rgb.match(/\d+/g)!.map((n) => Number(n).toString(16).padStart(2, '0')).join('').toUpperCase()
  assert.deepEqual(SPARK_COLOURS.map(hex), [BRAND.gold, BRAND.mint, BRAND.red, '#FFFFFF'])
  assert.deepEqual([BRAND.gold, BRAND.mint, BRAND.red], ['#F59E0B', '#9AE899', '#C20202'])
})
