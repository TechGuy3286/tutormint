// scripts/test-pr44.ts
//
// PR-44: the "Verify your account to apply" sheet (and the PR-43 swipe deck)
// stayed open over the payment page, stuck on "Opening…". Pure rules and
// source scans only — invented data, no database, no payment.
//
//   npx tsx --test scripts/test-pr44.ts

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  NO_OVERLAY_PREFIXES,
  OPEN_PAYMENT_PAGE,
  VERIFY_OPEN_TIMEOUT_MS,
  overlayAllowed,
  overlayStillOnPage,
  overlayVisible,
} from '../lib/overlayRouteCore'
import { intentReturnPath, setVerifyIntent, takeVerifyIntent } from '../lib/verifyIntent'
import { afterFeeReturnPath, payChoiceHref, paymentReturnTo, safeReturnTo } from '../lib/returnTo'

const read = (p: string) => readFileSync(p, 'utf8')

test('no overlay on a payment page, a payment result page or the CNIC upload page', () => {
  for (const p of [
    '/pay/choose',
    '/pay/choose?plan=verified&next=%2Ftuitions%2Flahore%2Fx',
    '/pay/manual/TM-ABC123',
    '/pay/return',
    '/pay/return?ref=x',
    '/paypro/return',
    '/account/documents',
    '/account/documents/',
  ]) {
    assert.equal(overlayAllowed(p), false, p)
  }
  for (const p of ['/tutor/dashboard', '/browse/tuitions', '/tuitions/lahore/o-level-maths-tm-1', '/', '/payments-guide', '/account/password', null]) {
    assert.equal(overlayAllowed(p), true, String(p))
  }
  assert.deepEqual([...NO_OVERLAY_PREFIXES].sort(), ['/account/documents', '/pay', '/paypro'])
})

test('the sheet / deck belongs to the page it opened on: a route change closes it', () => {
  // Opened on a tuition page, still there (a query change keeps it).
  assert.equal(overlayVisible('/tuitions/lahore/x', '/tuitions/lahore/x'), true)
  assert.equal(overlayStillOnPage('/browse/tuitions', '/browse/tuitions?city=lahore'), true)
  // "Verify now" → /pay/choose: closed, from every entry point.
  for (const from of ['/tutor/dashboard', '/browse/tuitions', '/tuitions/lahore/x', '/tutors/lahore']) {
    assert.equal(overlayVisible(from, '/pay/choose'), false, from)
  }
  // Any other navigation closes it too.
  assert.equal(overlayVisible('/tutor/dashboard', '/tutor/applications'), false)
})

