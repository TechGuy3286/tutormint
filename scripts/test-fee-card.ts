/**
 * scripts/test-fee-card.ts — /pay/choose fee card. PR-45 Part C (owner-
 * authorised): the fee's box "تصدیق کروانا کیوں ضروری ہے؟" — its Urdu heading,
 * its Urdu text and the English "After verification, you can apply…" line — is
 * removed completely; the plan card and the rest of the page are unchanged.
 *   npm run test:feecard
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const PAGE = readFileSync('app/(site)/pay/choose/page.tsx', 'utf8')
const CHOICE = readFileSync('app/(site)/pay/choose/PayChoice.tsx', 'utf8')

test('the fee box is gone: heading, Urdu text and the English line', () => {
  for (const src of [PAGE, CHOICE]) {
    assert.ok(!src.includes('تصدیق کروانا کیوں ضروری ہے؟'))
    assert.ok(!src.includes('تصدیق کے بعد آپ ٹیوشنز اور جابز کے لیے اپلائی کر سکتے ہیں'))
    assert.ok(!src.includes('After verification, you can apply to tuitions and jobs and contact parents and employers directly.'))
    assert.ok(!src.includes('FEE_CARD_TITLE'))
    assert.ok(!src.includes('data-fee-card-title'))
  }
  assert.ok(!PAGE.includes('One-Time Verification Fee'))
})

test('the plan card is unchanged: English first, then Urdu, the price line kept', () => {
  const block = PAGE.slice(PAGE.indexOf('{unlocks && ('))
  assert.ok(block.indexOf('{unlocks.en}') > 0)
  assert.ok(block.indexOf('{unlocks.en}') < block.indexOf('{unlocks.ur}'))
  assert.ok(PAGE.includes('{packageName} — {priceLine(price)}'))
  assert.ok(PAGE.includes('Runs for 30 days. Non-refundable.'))
  assert.match(PAGE, /\{!isFee && \(\s*<section[^>]*data-package-card/)
})

test('the other Urdu on the page is unchanged', () => {
  assert.match(CHOICE, /<Ur>کسی بھی بینک ایپ، جاز کیش یا ایزی پیسہ سے اس اکاؤنٹ میں رقم بھیجیں، رسید کا اسکرین شاٹ لیں اور نیچے اپ لوڈ کریں۔<\/Ur>/)
  assert.ok(PAGE.includes('اپنی ادائیگی مکمل کریں'))
})

test('the removed heading is no longer on the contrast gate', () => {
  assert.ok(!readFileSync('scripts/contrast-check.ts', 'utf8').includes("where: 'pay/choose fee card heading"))
})
