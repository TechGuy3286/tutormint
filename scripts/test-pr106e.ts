/**
 * scripts/test-pr106e.ts  —  npm run test:pr106e
 *
 * PR106-E: payment-screen exits + one-source inline account details,
 * verification integrity (no approval of a doc with no file; the Verified badge
 * needs real files AND approval), one shared profile-view count, notification
 * dedupe/pause, the complete-profile link, and the mobile chat layout.
 *
 * Source scans only — the affected modules are server-only (supabase) or React
 * components, so the guarantees are asserted against the source the same way
 * PR106-D's tests do. No DB, no secrets.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')

// ---------------------------------------------- STEP 1: payment exits ----------

// Repointed (owner, 11 Oct 2026): the bank details moved from the inline
// ManualPayDetails block to the bank panel of the payment choice screen.
test('the bank panel reads every value from the owner’s settings — no hardcoded account/number', () => {
  const p = 'app/(site)/pay/choose/PayChoice.tsx'
  assert.ok(existsSync(join(ROOT, p)), 'component present')
  const src = read(p)
  // Copy rows built from the prop (owner, 26 Oct 2026 — lib/payments/bankCopyCore).
  assert.ok(/bankCopyRows\(bank, amount\)/.test(src), 'renders fields from the prop')
  assert.ok(read('lib/payments/receipt.ts').includes('manualInstructions()'), 'the one source: manualInstructions()')
  // No literal Pakistani account/phone numbers baked in (the support line aside).
  assert.ok(!/\b03\d{2}[- ]?\d{7}\b/.test(src.replace(/0321 5872222/g, '')), 'no hardcoded mobile-wallet number')
  assert.ok(!/PK\d{2}[A-Z0-9]/.test(src), 'no hardcoded IBAN')
  assert.ok(/activated after we check your receipt/i.test(src), 'plain activation line (EN)')
  assert.ok(/lang="ur"/.test(src) && /dir="rtl"/.test(src), 'Urdu lines')
})

test('the fee step (TutorVerifyGate) opens the choice screen; no pay-later exit (retired, owner 31 Oct 2026)', () => {
  const src = read('components/upgrade/TutorVerifyGate.tsx')
  assert.ok(src.includes('/pay/choose?plan=verified'), 'opens the choice screen')
  assert.ok(!/payLaterHref|Pay later/.test(src), 'no pay-later link')
  assert.ok(/manual/.test(src), 'still accepts the manual instructions its callers pass')
})

test('CompleteProfileFlow passes manual details to the fee step, no pay-later href', () => {
  const src = read('components/tutor/CompleteProfileFlow.tsx')
  assert.ok(/manual=\{manual\}/.test(src), 'forwards manual')
  assert.ok(!/payLaterHref/.test(src), 'no pay-later href')
})

test('both entry pages load the ONE manualInstructions() source and pass it in', () => {
  for (const p of [
    'app/(site)/tutor/onboarding/page.tsx',
    'app/(site)/tutor/complete-profile/page.tsx',
  ]) {
    const src = read(p)
    assert.ok(/from '@\/lib\/payments\/manual'/.test(src), `${p} imports the one source`)
    assert.ok(/manualInstructions\(\)/.test(src), `${p} calls it`)
    assert.ok(/manual=\{manual\}/.test(src), `${p} passes it`)
  }
})

test('Membership Plans checkout shows Back + Pay later to the right dashboard; the details are on the choice screen', () => {
  const src = read('app/(site)/membership-plans/page.tsx')
  // PR-46: Buy opens the choice screen through payChoiceHref (/pay/choose?plan=…, + the tuition to return to).
  assert.ok(read('components/membership-plans/BuyButton.tsx').includes('payChoiceHref(planCode, returnTo)'), 'Buy opens the choice screen')
  assert.ok(read('lib/returnTo.ts').includes('return `/pay/choose?${params.toString()}`'), 'payChoiceHref is /pay/choose')
  assert.ok(/parent\/dashboard/.test(src) && /tutor\/dashboard/.test(src), 'dashboard by audience')
  assert.ok(/checkoutOpen/.test(src), 'details only while a plan is being bought')
})

// ---------------------------------------------- STEP 2: verification integrity -

test('a document with no file cannot be approved — server route backstop', () => {
  const src = read('lib/tutorDocuments.ts')
  // The approve branch computes whether a real file exists and refuses otherwise.
  assert.ok(/has not been uploaded yet, so it cannot be approved/.test(src), 'no-file approval guard')
  assert.ok(/hasFile/.test(src), 'computes file presence')
  // CNIC needs number + image; selfie needs a user_documents selfie row; photo an avatar.
  assert.ok(/avatar_url/.test(src) && /cnic_image_path/.test(src), 'reads the real file columns')
})

test('the admin review UI hides the decision controls when nothing was uploaded', () => {
  const src = read('components/admin/TutorDocumentReview.tsx')
  assert.ok(/state\.hasUpload/.test(src), 'gates on hasUpload')
  assert.ok(/Not uploaded yet/.test(src), 'says so instead of showing Approve/Reject')
})

test('the Verified badge needs the files present — a status without a file never earns it', () => {
  // PR106-H4 moved the gating out of badgeFacts into the ONE shared rule
  // (lib/badgeRule + lib/tutorDocStatus): the badge needs the fee AND every
  // required document SUBMITTED (a real file) AND none blocked by a rejection;
  // staff approval is no longer required (owner decision). This test used to
  // grep the old `picOk` / `selfieOk` locals; it now pins the rule where it lives.
  const facts = read('lib/badgeFacts.ts')
  assert.ok(/avatar_url/.test(facts), 'reads the photo file')
  assert.ok(/kind.*selfie|selfie.*kind/.test(facts) || /hasSelfieFile/.test(facts), 'reads a real selfie file')
  assert.ok(/hasSelfieFile/.test(facts), 'selfie file set')
  assert.ok(/tutorDocStatusesFromProfile\(/.test(facts) && /tutorVerifiedBadgeOk\(/.test(facts), 'goes through the shared rule')

  const status = read('lib/tutorDocStatus.ts')
  // A status with NO file reads as 'none' (so it can never count as submitted).
  assert.ok(/hasFile \? /.test(status) && /: 'none'/.test(status), "no file → 'none'")
  assert.ok(/filled\(p\.avatar_url\)/.test(status), 'the photo file is the avatar')
  assert.ok(/cnicHasDocuments\(/.test(status), 'the CNIC file is number + image')

  const rule = read('lib/badgeRule.ts')
  assert.ok(/function docSubmitted[\s\S]*d\.present/.test(rule), 'submitted requires a present file')
  // PR-23 (owner): Verified = fee paid + the CNIC APPROVED (a present file).
  assert.ok(/if \(!feePaid\) return false/.test(rule) && /docs\.cnic\.present && docs\.cnic\.rawStatus === 'approved'\) return true/.test(rule), 'fee + CNIC approved (PR-35: or every Before-fee step done)')
})

// ---------------------------------------------- STEP 3: one view count ---------

test('the dashboard views tile and the teaser share one weekly count + window', () => {
  const pv = read('lib/profileViews.ts')
  assert.ok(/WEEKLY_VIEW_WINDOW_MS/.test(pv), 'one window constant')
  assert.ok(/PARENT_VIEWER_ROLES/.test(pv), 'one viewer-role set')
  assert.ok(/function weeklyParentViewCount/.test(pv), 'one shared count fn')
  // viewSummary uses the shared count (so the tile == the teaser basis).
  assert.ok(/weeklyParentViewCount\(/.test(pv), 'viewSummary uses it')

  const dash = read('app/(site)/tutor/dashboard/page.tsx')
  assert.ok(/views\.thisWeek/.test(dash), 'tile shows the shared weekly count')
  assert.ok(/this week/.test(dash), 'labelled "this week"')

  const sweep = read('lib/conversionSweep.ts')
  assert.ok(/PARENT_VIEWER_ROLES/.test(sweep), 'teaser filters to parent/academy viewers')
  assert.ok(/viewer_id[^\n]*===\s*id/.test(sweep) && /never the tutor themselves/.test(sweep), 'teaser excludes self-views')
})

test('a profile view only notifies for a real parent/academy viewer', () => {
  // Recorded from the browser's beacon since push 3 (lib/profileViewRecord).
  const src = read('lib/profileViewRecord.ts')
  assert.ok(/viewerRole === 'parent'|'parent'.*viewerRole/.test(src), 'guards on parent')
  assert.ok(/notifyProfileViewed/.test(src), 'the notify call is guarded')
})

// ---------------------------------------------- STEP 4: notification dedupe -----

test('paused notifications are hidden from the feed AND the unread count', () => {
  const src = read('lib/notificationFeed.ts')
  const paused = /meta->>paused\.is\.null,meta->>paused\.neq\.true/g
  const hits = src.match(paused) || []
  assert.ok(hits.length >= 2, 'the paused filter is on both unreadCount and notificationPage')
})

test('an already-approved re-approval sends no new notification (idempotency guard present)', () => {
  const src = read('lib/tutorDocuments.ts')
  assert.ok(/alreadyApproved/.test(src), 'the no-op guard exists')
})

// ---------------------------------------------- STEP 5: complete-profile link --

// PR-17 E.2 supersedes #56: ONE progress number, "X of 16 steps done" — no %.
test('the name card links to complete-profile with "X of 16 steps done" until done, a green tick line after', () => {
  const src = read('components/tutor/TutorHeaderCard.tsx')
  assert.ok(/\{incomplete \? \(/.test(src), 'the link only while steps are left')
  assert.ok(/\{steps\.line\}/.test(src), 'the one progress line (PR-26: "Required: X of Y done")')
  assert.ok(/href="\/tutor\/complete-profile"/.test(src), 'opens the flow')
  assert.ok(!/\{completion\}%/.test(src), 'no separate %')
  assert.ok(/text-tm-green-deep">\{steps\.line\}/.test(src), 'green line when done (the ✓ is in the line)')
  assert.ok(!/پروفائل مکمل کریں/.test(src), 'no Urdu line under the completion label')
})

// ---------------------------------------------- STEP 6: mobile chat layout -----

test('the breadcrumb is hidden on the phone conversation view, one ← kept in the chat header', () => {
  const src = read('components/messages/InboxShell.tsx')
  assert.ok(/threadId \? 'hidden lg:block' : ''/.test(src), 'breadcrumb hidden on mobile thread')
  assert.ok(/aria-label="Back to conversations"/.test(src), 'the single ← back control')
  assert.ok(/lg:hidden/.test(src), 'the ← is mobile-only (desktop uses the two-pane)')
})

test('the Quick replies block is gone from the inbox (owner, 6 Oct 2026, item 1); the composer gets none', () => {
  const shell = read('components/messages/InboxShell.tsx')
  assert.ok(!/QuickRepliesEditor/.test(shell), 'no quick-reply editor in the inbox shell')
  assert.ok(shell.includes('quickReplies={[]}'), 'the conversation receives an empty quick-reply list')
  assert.ok(!/>\s*Quick replies\s*</.test(shell), 'no rendered "Quick replies" heading (a code comment may mention it)')
})

test('the Enter-to-send hint is hidden on phones', () => {
  const src = read('components/messages/Conversation.tsx')
  assert.ok(/id="composer-hint" className="hidden[^"]*sm:block/.test(src), 'hint is sm:block only')
})

test('the open conversation takes near-full viewport height on a phone; the list scrolls independently', () => {
  const shell = read('components/messages/InboxShell.tsx')
  assert.ok(/threadId \? 'h-\[calc\(100dvh-5rem\)\]' : 'h-\[calc\(100dvh-15rem\)\]'/.test(shell), 'taller when a thread is open on mobile')
  const conv = read('components/messages/Conversation.tsx')
  assert.ok(/min-h-0 flex-1 overflow-y-auto/.test(conv), 'the message list scrolls within the flex column')
})

test('bubbles use tighter vertical padding but keep the text size', () => {
  const src = read('components/messages/Conversation.tsx')
  assert.ok(/rounded-2xl px-3 py-1\.5/.test(src), 'py-1.5 bubbles')
})
