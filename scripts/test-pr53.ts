// scripts/test-pr53.ts — PR-53: Seasonal themes on their own Owner-only page,
// real dates in the date boxes (rolled forward every year), "Off until dates
// are set" with the switch disabled, a button-colour picker for every theme
// (presets + custom, text / edge / hover / ring made automatically, refusals),
// and the Owner's Default (everyday) pair for the two homepage buttons —
// starting as exactly today's look.
//
//   npm run test:pr53

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { OWNER_ONLY_SCREENS, SCREEN_ACCESS, screenOpenFor, type AdminRole } from '../lib/adminAccessCore'
import { NAV_GROUPS as ADMIN_NAV } from '../lib/adminNav'
import {
  BUTTON_PRESETS,
  DEFAULT_PRESET,
  HARD_TO_READ,
  PRESET_LABEL,
  PRESET_PAIR,
  THEME_IDS,
  THEME_PALETTE,
  TOO_SIMILAR,
  activeTheme,
  choicePair,
  choiceProblem,
  contrastRatio,
  defaultThemeSettings,
  deriveButton,
  everydayIsStart,
  luminance,
  normaliseWindow,
  pairProblem,
  parseButtonChoice,
  parseThemeSettings,
  presetChoice,
  serialiseThemeSettings,
  shownWindow,
  themeCss,
  themeStatus,
  type ThemeSettings,
} from '../lib/seasonalThemesCore'

const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
const code = (p: string) => read(p).replace(/^\s*\/\/.*$/gm, '')
/** A Pakistan-time instant. */
const pkt = (y: number, mo: number, d: number, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h, mi) - 5 * 3_600_000
const LIVE = 'html:not([data-tm-season-off]):not([data-tm-preview])'

