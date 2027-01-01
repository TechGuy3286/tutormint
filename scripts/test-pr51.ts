// scripts/test-pr51.ts — npm run test:pr51
//
// PR-51 (owner, 1 Jan 2027): the "Reached them?" pop-up after Call for every
// member staff follow up (unpaid, paid and Not interested tutors, parents) with
// optional remarks; a desktop Call that never opens tel:; Owner-only seasonal
// themes (button colours, greeting strip, light effects, preview).
// Pure logic + source scans + renders; no database, nothing written.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import {
  CALL_OUTCOMES,
  REMARKS_MAX,
  REMARKS_PII_MESSAGE,
  canDialHere,
  planCallSave,
  remarksProblem,
  storedRemarks,
} from '../lib/callRemarksCore'
import { contactFromCallLog, contactFromFollowUp, isRealFollowUp } from '../lib/conversionCreditCore'
import {
  DEFAULT_STRIP,
  PALETTE_TOKENS,
  SEASON_HEAD_SCRIPT,
  THEME_IDS,
  THEME_PALETTE,
  THEME_PRIORITY,
  activeTheme,
  defaultThemeSettings,
  parseThemeSettings,
  seasonExcludedPath,
  serialiseThemeSettings,
  stripTextProblem,
  themeCss,
  themeEffects,
  windowProblem,
  type ThemeSettings,
} from '../lib/seasonalThemesCore'
import { snowExcludedPath } from '../lib/holidaySnowCore'
import MemberCallButton from '../components/admin/MemberCallButton'
import { buildTimeline } from '../lib/memberTimelineCore'

const read = (f: string) => readFileSync(f, 'utf8')
const code = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const pkt = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) => Date.UTC(y, mo - 1, d, h - 5, mi, s)

// ---------------------------------------------------------------- Part A

test('pop-up saves for paid tutors, Not interested tutors and parents; a real call credits staff', () => {
  assert.deepEqual([...CALL_OUTCOMES], ['yes', 'no_answer', 'wrong_number'])
  assert.deepEqual(planCallSave('tutor', 'yes'), { who: 'tutor', as: 'follow_up' })
  assert.deepEqual(planCallSave('tutor', 'no_answer'), { who: 'tutor', as: 'attempt' })
  assert.deepEqual(planCallSave('parent', 'yes'), { who: 'parent', as: 'follow_up' })
  assert.deepEqual(planCallSave('academy', 'wrong_number'), { who: 'parent', as: 'attempt' })
  assert.equal(planCallSave('admin', 'yes').who, 'refuse')
  assert.equal(planCallSave(null, 'yes').who, 'refuse')

  // A tutor "Yes" never refuses over stage/documents/plan (PR-49: strict false, the tutor's own split).
  const mc = code('lib/memberCall.ts')
  assert.match(mc, /recordPipelineFollowUp\(\{ memberId: a\.memberId, kind: 'call', actor: a\.actor, expectStage: a\.expectStage \?\? null, strict: false, remarks \}\)/)
  // Parents: a parent follow-up (the Parents board reads every member_follow_ups row).
  assert.match(mc, /recordFollowUp\(\{ memberId: a\.memberId, channel: 'call', templateKey: null, source: 'parents', actor: a\.actor, remarks \}\)/)
  // Parent attempts get their own table — never a tutor call log, never a follow-up.
  assert.match(mc, /from\('parent_call_attempts'\)/)

  // A paid tutor's call row (source 'unpaid', channel 'call') is a real follow-up → Team activity + credit.
  const row = { staff_id: 's1', created_at: '2027-01-01T06:00:00Z', channel: 'call', template_key: null, undone_at: null }
  assert.equal(isRealFollowUp(contactFromFollowUp({ ...row, source: 'unpaid' })), true)
  assert.equal(contactFromFollowUp({ ...row, source: 'parents' }).kind, 'parents', 'a parent call is a parent follow-up')
  assert.equal(isRealFollowUp(contactFromFollowUp({ ...row, source: 'unpaid', undone_at: '2027-01-01T06:00:05Z' })), false, 'Undo keeps working')
  // No answer / Wrong number = attempts only.
  assert.equal(isRealFollowUp(contactFromCallLog({ staff_id: 's1', created_at: row.created_at, outcome: 'no_answer' })), false)
  assert.equal(isRealFollowUp(contactFromCallLog({ staff_id: 's1', created_at: row.created_at, outcome: 'wrong_number' })), false)

  // The route: both tutor and parent access lists, write rights by role, the guards.
  const route = code('app/api/admin/people/call/route.ts')
  assert.match(route, /SCREEN_ACCESS\.unpaidSignups/)
  assert.match(route, /SCREEN_ACCESS\.signups/)
  assert.match(route, /roleMayWrite/)
  assert.match(route, /refuseErasedMember/)
  assert.match(route, /refuseSupervisorMember/)
  assert.ok(!/export const revalidate|force-static/.test(route))

  // Every Call button is the one pop-up: People cards, paid/waiting cards, Overview, follow-ups, member page.
  for (const f of [
    'components/admin/PipeContactButtons.tsx',
    'components/admin/PipelineActions.tsx',
    'components/admin/OverviewCardGrid.tsx',
    'components/admin/FollowUpActions.tsx',
    'app/admin/users/[id]/MemberActions.tsx',
  ]) assert.match(read(f), /<MemberCallButton/, f)
  // "Log a call or note" stays.
  assert.match(read('app/admin/users/[id]/page.tsx'), /canLogCall=/)
})

