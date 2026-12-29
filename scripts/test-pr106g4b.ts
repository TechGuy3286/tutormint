/**
 * scripts/test-pr106g4b.ts  —  npm run test:pr106g4b
 *
 * PR106-G4b: the ONE final "Complete Your Verification" screen (straight to
 * PayPro, English-only, full progress), the value-first dashboard card, and
 * hiding bank transfer + "Pay later" for owner/staff on every payment surface —
 * all behind the Staff-only switch, non-staff unchanged. Source scans + the
 * pure switch. No browser, no DB, no network, no real payment.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { showNewOnboarding } from '../lib/onboardingMode'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')
const FLOW = read('components/tutor/NewOnboardingFlow.tsx')
const URDU = /[؀-ۿ]/ // any Arabic-script (Urdu) character

/** The body of a named top-level function, up to the next `\nfunction `. */
function fnBody(src: string, name: string): string {
  const start = src.indexOf(`function ${name}`)
  assert.ok(start >= 0, `${name} exists`)
  const after = src.indexOf('\nfunction ', start + 1)
  return src.slice(start, after === -1 ? undefined : after)
}

// --------------------------------------------- STEP 1: the final screen -----
// Repointed (owner, 11 Oct 2026): every paid checkout now opens the payment
// choice screen (/pay/choose) first — JazzCash (PayPro) or a bank transfer with
// a receipt — so the button no longer starts PayPro itself.
test('the final screen is "Complete Your Verification": English-only, full progress, opens the choice screen', () => {
  const g = fnBody(FLOW, 'GetVerifiedStep')
  assert.match(g, /heading="Complete Your Verification"/, 'heading')
  assert.match(g, /Never pay anyone in TutorMint&rsquo;s name/, 'the pay-safely message (PR-12: no "commission")')
  assert.match(g, /Verification Fee\. We keep TutorMint clean of fake and spam accounts\./, 'the fee line (no amount — PR106-G6)')
  // HOTFIX-G4b: button label carries no amount; the failure line is the shared
  // reason-based message (see the dedicated HOTFIX test).
  assert.match(g, /Get verified now/, 'the one red button label, no amount')
  // The fee's choice screen, carrying the tuition to come back to (15 Oct 2026).
  assert.match(g, /<Link href=\{payChoiceHref\('verified', returnTo\)\}/, 'opens the payment choice screen')
  assert.match(FLOW, /import \{ payChoiceHref \} from '@\/lib\/returnTo'/, 'for the fee')
  // PR-17 C.4: the dashes are the shared items; the fee is the last one.
  assert.match(g, /<StepShell heading="Complete Your Verification" progress=\{progress\}/, 'the shared progress dashes')
  assert.match(g, /What do I get\?/, '"What do I get?" link')
  assert.match(g, /VerifyBenefitsDialog/, 'opens the shared benefits pop-up')
  // English only on THIS screen: no Urdu, no Ltr, and none of the removed clutter.
  assert.ok(!URDU.test(g), 'no Urdu on the final screen')
  for (const gone of ['Complete verification', 'Continue to become', 'being checked', 'TutorVerifyGate', 'Pay later', 'bank transfer']) {
    assert.ok(!new RegExp(gone).test(g), `"${gone}" is not on the final screen`)
  }
  // the whole flow no longer pulls in the old gate
  assert.ok(!/from '@\/components\/upgrade\/TutorVerifyGate'/.test(FLOW), 'NewOnboardingFlow no longer imports TutorVerifyGate')
})

