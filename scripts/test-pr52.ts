// scripts/test-pr52.ts — PR-52: seasonal themes have TWO button colours (the
// homepage buttons stay different) and every part of a themed button is
// recoloured (no white / light line under it). Default = exactly pre-PR-51.
//
//   npm run test:pr52

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { EVERYDAY_PRESET, PALETTE_TOKENS, THEME_IDS, THEME_PALETTE, buttonHexes, choicePair, everydayIsStart, parseThemeSettings, themeCss } from '../lib/seasonalThemesCore'

const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
const settings = parseThemeSettings(null)

const lum = (hex: string) => {
  const n = hex.replace('#', '')
  const c = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

test('two colours per theme, exactly as the Owner set them', () => {
  const W = THEME_PALETTE.winter
  assert.deepEqual([W.primary.bg, W.primary.fg, W.secondary.bg, W.secondary.fg], ['#151E6B', '#FFFFFF', '#2B6CB0', '#FFFFFF'])
  for (const id of ['ramadan', 'eid_fitr', 'eid_adha'] as const) {
    const p = THEME_PALETTE[id]
    assert.deepEqual([p.primary.bg, p.primary.fg, p.secondary.bg, p.secondary.fg], ['#0F5132', '#FFFFFF', '#F59E0B', '#0A0A0A'], id)
  }
  for (const id of ['pakistan_day', 'independence_day'] as const) {
    const p = THEME_PALETTE[id]
    assert.deepEqual([p.primary.bg, p.primary.fg], ['#01411C', '#FFFFFF'], id)
    assert.deepEqual([p.secondary.bg, p.secondary.fg, p.secondary.border], ['#FFFFFF', '#01411C', '#01411C'], id)
  }
  for (const id of THEME_IDS) {
    const p = THEME_PALETTE[id]
    assert.notEqual(p.primary.bg, p.secondary.bg, `${id}: the two buttons differ`)
    for (const b of [p.primary, p.secondary]) {
      assert.ok(ratio(b.bg, b.fg) >= 4.5, `${id} text`)
      assert.ok(ratio(b.hover, b.hoverFg) >= 4.5, `${id} hover text`)
      assert.ok(ratio(b.ring, '#FFFFFF') >= 3 && ratio(b.ring, '#F8FAFC') >= 3, `${id} focus ring`)
      // The edge is a DARKER shade of the fill (white buttons: their border colour).
      assert.ok(lum(b.edge) < lum(b.bg), `${id} edge darker than the fill`)
      assert.notEqual(b.edge, b.bg)
      // Light fills carry a dark icon tile, dark fills the white glass one.
      assert.equal(b.tile, lum(b.bg) > 0.3 ? 'dark' : 'light', `${id} icon tile readable`)
      for (const hex of buttonHexes(b)) if (hex !== '#FFFFFF') assert.ok(PALETTE_TOKENS[hex], `${hex} is a globals.css token`)
    }
  }
  const globals = read('app/globals.css').toLowerCase()
  for (const [hex, token] of Object.entries(PALETTE_TOKENS)) assert.ok(globals.includes(`${token}: ${hex.toLowerCase()}`), `${token} = ${hex}`)
})

test('the stylesheet: primary on .tm-cta, secondary on .tm-cta-2, every button part themed', () => {
  for (const id of THEME_IDS) {
    const css = themeCss({ active: id, settings, fx: [] })
    const p = THEME_PALETTE[id]
    for (const [k, b] of [['c1', p.primary], ['c2', p.secondary]] as const) {
      assert.ok(css.includes(`--tm-${k}-bg:${b.bg}`), `${id} ${k} fill`)
      assert.ok(css.includes(`--tm-${k}-edge:${b.edge}`), `${id} ${k} edge`)
      assert.ok(css.includes(`--tm-${k}-ring:${b.ring}`), `${id} ${k} ring`)
      assert.ok(css.includes(`--tm-${k}-hover:${b.hover}`), `${id} ${k} hover`)
    }
    assert.match(css, /\.tm-cta\{--tm-b-bg:var\(--tm-c1-bg\)/)
    assert.match(css, /\.tm-cta\.tm-cta-2\{--tm-b-bg:var\(--tm-c2-bg\)/)
    // No accent line, and no background image of any kind over the fill.
    assert.ok(!/accent/.test(css), 'no accent line')
    assert.match(css, /background-image:none!important/)
    assert.ok(!/linear-gradient\(to top/.test(css))
    // Every part: fill, text, border, edge, shadow/glow, hover, pressed, focus, icon tile.
    assert.match(css, /background-color:var\(--tm-b-bg\)!important/)
    assert.match(css, /color:var\(--tm-b-fg\)!important/)
    assert.match(css, /border-color:var\(--tm-b-edge\)!important/)
    assert.match(css, /outline-color:var\(--tm-b-ring\)!important/)
    assert.match(css, /--tm-glow:color-mix\(in srgb,var\(--tm-b-ring\)/)
    assert.match(css, /inset 0 -3px 0 var\(--tm-b-edge\)/)
    assert.match(css, /\.tm-gloss:not\(:disabled\):not\(\[aria-disabled="true"\]\)\{box-shadow:/)
    assert.match(css, /\.tm-gloss:not\(:disabled\):not\(\[aria-disabled="true"\]\):focus-visible\{box-shadow:/)
    assert.match(css, /\.tm-gloss:not\(:disabled\):not\(\[aria-disabled="true"\]\):hover\{box-shadow:/)
    assert.match(css, /:active\{background-color:var\(--tm-b-hover\)!important/)
    assert.match(css, /:hover\{background-color:var\(--tm-b-hover\)!important/)
    assert.match(css, /\.tm-glass-tile\{color:var\(--tm-b-fg\)!important;background:var\(--tm-b-tile-bg\)!important;border-color:var\(--tm-b-tile-line\)!important\}/)
    // The glow never keeps the normal colour: it is the theme's ring.
    assert.ok(!/--color-tm-(navy|green-deep)/.test(css))
  }
})

test('the preview carries both colours of every theme', () => {
  const css = themeCss({ active: null, settings, fx: [] })
  for (const id of THEME_IDS) {
    const p = THEME_PALETTE[id]
    const block = new RegExp(`html\\[data-tm-preview="${id}"\\]:not\\(\\[data-tm-season-off\\]\\)\\{([^}]*)\\}`).exec(css)
    assert.ok(block, id)
    assert.ok(block[1].includes(`--tm-c1-bg:${p.primary.bg}`) && block[1].includes(`--tm-c2-bg:${p.secondary.bg}`), `${id} preview`)
  }
  // PR-53: every theme preview recolours all five buttons; the 'default' (everyday) preview only the two homepage ones.
  assert.match(css, /html\[data-tm-preview\]:not\(\[data-tm-preview="default"\]\):not\(\[data-tm-season-off\]\) \.tm-cta\.tm-cta-2\{/)
})

test('Default (no theme) is exactly the look before PR-51 — PR-53: the everyday pair at its starting value', () => {
  // PR-53: the Default (everyday) row starts as exactly today's homepage pair
  // (green tm-green-deep / navy tm-navy — the page's own classes below).
  assert.equal(settings.everyday.preset, EVERYDAY_PRESET)
  assert.ok(everydayIsStart(settings))
  const start = choicePair(settings.everyday)
  assert.deepEqual([start.primary.bg, start.primary.hover, start.secondary.bg, start.secondary.hover], ['#2E7D4F', '#24633F', '#151E6B', '#0E1450'])
  // With no active theme and the starting pair, nothing live targets the
  // buttons (only the Owner's preview) — the page draws them pixel-identically.
  const css = themeCss({ active: null, settings, fx: [] })
  for (const rule of css.split('\n')) if (/\.tm-cta/.test(rule)) assert.match(rule, /^html\[data-tm-preview(\]|="default"\])/, 'preview-only')
  // No global rule for .tm-cta / .tm-cta-2.
  const globals = read('app/globals.css')
  assert.ok(!/\.tm-cta/.test(globals))
  // The gloss + icon tile styles are byte-identical to before PR-51 (fa23af08).
  const a = globals.indexOf('/* 3. The two big buttons')
  const b = globals.indexOf('/* 5. ')
  assert.equal(createHash('sha256').update(globals.slice(a, b)).digest('hex'), 'f4005f008d66ae8c7f905152af0b28be55f9578e4400959617c324bf739aa2d3')
  // The homepage buttons' classes = pre-PR-51 (fa23af08) + only the theme slot.
  const page = read('app/(site)/page.tsx')
  assert.ok(page.includes("'tm-gloss-green bg-tm-green-deep hover:bg-tm-green-deep-hover focus-visible:outline-tm-green-deep'"))
  assert.ok(page.includes("'tm-gloss-navy bg-tm-navy hover:bg-tm-navy-hover focus-visible:outline-tm-navy'"))
  assert.ok(
    page.includes(
      'className={`tm-gloss ${themeSlot} group flex items-center gap-4 rounded-2xl p-5 text-left text-white focus-visible:outline-2 focus-visible:outline-offset-2 sm:gap-5 sm:p-6 ${surface}`}',
    ),
  )
  // Find Tuitions / Jobs (navy) is the secondary; Find Tutors / Teachers the primary.
  assert.ok(page.includes("const themeSlot = tone === 'navy' ? 'tm-cta tm-cta-2' : 'tm-cta'"))
  assert.match(page, /label="Find Tutors \/ Teachers"\s+tone="green"/)
  assert.match(page, /label="Find Tuitions \/ Jobs"\s+tone="navy"/)
  // Join free, Apply, Post a tuition stay primary.
  for (const f of ['components/AuthCTA.tsx', 'components/JobCard.tsx', 'app/(site)/tuitions/[city]/[slug]/ApplyPanel.tsx', 'app/(site)/parent/dashboard/jobs/page.tsx']) {
    const src = read(f)
    assert.match(src, /\btm-cta\b/, f)
    assert.ok(!/tm-cta-2/.test(src), `${f} primary`)
  }
})