test('own page and menu item, Owner only (page, routes, database), every change audited', () => {
  // Sidebar: Marketplace, right after "Tutor onboarding"; no separate Settings group.
  const market = ADMIN_NAV.find((g) => g.title === 'Marketplace')
  assert.ok(market)
  const i = market.items.findIndex((x) => x.href === '/admin/settings/tutor-onboarding')
  assert.equal(market.items[i + 1]?.href, '/admin/settings/seasonal-themes')
  assert.equal(market.items[i + 1]?.label, 'Seasonal themes')
  assert.equal(market.items[i + 1]?.screen, 'seasonalThemes')
  assert.ok(!ADMIN_NAV.some((g) => /^settings$/i.test(g.title)))
  // Strictly the single Owner — the Project Managers too are refused.
  assert.ok(OWNER_ONLY_SCREENS.has('seasonalThemes'))
  const roles: AdminRole[] = ['partner', 'admin', 'supervisor', 'operations', 'tuitions_staff', 'backend_support']
  assert.equal(screenOpenFor('owner', 'seasonalThemes', SCREEN_ACCESS.seasonalThemes), true)
  for (const r of roles) assert.equal(screenOpenFor(r, 'seasonalThemes', SCREEN_ACCESS.seasonalThemes), false, r)
  const page = read('app/admin/settings/seasonal-themes/page.tsx')
  assert.match(page, /await requireOwnerOnly\(\)/)
  for (const f of ['app/api/admin/settings/seasonal-themes/route.ts', 'app/api/admin/settings/seasonal-themes/preview/route.ts']) {
    const r = code(f)
    assert.match(r, /SCREEN_ACCESS\.seasonalThemes/, f)
    assert.ok(!/SCREEN_ACCESS\.tuitionSettings/.test(r), f)
  }
  assert.match(code('app/api/admin/settings/seasonal-themes/route.ts'), /refuseUnlessOwner/)
  // The Tuition postings page keeps only a small link.
  const tp = read('app/admin/settings/tuitions/page.tsx')
  assert.ok(!/SeasonalThemesForm/.test(tp))
  assert.match(tp, /Seasonal themes moved →/)
  assert.match(tp, /href="\/admin\/settings\/seasonal-themes"/)
  // Database: everything stays in the one 'seasonal.themes' row that migration 268 guards.
  const setting = code('lib/seasonalThemesSetting.ts')
  assert.equal((setting.match(/adminRole !== 'owner'/g) ?? []).length, 2, 'both save paths Owner only')
  assert.equal((setting.match(/action: 'settings\.seasonal_theme'/g) ?? []).length, 2, 'both save paths audited')
  assert.match(setting, /changed\.push\('buttons'\)/)
  assert.match(setting, /changed\.push\('repeat'\)/)
  assert.match(setting, /theme: 'default', changed: \['buttons'\]/)
  const mig = read('supabase/migrations/268_pr51_call_remarks_seasonal_themes.sql')
  assert.match(mig, /seasonal\.themes/)
  // No new setting key (so no new policy is needed) and no production row written.
  assert.ok(!/['"]seasonal\.(everyday|buttons)/.test(read('lib/seasonalThemesCore.ts') + setting))
})

test('real dates in the boxes, rolled forward every year', () => {
  const s = defaultThemeSettings()
  // Winter: the current window on 1 Jan 2027, the next one after it ends.
  assert.deepEqual(shownWindow('winter', s.winter, pkt(2027, 1, 1, 12)), { start: '2026-12-15T00:00', end: '2027-01-02T23:59' })
  assert.deepEqual(shownWindow('winter', s.winter, pkt(2027, 1, 3, 0, 0)), { start: '2027-12-15T00:00', end: '2028-01-02T23:59' })
  assert.deepEqual(shownWindow('winter', s.winter, pkt(2027, 12, 20)), { start: '2027-12-15T00:00', end: '2028-01-02T23:59' })
  assert.deepEqual(shownWindow('pakistan_day', s.pakistan_day, pkt(2027, 1, 1)), { start: '2027-03-23T00:00', end: '2027-03-23T23:59' })
  assert.deepEqual(shownWindow('pakistan_day', s.pakistan_day, pkt(2027, 3, 24)), { start: '2028-03-23T00:00', end: '2028-03-23T23:59' })
  assert.deepEqual(shownWindow('independence_day', s.independence_day, pkt(2027, 1, 1)), { start: '2027-08-01T00:00', end: '2027-08-14T23:59' })
  for (const id of ['winter', 'pakistan_day', 'independence_day'] as const) assert.equal(s[id].repeat, true, `${id} repeats`)
  // The form's boxes are filled from these (never an empty placeholder).
  const form = read('app/admin/settings/seasonal-themes/SeasonalThemesForm.tsx')
  assert.match(form, /const shown = shownWindow\(id, initial, nowMs\)/)
  assert.match(form, /useState\(shown\?\.start \?\? ''\)/)
  assert.match(form, /Repeats every year/)
  // A repeating Owner window rolls forward; a one-off does not.
  const w = { start: '2027-02-10T18:00', end: '2027-02-12T23:59' }
  const rep: ThemeSettings = { ...s, ramadan: { ...s.ramadan, window: w, repeat: true } }
  const once: ThemeSettings = { ...s, ramadan: { ...s.ramadan, window: w, repeat: false } }
  assert.equal(activeTheme(rep, pkt(2028, 2, 11)), 'ramadan')
  assert.equal(activeTheme(once, pkt(2028, 2, 11)), null)
  assert.equal(activeTheme(once, pkt(2027, 2, 11)), 'ramadan')
  assert.deepEqual(shownWindow('ramadan', rep.ramadan, pkt(2027, 3, 1)), { start: '2028-02-10T18:00', end: '2028-02-12T23:59' })
  // A window saved before PR-53 (no tick) stays a one-off.
  const old = parseThemeSettings(JSON.stringify({ v: 1, themes: { ramadan: { on: true, window: w } } }))
  assert.equal(old.ramadan.repeat, false)
  // Saving the usual dates with the tick = "the default dates" (stored null).
  assert.deepEqual(normaliseWindow('winter', { start: '2027-12-15T00:00', end: '2028-01-02T23:59' }, true), { window: null, repeat: true })
  assert.deepEqual(normaliseWindow('winter', { start: '2027-12-20T00:00', end: '2028-01-02T23:59' }, true).window, { start: '2027-12-20T00:00', end: '2028-01-02T23:59' })
})

test('status: Active now / Scheduled / Off / Off until dates are set; the switch waits for dates', () => {
  const s = defaultThemeSettings()
  const now = pkt(2027, 1, 1, 12)
  const act = activeTheme(s, now)
  assert.equal(themeStatus('winter', s.winter, act, now).text, 'Active now')
  assert.equal(themeStatus('pakistan_day', s.pakistan_day, act, now).text, 'Scheduled: 23 Mar 2027 00:00 – 23 Mar 2027 23:59, every year')
  assert.equal(themeStatus('independence_day', { ...s.independence_day, on: false }, act, now).text, 'Off')
  for (const id of ['ramadan', 'eid_fitr', 'eid_adha'] as const) {
    assert.equal(themeStatus(id, s[id], act, now).text, 'Off until dates are set', id)
    assert.equal(shownWindow(id, s[id], now), null, `${id}: empty boxes until the Owner enters dates`)
  }
  const form = read('app/admin/settings/seasonal-themes/SeasonalThemesForm.tsx')
  assert.match(form, /disabled=\{busy \|\| !hasDates\}/)
  assert.match(form, /const hasDates = \(!!start && !!end\) \|\| \(!typed && !!yearlyDefault\)/)
  // The server refuses switching a dateless theme too.
  assert.match(code('lib/seasonalThemesSetting.ts'), /!input\.window && !DEFAULT_YEARLY\[id\] && input\.on !== from\.on/)
})

test('presets and custom colours; text, edge, hover, ring and tile made automatically', () => {
  assert.deepEqual([...BUTTON_PRESETS].slice(0, 4), ['red_black', 'navy_icy', 'green_gold', 'pakistan'])
  assert.equal(PRESET_LABEL.red_black, 'Brand Red & Black')
  assert.equal(PRESET_LABEL.navy_icy, 'Navy & Icy blue')
  assert.equal(PRESET_LABEL.green_gold, 'Green & Gold')
  assert.equal(PRESET_LABEL.pakistan, 'Pakistan green & White')
  const pairs = (id: keyof typeof PRESET_PAIR) => [PRESET_PAIR[id].primary.bg, PRESET_PAIR[id].secondary.bg]
  assert.deepEqual(pairs('red_black'), ['#C20202', '#0A0A0A'])
  assert.deepEqual(pairs('navy_icy'), ['#151E6B', '#2B6CB0'])
  assert.deepEqual(pairs('green_gold'), ['#0F5132', '#F59E0B'])
  assert.deepEqual(pairs('pakistan'), ['#01411C', '#FFFFFF'])
  assert.equal(PRESET_PAIR.pakistan.secondary.border, '#01411C', 'white with a green border')
  for (const p of BUTTON_PRESETS) assert.equal(pairProblem(PRESET_PAIR[p]), null, p)
  // Custom: dark fill → white text; light fill → dark #0A0A0A text.
  const dark = deriveButton('#123456')
  const light = deriveButton('#ffd400')
  assert.equal(dark.fg, '#FFFFFF')
  assert.equal(light.fg, '#0A0A0A')
  assert.equal(light.bg, '#FFD400', 'hex normalised')
  for (const b of [dark, light, deriveButton('#FFFFFF'), deriveButton('#C0392B'), deriveButton('#7FDBFF')]) {
    assert.ok(luminance(b.edge) < luminance(b.bg), `${b.bg} edge darker`)
    assert.ok(contrastRatio(b.fg, b.bg) >= 4.5 || pairProblem({ primary: b, secondary: dark }) === HARD_TO_READ, `${b.bg} text`)
    assert.ok(contrastRatio(b.ring, '#FFFFFF') >= 3 && contrastRatio(b.ring, '#F8FAFC') >= 3, `${b.bg} ring shows on the page`)
    assert.notEqual(b.hover, b.bg, `${b.bg} hover shade`)
    assert.equal(b.tile, luminance(b.bg) > 0.3 ? 'dark' : 'light')
  }
  assert.ok(luminance(dark.hover) < luminance(dark.bg), 'dark fill: hover darker')
  // A white custom fill gets a border (it must show on a white page).
  assert.ok(deriveButton('#FFFFFF').border)
  assert.equal(deriveButton('#123456').border, null)
  // No light lines: the stylesheet never draws a background image or accent line.
  const css = themeCss({ active: 'winter', settings: { ...defaultThemeSettings(), winter: { ...defaultThemeSettings().winter, buttons: { preset: 'custom', c1: '#123456', c2: '#FFD400' } } }, fx: [] })
  assert.match(css, /--tm-c1-bg:#123456/)
  assert.match(css, /--tm-c2-fg:#0A0A0A/)
  assert.ok(!/accent|linear-gradient\(to top/.test(css))
  // A custom choice round-trips; a preset stores its fills.
  assert.deepEqual(parseButtonChoice({ preset: 'custom', c1: '#123456', c2: 'ffd400' }), { preset: 'custom', c1: '#123456', c2: '#FFD400' })
  assert.deepEqual(presetChoice('red_black'), { preset: 'red_black', c1: '#C20202', c2: '#0A0A0A' })
})

test('refusals: hard to read, too similar — with the plain messages', () => {
  assert.equal(HARD_TO_READ, 'These colours are hard to read. Please pick darker or lighter ones.')
  assert.equal(TOO_SIMILAR, 'The two buttons need different colours.')
  // #777777: neither white nor dark text reaches 4.5:1.
  assert.equal(choiceProblem({ preset: 'custom', c1: '#777777', c2: '#151E6B' }), HARD_TO_READ)
  assert.equal(choiceProblem({ preset: 'custom', c1: '#151E6B', c2: '#161F6C' }), TOO_SIMILAR)
  assert.equal(choiceProblem({ preset: 'custom', c1: '#2E7D4F', c2: '#2F7E50' }), TOO_SIMILAR)
  assert.equal(choiceProblem({ preset: 'custom', c1: '#123456', c2: '#FFD400' }), null)
  assert.ok(choiceProblem({ preset: 'custom', c1: 'blue', c2: '#FFD400' }))
  assert.ok(choiceProblem({ preset: 'nope', c1: '#123456', c2: '#FFD400' }))
  // A refused pair stored by hand is ignored (the starting colours stay).
  const s = parseThemeSettings(JSON.stringify({ v: 2, themes: { winter: { on: true, buttons: { preset: 'custom', c1: '#777777', c2: '#151E6B' } } }, everyday: { preset: 'custom', c1: '#151E6B', c2: '#161F6C' } }))
  assert.equal(s.winter.buttons.preset, 'navy_icy')
  assert.ok(everydayIsStart(s))
  // Both save paths and the preview refuse through the same rule.
  assert.match(code('lib/seasonalThemesSetting.ts'), /choiceProblem\(input\.buttons\)/)
  assert.match(code('lib/seasonalThemesSetting.ts'), /choiceProblem\(input\)/)
  assert.match(code('app/api/admin/settings/seasonal-themes/preview/route.ts'), /choiceProblem\(buttons\)/)
})

test('nothing changes on deploy: each theme starts at its PR-52 colours, Default at today’s homepage pair', () => {
  const s = parseThemeSettings(null)
  for (const id of THEME_IDS) {
    assert.equal(s[id].buttons.preset, DEFAULT_PRESET[id])
    assert.deepEqual(choicePair(s[id].buttons), { primary: THEME_PALETTE[id].primary, secondary: THEME_PALETTE[id].secondary }, id)
  }
  assert.ok(everydayIsStart(s))
  // A row saved before PR-53 (v1, no buttons, no everyday) reads the same.
  const v1 = parseThemeSettings(JSON.stringify({ v: 1, themes: { winter: { on: true, window: null, strip: { on: true, text: 'Hello', icon: 'star' }, effects: {} } } }))
  assert.equal(v1.winter.buttons.preset, 'navy_icy')
  assert.ok(everydayIsStart(v1))
  // The stylesheet with no active theme: no live rule at all (the page's own classes).
  const none = themeCss({ active: null, settings: s, fx: [] })
  assert.ok(!none.includes(`${LIVE}{`))
  assert.ok(!none.includes(`${LIVE} .tm-cta`))
  // The Winter stylesheet is exactly PR-52's (same colours).
  const w = themeCss({ active: 'winter', settings: s, fx: ['snow'] })
  assert.match(w, /html:not\(\[data-tm-season-off\]\):not\(\[data-tm-preview\]\)\{--tm-theme:winter;--tm-fx:snow;--tm-c1-bg:#151E6B;/)
  // Round trip with the new fields.
  const changed: ThemeSettings = { ...s, everyday: presetChoice('red_black'), winter: { ...s.winter, buttons: { preset: 'custom', c1: '#123456', c2: '#FFD400' } } }
  assert.deepEqual(parseThemeSettings(serialiseThemeSettings(changed)), changed)
})

test('Default (everyday): only the two homepage buttons; a theme overrides it during its dates', () => {
  const s: ThemeSettings = { ...defaultThemeSettings(), everyday: presetChoice('red_black') }
  // No theme → the everyday pair, homepage buttons only (.tm-cta.tm-gloss).
  const css = themeCss({ active: null, settings: s, fx: [] })
  assert.ok(css.includes(`${LIVE}{--tm-c1-bg:#C20202;`))
  assert.ok(css.includes(`${LIVE} .tm-cta.tm-gloss{`))
  assert.ok(css.includes(`${LIVE} .tm-cta.tm-gloss.tm-cta-2{`))
  assert.ok(!css.includes(`${LIVE} .tm-cta{`), 'Join free, Apply, Post a tuition untouched')
  assert.ok(!/--tm-fx/.test(css.split('\n').filter((l) => l.startsWith(LIVE)).join('\n')), 'no effects')
  // A theme wins during its dates, then the site returns to the everyday pair.
  const during = themeCss({ active: activeTheme(s, pkt(2027, 1, 1, 12)), settings: s, fx: [] })
  assert.match(during, /--tm-theme:winter;--tm-fx:none;--tm-c1-bg:#151E6B/)
  assert.ok(!during.includes(`${LIVE}{--tm-c1-bg:#C20202`))
  assert.ok(!during.includes(`${LIVE} .tm-cta.tm-gloss{`), "the everyday homepage-only block is not written")
  assert.equal(activeTheme(s, pkt(2027, 1, 3, 0, 0)), null)
  // The homepage buttons carry the classes the everyday rules target.
  const page = read('app/(site)/page.tsx')
  assert.match(page, /className=\{`tm-gloss \$\{themeSlot\}/)
  assert.ok(!/tm-gloss/.test(read('components/AuthCTA.tsx') + read('components/JobCard.tsx')))
  // The Owner's preview of the everyday pair: homepage buttons only; theme previews leave it alone.
  assert.match(css, /html\[data-tm-preview="default"\]:not\(\[data-tm-season-off\]\) \.tm-cta\.tm-gloss\{/)
  assert.match(css, /html\[data-tm-preview\]:not\(\[data-tm-preview="default"\]\):not\(\[data-tm-season-off\]\) \.tm-cta\{/)
})

test('preview: the chosen (unsaved) pair, Owner session only', () => {
  const p = code('app/api/admin/settings/seasonal-themes/preview/route.ts')
  assert.match(p, /refuseUnlessOwner/)
  assert.match(p, /httpOnly: true/, 'the pair cookie is read only by the Owner-only GET')
  assert.match(p, /previewPairCss\(theme, pair\)/)
  assert.match(p, /isPreviewId\(theme\)/)
  assert.match(p, /'settings\.seasonal_theme_preview'/)
  // Anyone else: 403 and both cookies cleared.
  assert.match(p, /res\.cookies\.set\(PAIR_COOKIE, '', \{ path: '\/', maxAge: 0 \}\)/)
  const form = read('app/admin/settings/seasonal-themes/SeasonalThemesForm.tsx')
  assert.match(form, /JSON\.stringify\(\{ theme, buttons \}\)/)
  // The head script accepts the 'default' id (a-z and _).
  assert.match(read('lib/seasonalThemesCore.ts'), /\[a-z_\]\{3,24\}/)
})

test('revalidation after save: no page HTML carries the colours; the stylesheet refreshes within minutes', () => {
  // The colours come only from the linked head stylesheet — cached pages never change.
  assert.match(read('app/layout.tsx'), /<link rel="stylesheet" href="\/api\/seasonal\/theme" \/>/)
  const route = read('app/api/seasonal/theme/route.ts')
  assert.match(route, /CACHE_PUBLIC_SWITCH/)
  assert.ok(!/export const revalidate/.test(route), 'API routes stay dynamic (PR-28)')
  assert.match(read('lib/publicCacheCore.ts'), /CACHE_PUBLIC_SWITCH = 'public, max-age=60, s-maxage=300/)
  // A save clears the server's memo at once (60 s on other servers).
  const setting = code('lib/seasonalThemesSetting.ts')
  assert.ok((setting.match(/invalidateMemoTag\(TAG\)/g) ?? []).length >= 4)
  assert.match(setting, /revalidate: 60/)
  assert.match(read('app/admin/settings/seasonal-themes/SeasonalThemesForm.tsx'), /within about 7 minutes/)
  // No first-load JavaScript was added: the public gate is unchanged in size class.
  const gate = read('components/snow/HolidaySnowGate.tsx')
  assert.ok(!/seasonalThemesCore|PRESET|deriveButton/.test(gate))
})