test('the PayPro hook reuses a pending invoice via /api/payments/checkout, and fails friendly', () => {
  const h = read('components/tutor/useVerifyCheckout.ts')
  assert.match(h, /\/api\/payments\/checkout/, 'hits the checkout route')
  assert.match(h, /useVerifyCheckout\(planCode: string = 'verified', returnTo: string \| null = null\)/, 'the fee by default')
  // + the page to come back to (15 Oct 2026); still no payment method → PayPro.
  assert.match(h, /body: JSON\.stringify\(returnTo \? \{ planCode, returnTo \} : \{ planCode \}\)/, 'posts the package with no payment method → the online (PayPro) path')
  assert.match(h, /data\?\.mode === 'redirect'/, 'a redirect navigates; any non-redirect sets a reason (see the HOTFIX test), never a raw error')
  // PR-12 (owner, 20 Nov 2026): PayPro has ended — the no-method (card) path is
  // refused with "pay by bank transfer"; the hook is no longer used by any screen.
  const route = read('app/api/payments/checkout/route.ts')
  assert.doesNotMatch(route, /startPayproCheckout\(/, 'no PayPro checkout')
  assert.match(route, /if \(!wantsTransfer\) \{\s*\n\s*return NextResponse\.json\(\{ error: PAYPRO_CLOSED_MESSAGE/, 'card refused')
})

// --------------------------------------------- STEP 2: dashboard card -------
test('the value-first card uses the real count + city and carries no money words', () => {
  const c = read('components/tutor/GetVerifiedValueCard.tsx')
  assert.match(c, /count > 0/, 'uses the real count')
  assert.match(c, /\$\{count\} \$\{tuition\} in \$\{city\} waiting for tutors like you/, 'N tuitions in {city} title')
  assert.match(c, /Get verified so parents in \$\{city\} can find and contact you\./, 'N = 0 fallback')
  assert.match(c, /Get verified to apply and contact parents directly\./, 'the small line')
  assert.match(c, /bg-tm-tint-green/, 'light mint background')
  assert.match(c, /border-tm-green-deep/, 'deep green border')
  assert.match(c, /bg-tm-green-deep[^]*Get verified/, 'deep green "Get verified" button')
  assert.match(c, /href="\/pay\/choose\?plan=verified"/, 'opens the choice screen')
  // no "payment"/"fee" words anywhere the card renders (comment reworded to avoid them)
  assert.ok(!/payment|\bfee\b/i.test(c), 'no money words on the card')
})

test('the dashboard swaps the card by the switch; non-staff keep the pending-invoice prompt', () => {
  const page = read('app/(site)/tutor/dashboard/page.tsx')
  // PR-17 E.3: ONE "Your next step" card for every tutor replaces the value
  // card; it uses the Find-tuitions count.
  assert.match(page, /<NextStepCard items=\{stepItems\} tuitions=\{boardCount\} city=\{city\}/, 'next-step card uses the Find-tuitions count')
  assert.doesNotMatch(page, /GetVerifiedValueCard/)
  // The PayPro pending-invoice prompt was retired (owner, 31 Oct 2026).
  assert.doesNotMatch(page, /pendingPayproInvoice|CompletePaymentPrompt/)
})

// --------------------------------------------- STEP 3: hide bank/pay later --
// Superseded by Payment gateways (owner, 6 Oct 2026, item 19): bank transfer
// and "Pay later" now follow the OWNER'S switches for everyone (they were the
// staff-only onboarding switch), and the checkout route refuses an off method.
test('TutorVerifyGate shows "Pay later" only when the owner switched it on; bank transfer follows the switch on the choice screen', () => {
  const t = read('components/upgrade/TutorVerifyGate.tsx')
  assert.ok(t.includes("methods = DEFAULT_CHECKOUT_METHODS"), 'defaults to today’s state')
  assert.ok(read('lib/payments/receipt.ts').includes('bankTransferVisible(bankTransferOn(settings), details)'), 'transfer follows the switch')
  // Pay later retired (owner, 31 Oct 2026).
  assert.ok(!/showPayLater|payLaterHref|Pay later/.test(t), 'no Pay later')
})

test('the apply-gate sheet sends the tutor to the payment-choice page (PR-42), which reads the switches', () => {
  const s = read('components/upgrade/UpgradeSheet.tsx')
  // PR-42: "Verify your account to apply" → Verify now → /pay/choose, where the
  // payment switches are read; the sheet itself shows no method and no amount.
  assert.ok(s.includes('<VerifyAccountSheet'), 'the small verify sheet')
  assert.ok(read('components/upgrade/VerifyAccountSheet.tsx').includes('payChoiceHref('), 'Verify now opens the payment-choice page')
  const route = read('app/api/onboarding/mode/route.ts')
  assert.ok(route.includes("showNewOnboarding(mode, isStaff)"), 'the onboarding endpoint is unchanged')
})

test('Membership Plans shows bank only when switched on, no Pay later (retired 31 Oct 2026), keeps Back; transfer button gated', () => {
  const page = read('app/(site)/membership-plans/page.tsx')
  assert.ok(page.includes("checkoutMethodsOf(await getGatewaySettings())"), 'reads the switches')
  assert.ok(page.includes("hideTransfer={!methods.bankTransfer}"), 'PackagesTable still receives the switch')
  assert.ok(!page.includes('payLater') && !page.includes('Pay later<span'), 'no Pay later')
  assert.ok(page.includes("Back<span"), 'Back always stays')
  const pt = read('components/PackagesTable.tsx')
  assert.ok(pt.includes("hideTransfer = false"), 'PackagesTable default')
  // PR-13: the card button only opens /pay/choose, which hides the bank panel when
  // the switch is off (loadBankPanel) — the prop is accepted but no longer passed on.
  assert.ok(pt.includes("void hideTransfer"), 'hideTransfer accepted; /pay/choose decides')
  const checkout = read('app/api/payments/checkout/route.ts')
  assert.ok(checkout.includes("wantsTransfer && !transferOn"), 'the server refuses an off transfer')
  assert.ok(checkout.includes("if (!wantsTransfer) {"), 'the server refuses online payment (PayPro ended — PR-12)')
})

test('/pay/manual still works and bank details are not deleted (staff can still share manually)', () => {
  assert.ok(existsSync(join(ROOT, 'app/(site)/pay/manual/[ref]/page.tsx')), '/pay/manual route kept')
  assert.ok(existsSync(join(ROOT, 'app/admin/payments/bank-details/page.tsx')), 'admin bank details kept')
})

// --------------------------------------------- the switch itself ------------
test('the switch gates everything: non-staff unchanged until "everyone"', () => {
  assert.equal(showNewOnboarding('staff', false), false, 'a normal tutor sees today’s screens')
  assert.equal(showNewOnboarding('staff', true), true, 'owner/staff see the new ones')
  assert.equal(showNewOnboarding('off', true), false, 'off = nobody')
  assert.equal(showNewOnboarding('everyone', false), true, 'everyone = all tutors')
})
