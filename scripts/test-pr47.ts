/**
 * scripts/test-pr47.ts — PR-47 (owner, 31 Dec 2026):
 *   A. The payment page has no non-refundable box and no tick; Submit depends
 *      only on the receipt (and, for earlier sign-ups, the CNIC number), in the
 *      page and on the server; the order is CNIC box → bank details → Upload
 *      receipt → Submit → Back; the rule stays in the Terms and the FAQ.
 *   B. No number is shown for Featured applications anywhere a member reads:
 *      Terms say "Unlimited (fair use applies)", Premium "100 applications for
 *      your plan", Basic "10 applications, one time, with the Verification Fee".
 *      The real cap (plans.monthly_quota) is unchanged.
 *   npm run test:pr47
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { DOUBLE_CHARGE_LINE, NON_REFUNDABLE_NOTICE } from '../lib/nonRefundableCore'
import * as nonRefundable from '../lib/nonRefundableCore'
import { offerBenefitLines, planRows, type PlanRow } from '../lib/planFeaturesCore'
import { limitSheetText } from '../lib/limitSheetCore'

const read = (p: string) => readFileSync(p, 'utf8')
/** Source without comments, so a note about the old box never counts. */
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

const PAY = code('app/(site)/pay/choose/PayChoice.tsx')
const PAGE = code('app/(site)/pay/choose/page.tsx')
const ROUTE = code('app/api/payments/receipt/route.ts')

// ------------------------------------------------------------- Part A ---

test('A1: no non-refundable box, notice or tick on the payment page', () => {
  assert.doesNotMatch(PAY, /data-non-refundable/)
  assert.doesNotMatch(PAY, /type="checkbox"/)
  assert.doesNotMatch(PAY, /NON_REFUNDABLE/)
  assert.doesNotMatch(PAY, /non-refundable/i)
  assert.doesNotMatch(PAY, /I understand the fee/)
  assert.doesNotMatch(PAY, /\back\b/, 'no tick state left')
  assert.ok(!PAY.includes(NON_REFUNDABLE_NOTICE))
  // The tick's constants are gone from the shared module too.
  for (const k of ['NON_REFUNDABLE_TICK', 'NON_REFUNDABLE_TICK_NEEDED', 'NON_REFUNDABLE_FIELD', 'nonRefundableTicked', 'NON_REFUNDABLE_PLAN_NOTICE']) {
    assert.equal(k in nonRefundable, false, k)
  }
})

test('A2: Submit works without the tick — page and server', () => {
  assert.match(PAY, /disabled=\{sending \|\| !file \|\| cnicBlocked\}/)
  assert.match(PAY, /data-submit-receipt=\{file && !cnicBlocked \? 'ready' : 'waiting'\}/)
  assert.match(PAY, /submitButtonClass\(!!file && !cnicBlocked\)/)
  assert.doesNotMatch(PAY, /nonRefundableAck/)
  // The server never refuses a receipt for a missing tick and stores no tick time.
  assert.doesNotMatch(ROUTE, /nonRefundable|NON_REFUNDABLE|non_refundable/)
  assert.doesNotMatch(ROUTE, /non_refundable_tick/)
  // The CNIC rule (earlier sign-ups) is unchanged.
  assert.match(ROUTE, /cnic_first/)
})

test('A3: the page order is CNIC box → bank details → Upload receipt → Submit → Back', () => {
  const at = (s: string) => {
    const i = PAY.indexOf(s)
    assert.ok(i > 0, s)
    return i
  }
  const order = [
    at('<CnicNumberBox box={cnicBox}'),
    at('data-bank-panel=""'),
    at('<BankRows rows={bankCopyRows(bank, amount)} />'),
    at('data-urdu-steps=""'),
    at("'Upload receipt'"),
    at('onClick={() => void send()}'),
  ]
  for (let i = 1; i < order.length; i++) assert.ok(order[i] > order[i - 1], `step ${i}`)
  assert.ok(PAGE.indexOf('<PayChoice') < PAGE.indexOf('<OrderPageNav'), 'Back comes last')
  // The Urdu line above Upload receipt is kept word for word.
  assert.match(PAY, /کسی بھی بینک ایپ، جاز کیش یا ایزی پیسہ سے اس اکاؤنٹ میں رقم بھیجیں، رسید کا اسکرین شاٹ لیں اور نیچے اپ لوڈ کریں۔/)
})