test('remarks: optional, ≤ 300, no phone / CNIC / email (Urdu digits too); never in the audit', () => {
  assert.equal(REMARKS_MAX, 300)
  assert.equal(REMARKS_PII_MESSAGE, "Please don't type phone numbers, CNIC or email here.")
  assert.equal(remarksProblem(''), null)
  assert.equal(remarksProblem(null), null)
  assert.equal(remarksProblem('Said she will pay after Friday, call back.'), null)
  assert.equal(remarksProblem('Grade 9 and 10, fee 15000'), null, 'ordinary numbers are fine')
  assert.equal(remarksProblem('x'.repeat(300)), null)
  assert.match(remarksProblem('x'.repeat(301)) ?? '', /300/)
  for (const bad of ['call 0300 1234567', '+92 300-1234567', '03001234567', '35202-1234567-1', '3520212345671', 'mail a.b@example.com', 'نمبر ۰۳۰۰۱۲۳۴۵۶۷'])
    assert.equal(remarksProblem(bad), REMARKS_PII_MESSAGE, bad)
  assert.equal(storedRemarks('   '), null)
  assert.equal(storedRemarks('  Busy, call later  '), 'Busy, call later')

  // Saved on the row, not in the audit (only `remarks: true`).
  const fu = code('lib/followUps.ts')
  assert.match(fu, /remarks: true/)
  const mig = read('supabase/migrations/268_pr51_call_remarks_seasonal_themes.sql')
  assert.match(mig, /member_follow_ups_remarks_len/)
  assert.match(mig, /char_length\(remarks\) <= 300/)
  assert.ok(!/^\s*(begin|commit)\s*;/im.test(mig.replace(/--.*$/gm, '')), 'no transaction statements (do-block begin is fine)')
  assert.match(mig, /parent_call_attempts enable row level security/)

  // Shown on the timeline.
  const items = buildTimeline(
    { logs: [], sessions: [], audits: [{ id: 'a1', at: '2027-01-01T06:00:00Z', action: 'member.follow_up', actorName: 'Ali', detail: { channel: 'call', remarks: true }, remarks: 'Will pay tonight' }] },
    'all' as never,
  )
  const txt = JSON.stringify(items)
  assert.match(txt, /Followed up by call/)
  assert.match(txt, /Will pay tonight/)
})

// ---------------------------------------------------------------- Part B

test('Call: tel: on phones, never on a computer (and the computer version when unsure)', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'
  const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36'
  const win = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36'
  assert.equal(canDialHere({ coarse: true, hoverNone: true, ua: iphone }), true)
  assert.equal(canDialHere({ coarse: true, hoverNone: true, ua: android }), true)
  assert.equal(canDialHere({ coarse: true, hoverNone: true, ua: win, uaMobile: true }), true)
  assert.equal(canDialHere({ coarse: false, hoverNone: false, ua: win }), false, 'desktop')
  assert.equal(canDialHere({ coarse: true, hoverNone: true, ua: win }), false, 'touch laptop')
  assert.equal(canDialHere({ coarse: true, hoverNone: false, ua: android }), false, 'a mouse attached')
  assert.equal(canDialHere({ coarse: true, hoverNone: true, ua: android, uaMobile: false }), false)
  assert.equal(canDialHere(null), false, 'unsure → computer')
  assert.equal(canDialHere({}), false)

  // The server render (and first paint) is the computer version: a button, no tel: link.
  const html = renderToStaticMarkup(createElement(MemberCallButton, { memberId: '00000000-0000-0000-0000-000000000001', telHref: 'tel:+923000000000', btnClass: 'x' } as never))
  assert.ok(!/href="tel:/.test(html), html)
  assert.match(html, /data-call-mode="computer"/)
  const btn = code('components/admin/MemberCallButton.tsx')
  assert.match(btn, /data-call-mode="phone"/)
  assert.match(btn, /useSyncExternalStore/)
  assert.match(btn, /\(\) => false\)/, 'server snapshot: the computer version')
  // The full number comes from the logged reveal (same permissions, member.contact_reveal).
  assert.match(btn, /\/api\/admin\/members\/reveal-contact/)
  assert.match(btn, /Dial this number from your phone/)
  assert.match(btn, /navigator\.clipboard/)
})