test('sheet closed on the payment page: UpgradeProvider renders only while visible and clears on route change', () => {
  const src = read('components/upgrade/UpgradeProvider.tsx')
  assert.match(src, /usePathname\(\)/)
  // Adjusted while rendering: a new path clears the gate before the sheet draws.
  assert.match(src, /if \(!overlayStillOnPage\(seenPath, pathname\)\) \{\s*setSeenPath\(pathname\)\s*if \(gate\) setGate\(null\)/)
  assert.match(src, /const visible = !!gate && overlayAllowed\(pathname\)/)
  assert.match(src, /\{gate && visible && <UpgradeSheet/)
  // Simulate the provider across the bug's navigation, then Back.
  let gate: string | null = 'verify'
  let seen = '/tutor/dashboard'
  const render = (pathname: string) => {
    if (!overlayStillOnPage(seen, pathname)) {
      seen = pathname
      if (gate) gate = null
    }
    return !!gate && overlayAllowed(pathname)
  }
  assert.equal(render('/tutor/dashboard'), true)
  assert.equal(render('/pay/choose'), false)
  assert.equal(gate, null)
  assert.equal(render('/tutor/dashboard'), false) // Back never brings it back
})

test('deck closed on the payment page: the loader never asks there and closes on a route change', () => {
  const src = read('components/tutor/deck/TuitionDeckLoader.tsx')
  assert.match(src, /usePathname\(\)/)
  assert.match(src, /const allowed = overlayAllowed\(pathname\)/)
  assert.match(src, /if \(!allowed\) return/)
  assert.match(src, /if \(!overlayStillOnPage\(seenPath, pathname\)\) \{\s*setSeenPath\(pathname\)\s*if \(deck\) setDeck\(null\)/)
  assert.match(src, /if \(!deck \|\| !Deck \|\| !allowed\) return null/)
  // Mounted on the tutor dashboard only — never on /pay or /account/documents.
  const users = ['app/(site)/tutor/dashboard/page.tsx']
  for (const f of users) assert.match(read(f), /TuitionDeckLoader/)
  for (const f of ['app/(site)/pay/choose/page.tsx', 'app/(site)/pay/layout.tsx', 'app/(site)/pay/return/page.tsx', 'app/(site)/account/layout.tsx']) {
    assert.doesNotMatch(read(f), /TuitionDeckLoader|UpgradeSheet|VerifyAccountSheet/, f)
  }
})

test('the deck and the sheet share one scroll lock (the payment page always scrolls)', async () => {
  const g = globalThis as unknown as { document?: { body: { style: { overflow: string } } } }
  const had = g.document
  g.document = { body: { style: { overflow: '' } } }
  try {
    const { lockBodyScroll } = await import('../lib/scrollLock')
    const deck = lockBodyScroll() // the deck opens
    const sheet = lockBodyScroll() // the verify sheet opens above it
    assert.equal(g.document.body.style.overflow, 'hidden')
    deck() // route change: the dashboard (and the deck) unmount first…
    assert.equal(g.document.body.style.overflow, 'hidden')
    sheet() // …then the provider closes the sheet
    assert.equal(g.document.body.style.overflow, '')
    sheet() // a second release changes nothing
    assert.equal(g.document.body.style.overflow, '')
  } finally {
    g.document = had
  }
  for (const f of ['components/upgrade/UpgradeSheet.tsx', 'components/tutor/deck/TuitionDeck.tsx']) {
    const src = read(f)
    assert.match(src, /lockBodyScroll\(\)/, f)
    assert.doesNotMatch(src, /body\.style\.overflow\s*=/, f)
  }
})

test('the "Opening…" state times out after 5 s: button back to "Verify now" + "Open the payment page"', () => {
  assert.equal(VERIFY_OPEN_TIMEOUT_MS, 5000)
  assert.equal(OPEN_PAYMENT_PAGE, 'Open the payment page')
  const src = read('components/upgrade/VerifyAccountSheet.tsx')
  assert.match(src, /window\.setTimeout\(\(\) => \{\s*setStarting\(false\)\s*setSlowHref\(href\)\s*\}, VERIFY_OPEN_TIMEOUT_MS\)/)
  assert.match(src, /router\.push\(href\)/)
  assert.match(src, /\{starting \? 'Opening…' : VERIFY_NOW\}/)
  // A plain link (full page load) to the same payment page, shown only once slow.
  assert.match(src, /\{slowHref && \(/)
  assert.match(src, /<a href=\{slowHref\}[^>]*>\s*\{OPEN_PAYMENT_PAGE\}/)
  // The timer is cleared when the sheet goes (route change) — no state on an unmounted sheet.
  assert.match(src, /useEffect\(\(\) => \(\) => \{\s*if \(timer\.current\) window\.clearTimeout\(timer\.current\)/)
})

test('every entry point opens the payment page through the one provider', () => {
  // Dashboard waiting card + Browse → JobCard; tuition page → ApplyPanel;
  // View number → ViewNumberLink / ContactReveal; deck ✓; "Not verified yet" chip.
  const viaProvider = [
    'components/JobCard.tsx',
    'app/(site)/tuitions/[city]/[slug]/ApplyPanel.tsx',
    'components/ViewNumberLink.tsx',
    'components/ContactReveal.tsx',
    'components/tutor/deck/TuitionDeck.tsx',
    'components/tutor/VerifyBadgeControl.tsx',
  ]
  for (const f of viaProvider) assert.match(read(f), /useUpgradeSheet/, f)
  assert.match(read('components/tutor/TuitionsWaitingCard.tsx'), /JobCard/)
  // The sheet is only ever rendered by UpgradeSheet, itself only by the provider.
  assert.match(read('components/upgrade/UpgradeSheet.tsx'), /<VerifyAccountSheet/)
  assert.match(read('components/upgrade/UpgradeProvider.tsx'), /import\('\.\/UpgradeSheet'\)/)
})

test('return after payment still lands on the same tuition and continues', () => {
  const path = '/tuitions/lahore/o-level-maths-tutor-tm-12345'
  // Apply (deck ✓, Browse, tuition page) → the sheet → Verify now.
  setVerifyIntent({ path, action: 'apply' })
  const intent = takeVerifyIntent()!
  const here = intentReturnPath(intent)
  const href = payChoiceHref('verified', afterFeeReturnPath(here, 'paid') ? here : null)
  const u = new URL(href, 'https://x.test')
  assert.equal(u.pathname, '/pay/choose')
  assert.equal(u.searchParams.get('plan'), 'verified')
  assert.equal(safeReturnTo(u.searchParams.get('next')), path)
  assert.equal(paymentReturnTo('verified', u.searchParams.get('next')), path)
  const back = new URL(afterFeeReturnPath(path, 'paid')!, 'https://x.test')
  assert.equal(back.pathname, path)
  assert.equal(back.searchParams.get('apply'), '1')
  assert.equal(back.searchParams.get('paid'), '1')
  // View number → back with the number revealed.
  const rev = intentReturnPath({ path, action: 'number' })
  const backRev = new URL(afterFeeReturnPath(rev, 'paid')!, 'https://x.test')
  assert.equal(backRev.searchParams.get('reveal'), '1')
  // The return page is a tuition, never a no-overlay page — so ApplyPanel /
  // ViewNumberLink can continue there.
  assert.equal(overlayAllowed(back.pathname), true)
  // The "Not verified yet" chip (dashboard) carries no tuition: plain /pay/choose.
  const chip = new URL(payChoiceHref('verified', afterFeeReturnPath('/tutor/dashboard', 'paid') ? '/tutor/dashboard' : null), 'https://x.test')
  assert.equal(chip.searchParams.get('next'), null)
  // The sheet builds the href the same way it did in PR-42.
  assert.match(read('components/upgrade/VerifyAccountSheet.tsx'), /payChoiceHref\('verified', afterFeeReturnPath\(here, 'paid'\) \? here : null\)/)
})