test('A4: the non-refundable rule stays in the Terms and the FAQ', () => {
  assert.equal(
    NON_REFUNDABLE_NOTICE,
    'The verification fee is non-refundable. It covers the cost of checking your documents and running the platform. Paying is your choice — you can use TutorMint without paying.',
  )
  const terms = read('app/(site)/terms/page.tsx')
  assert.match(terms, /\{NON_REFUNDABLE_NOTICE\}/)
  assert.match(terms, /\{DOUBLE_CHARGE_LINE\}/)
  assert.match(terms, /It is non-refundable/)
  assert.match(read('lib/faqContent.ts'), /a: `\$\{NON_REFUNDABLE_NOTICE\} \$\{DOUBLE_CHARGE_LINE\}`/)
  assert.ok(DOUBLE_CHARGE_LINE.length > 0)
})

// ------------------------------------------------------------- Part B ---

const PLAN = (o: Partial<PlanRow> & { code: string; name: string }): PlanRow => ({
  price_pkr: 0,
  monthly_quota: 10,
  displayed_quota: '10',
  can_view_contact: false,
  can_whatsapp: false,
  can_initiate_message: true,
  can_hire: false,
  can_see_viewer_identity: false,
  search_rank: 1,
  badges: ['Verified'],
  tag_label: null,
  ...o,
})
const BASIC = PLAN({ code: 'basic', name: 'Basic' })
const PREMIUM = PLAN({ code: 'premium', name: 'Premium', price_pkr: 999, monthly_quota: 100, displayed_quota: '100', can_view_contact: true, can_whatsapp: true, can_see_viewer_identity: true, search_rank: 2 })
// The real fair-use cap stays in the data (300); it must never reach the screen.
const FEATURED = PLAN({ code: 'featured', name: 'Featured', price_pkr: 1999, monthly_quota: 300, displayed_quota: 'Unlimited', can_view_contact: true, can_whatsapp: true, can_see_viewer_identity: true, search_rank: 3, tag_label: 'Featured' })

test('B1: the Terms describe each tutor plan\'s applications, Featured with no number', () => {
  const terms = code('app/(site)/terms/page.tsx').replace(/\s+/g, ' ')
  assert.match(terms, /Featured — <strong>Unlimited \(fair use applies\)<\/strong>/)
  assert.match(terms, /Premium — 100 applications for your plan/)
  assert.match(terms, /Basic — 10 applications, one time, with the Verification Fee/)
  assert.doesNotMatch(terms, /\b300\b/)
  assert.doesNotMatch(terms, /fair-use limit of \d/)
})

test('B2: Membership Plans, the limit sheets and the FAQ show no number for Featured', () => {
  const rows = planRows(FEATURED, 'tutor', BASIC)
  assert.ok(rows.includes('Unlimited applications'), rows.join(' | '))
  for (const l of [...rows, ...offerBenefitLines(FEATURED, PREMIUM), ...offerBenefitLines(FEATURED, BASIC)]) {
    assert.doesNotMatch(l, /\b300\b/, l)
    if (/appl/i.test(l)) assert.doesNotMatch(l, /\d/, l)
  }
  const sheet = limitSheetText('featured', 300, null)
  assert.doesNotMatch(`${sheet.title} ${sheet.body}`, /\d/)
  // The /support FAQ's "Unlimited" answer carries no number.
  const support = read('app/(site)/support/page.tsx')
  const ans = /q: 'What does "Unlimited" mean on a plan\?',\s*a: '([^']+)'/.exec(support)?.[1]
  assert.ok(ans, 'the Unlimited question is still there')
  assert.doesNotMatch(ans!, /\d/)
  assert.match(ans!, /Fair use applies/)
})

test('B3: no member-facing file names 300 as an application number', () => {
  const files = [
    'app/(site)/terms/page.tsx',
    'app/(site)/support/page.tsx',
    'app/(site)/membership-plans/page.tsx',
    'components/PackagesTable.tsx',
    'lib/planFeaturesCore.ts',
    'lib/faqContent.ts',
    'lib/limitSheetCore.ts',
    'components/upgrade/LimitSheet.tsx',
    'components/upgrade/UpgradeSheet.tsx',
    'components/upgrade/VerifyAccountSheet.tsx',
    'lib/notify/templates.ts',
    'lib/notify/emailWordingCore.ts',
    'lib/payments/activate.ts',
  ]
  for (const f of files) assert.doesNotMatch(code(f), /\b300\s*(applications?|a month|per)\b|fair-use limit of \d/i, f)
})