// ---------------------------------------------------------------- Part C

const settings = (patch: Partial<ThemeSettings> = {}): ThemeSettings => ({ ...defaultThemeSettings(), ...patch })

test('theme dates: defaults, no dates = never on, PKT, overlap order', () => {
  const s = settings()
  assert.equal(activeTheme(s, pkt(2027, 1, 1, 12)), 'winter', 'active now (1 Jan 2027)')
  assert.equal(activeTheme(s, pkt(2027, 1, 2, 23, 59, 59)), 'winter')
  assert.equal(activeTheme(s, pkt(2027, 1, 3, 0, 0)), null, 'Default after 2 Jan 23:59')
  assert.equal(activeTheme(s, pkt(2027, 12, 14, 23, 59)), null)
  assert.equal(activeTheme(s, pkt(2027, 12, 15, 0, 0)), 'winter')
  assert.equal(activeTheme(s, pkt(2027, 3, 23, 0, 0)), 'pakistan_day')
  assert.equal(activeTheme(s, pkt(2027, 3, 23, 23, 59, 30)), 'pakistan_day')
  assert.equal(activeTheme(s, pkt(2027, 3, 24, 0, 0)), null)
  assert.equal(activeTheme(s, pkt(2027, 8, 1, 0, 0)), 'independence_day')
  assert.equal(activeTheme(s, pkt(2027, 8, 14, 23, 59)), 'independence_day')
  assert.equal(activeTheme(s, pkt(2027, 8, 15, 0, 0)), null)
  // Ramadan / Eids: no default dates → never on until the Owner sets them.
  for (let m = 1; m <= 12; m++) assert.ok(!['ramadan', 'eid_fitr', 'eid_adha'].includes(activeTheme(s, pkt(2027, m, 10)) ?? ''))
  // Overlap order: Eid, Ramadan, Independence Day, Pakistan Day, Winter.
  assert.deepEqual([...THEME_PRIORITY], ['eid_fitr', 'eid_adha', 'ramadan', 'independence_day', 'pakistan_day', 'winter'])
  const w = { start: '2027-08-10T00:00', end: '2027-08-20T23:59' }
  const all = settings({
    ramadan: { ...s.ramadan, window: w },
    eid_fitr: { ...s.eid_fitr, window: { start: '2027-08-12T00:00', end: '2027-08-13T23:59' } },
  })
  assert.equal(activeTheme(all, pkt(2027, 8, 12, 10)), 'eid_fitr')
  assert.equal(activeTheme(all, pkt(2027, 8, 11, 10)), 'ramadan', 'Ramadan over Independence Day')
  assert.equal(activeTheme(all, pkt(2027, 8, 20, 23, 59)), 'ramadan', 'end minute inclusive')
  assert.equal(activeTheme(all, pkt(2027, 8, 21, 0, 0)), null)
  // A theme switched Off never shows.
  assert.equal(activeTheme(settings({ winter: { ...s.winter, on: false } }), pkt(2027, 1, 1)), null)
  // Validation.
  assert.equal(windowProblem({ start: '2027-03-01T18:00', end: '2027-03-30T23:59' }), null)
  assert.ok(windowProblem({ start: '2027-03-30T18:00', end: '2027-03-01T23:59' }))
  assert.ok(windowProblem({ start: 'x', end: '2027-03-01T23:59' }))
  assert.ok(stripTextProblem(''))
  assert.ok(stripTextProblem('x'.repeat(61)))
  assert.ok(stripTextProblem('Call 03001234567'), 'no numbers in the strip')
  // Round trip; junk → defaults.
  assert.deepEqual(parseThemeSettings(serialiseThemeSettings(all)), all)
  assert.deepEqual(parseThemeSettings('{bad'), defaultThemeSettings())
  assert.deepEqual(parseThemeSettings(null), defaultThemeSettings())
  // Greeting defaults (English).
  assert.equal(DEFAULT_STRIP.winter.text, 'Happy New Year from TutorMint')
  assert.equal(DEFAULT_STRIP.ramadan.text, 'Ramadan Mubarak from TutorMint')
  assert.equal(DEFAULT_STRIP.ramadan.icon, 'crescent')
  assert.equal(DEFAULT_STRIP.eid_fitr.text, 'Eid Mubarak from TutorMint')
  assert.equal(DEFAULT_STRIP.pakistan_day.text, 'Happy Pakistan Day')
  assert.equal(DEFAULT_STRIP.independence_day.text, 'Happy Independence Day')
})

test('effects: Winter = the snow + fireworks switches and end date; Eid sparkle; Independence bunting; Ramadan none', () => {
  const s = settings()
  const on = { snowOn: true, fireworksOn: true }
  assert.deepEqual(themeEffects('winter', s, on, pkt(2027, 1, 1, 12)), ['snow', 'fireworks'])
  assert.deepEqual(themeEffects('winter', s, on, pkt(2027, 12, 20)), ['snow'], 'fireworks end 2 Jan 2027')
  assert.deepEqual(themeEffects('winter', s, { snowOn: false, fireworksOn: true }, pkt(2027, 1, 1)), ['fireworks'])
  assert.deepEqual(themeEffects('ramadan', s, on, 0), [])
  assert.deepEqual(themeEffects('eid_fitr', s, on, 0), ['sparkle'])
  assert.deepEqual(themeEffects('eid_adha', s, on, 0), ['sparkle'])
  assert.deepEqual(themeEffects('independence_day', s, on, 0), ['bunting'])
  assert.deepEqual(themeEffects('eid_fitr', settings({ eid_fitr: { ...s.eid_fitr, effects: { sparkle: false } } }), on, 0), [])
  assert.deepEqual(themeEffects(null, s, on, 0), [])
  const engine = code('components/snow/holidaySnowEngine.ts')
  assert.match(engine, /data-holiday-bunting/)
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(engine), 'no raw hex in components/')
})

test('stylesheet: only the five buttons, the strip via CSS content, nothing live without a theme', () => {
  const s = settings()
  const none = themeCss({ active: null, settings: s, fx: [] })
  assert.ok(!/html:not\(\[data-tm-season-off\]\):not\(\[data-tm-preview\]\)\{/.test(none), 'Default = brand colours')
  assert.ok(!/content:"Happy/.test(none))
  const css = themeCss({ active: 'winter', settings: s, fx: ['snow', 'fireworks'] })
  assert.match(css, /--tm-theme:winter/)
  assert.match(css, /--tm-fx:snow fireworks/)
  assert.match(css, /\.tm-cta:not\(:disabled\)/)
  assert.match(css, /content:"Happy New Year from TutorMint"/)
  assert.match(css, /@media \(hover:hover\)/)
  const stripOff = themeCss({ active: 'winter', settings: settings({ winter: { ...s.winter, strip: { ...s.winter.strip, on: false } } }), fx: [] })
  assert.ok(!/tm-season-strip\{display:flex/.test(stripOff))
  // The tm-cta class sits on exactly the named buttons.
  assert.match(read('app/(site)/page.tsx'), /tm-cta/)
  assert.match(read('components/AuthCTA.tsx'), /tm-cta/)
  assert.match(read('components/JobCard.tsx'), /tm-cta/)
  assert.match(read('app/(site)/tuitions/[city]/[slug]/ApplyPanel.tsx'), /tm-cta/)
  assert.match(read('app/(site)/parent/dashboard/jobs/page.tsx'), /tm-cta/)
  // Loaded in <head> before paint; no flash; cached.
  const layout = read('app/layout.tsx')
  assert.match(layout, /href="\/api\/seasonal\/theme"/)
  assert.match(layout, /SEASON_HEAD_SCRIPT/)
  const route = read('app/api/seasonal/theme/route.ts')
  assert.match(route, /CACHE_PUBLIC_SWITCH/)
  assert.match(route, /text\/css/)
  assert.ok(!/export const revalidate/.test(route))
  // The strip markup: static, closable for the day.
  const chrome = read('components/SiteChrome.tsx')
  assert.match(chrome, /className="tm-season-strip"/)
  assert.match(chrome, /data-tm-strip-close/)
})

test('palettes: every pair clears WCAG AA and every hex is a globals.css token', () => {
  const lum = (hex: string) => {
    const n = hex.replace('#', '')
    const c = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
  }
  const ratio = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
    return (x + 0.05) / (y + 0.05)
  }
  // PR-52: two button colours per theme (scripts/test-pr52.ts has the rest).
  for (const id of THEME_IDS) {
    const p = THEME_PALETTE[id]
    for (const b of [p.primary, p.secondary]) {
      assert.ok(ratio(b.bg, b.fg) >= 4.5, `${id} button`)
      assert.ok(ratio(b.hover, b.hoverFg) >= 4.5, `${id} hover`)
    }
    assert.ok(ratio(p.stripBg, p.stripFg) >= 4.5, `${id} strip`)
  }
  assert.equal(THEME_PALETTE.winter.primary.bg, '#151E6B')
  assert.equal(THEME_PALETTE.winter.stripBg, '#DCEBFA')
  assert.equal(THEME_PALETTE.ramadan.primary.bg, '#0F5132')
  assert.equal(THEME_PALETTE.eid_fitr.icon, '#F59E0B')
  assert.equal(THEME_PALETTE.pakistan_day.primary.bg, '#01411C')
  assert.equal(THEME_PALETTE.independence_day.primary.fg, '#FFFFFF')
  const globals = read('app/globals.css').toLowerCase()
  for (const [hex, token] of Object.entries(PALETTE_TOKENS)) assert.ok(globals.includes(`${token}: ${hex.toLowerCase()}`), `${token} = ${hex}`)
  assert.match(read('scripts/contrast-check.ts'), /THEME_PALETTE/)
})

test('Owner only: settings page, routes and database; every change audited', () => {
  const route = code('app/api/admin/settings/seasonal-themes/route.ts')
  assert.match(route, /refuseUnlessOwner/)
  assert.match(route, /SCREEN_ACCESS\.seasonalThemes/) // PR-53: its own Owner-only screen
  const setting = code('lib/seasonalThemesSetting.ts')
  assert.match(setting, /adminRole !== 'owner'/)
  assert.match(setting, /'settings\.seasonal_theme'/)
  assert.match(read('app/admin/settings/seasonal-themes/page.tsx'), /await requireOwnerOnly\(\)/)
  assert.match(read('app/admin/settings/seasonal-themes/SeasonalThemesForm.tsx'), /Seasonal themes/)
  const mig = read('supabase/migrations/268_pr51_call_remarks_seasonal_themes.sql')
  assert.equal((mig.match(/as restrictive/g) ?? []).length, 5)
  assert.ok(!/insert into public\.app_settings/i.test(mig), 'no setting row written — defaults in code')
})

test('preview: only the Owner, their own session; anyone else’s cookie is cleared', () => {
  const p = code('app/api/admin/settings/seasonal-themes/preview/route.ts')
  assert.match(p, /refuseUnlessOwner|adminRole !== 'owner'|'owner'/)
  assert.match(p, /'settings\.seasonal_theme_preview'/)
  assert.match(p, /maxAge: 0|max-age=0|\.delete\(/)
  const gate = code('components/snow/HolidaySnowGate.tsx')
  assert.match(gate, /\/api\/admin\/settings\/seasonal-themes\/preview/)
  assert.match(gate, /root\.removeAttribute\(PREVIEW_ATTR\)/)
  assert.match(read('components/snow/seasonalPreview.ts'), /Preview: /)
  assert.match(read('components/snow/seasonalPreview.ts'), /Exit/)
  // The public stylesheet's preview rules are colours only (no greeting text).
  const css = themeCss({ active: null, settings: settings(), fx: [] })
  assert.ok(!/content:/.test(css))
})

test('excluded screens: no theme, strip or effects on admin, sign-in, OTP, reset, onboarding, payment, documents', () => {
  for (const p of ['/', '/browse/tuitions', '/tutor/dashboard', '/parent/dashboard', '/tuitions/lahore/x', '/blog/x'])
    assert.equal(seasonExcludedPath(p), false, p)
  const out = ['/admin', '/admin/settings/tuitions', '/login', '/register', '/verify-phone', '/forgot-password', '/account/password',
    '/tutor/onboarding', '/tutor/complete-profile', '/pay/choose', '/paypro', '/paypro/uis', '/account/documents']
  for (const p of out) assert.equal(seasonExcludedPath(p), true, p)
  for (const p of out) if (snowExcludedPath(p)) assert.equal(seasonExcludedPath(p), true)
  // The head script marks them before first paint with the same list.
  const re = /new RegExp\(("[^"]*")\)/.exec(SEASON_HEAD_SCRIPT)
  assert.ok(re)
  const rx = new RegExp(JSON.parse(re[1]) as string)
  for (const p of out) assert.equal(rx.test(p), true, p)
  assert.equal(rx.test('/'), false)
  assert.equal(rx.test('/account/documentsx'), false)
  // Not in the admin shell.
  assert.ok(!/HolidaySnowGate|tm-season-strip/.test(read('app/admin/layout.tsx')))
})
