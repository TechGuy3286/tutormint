// scripts/test-pr26.ts — PR-26 (owner, 2 Dec 2026): onboarding Required vs
// Optional steps, clear dashes, "Required: X of Y done", the fee-screen line,
// resume at the first unfinished REQUIRED step. Pure rules + source checks;
// nothing here reads or writes the database.
//   npm run test:pr26
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { tutorProgressItems, tutorRequired, tutorRequiredItems } from '../lib/profileRequired'
import {
  NEW_FLOW_ORDER,
  optionalSteps,
  firstMissingStep,
  nextMissingAfter,
  onboardingStepsComplete,
  type FlowFacts,
} from '../lib/tutorFlow'
import {
  REQUIRED_COMPLETE_FEE_LINE,
  continueOnboardingLabel,
  continueStepLabel,
  dashLabel,
  dashState,
  firstOptionalLeft,
  nextItem,
  onboardingItemsDone,
  progressDashes,
  remainingChips,
  requiredProgressLine,
  stepProgress,
} from '../lib/onboarding/progressCore'
import { headerSteps, missingSummary } from '../lib/onboarding/missingItems'
import { PR26_SPLIT, requiredItemKeys } from '../lib/onboardingSettingsCore'
const REQ_KEYS = requiredItemKeys(PR26_SPLIT)

const src = (p: string) => readFileSync(p, 'utf8')
/** Source without comments, so a rule cannot pass on a comment. */
const code = (p: string) => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

const empty: FlowFacts = {
  fullName: 'A Tutor', gender: null, city: null, area: null, avatarUrl: null, headline: null, bio: null,
  experienceYears: null, hourlyRate: null, jobTypes: [], degreesCount: 0, degreeDocCount: 0, degrees: [],
  cnicNumber: null, cnicImagePath: null, subjectCount: 0, selfieDone: false, availabilityCount: 0,
  phoneVerified: false, whatsapp: null, feePaid: false, noDegreeYet: false, isSeed: false, isTeamAccount: false,
  isBanned: false, isSuspended: false, underReview: false, verificationStatus: null, imported: false, claimedAt: null,
}
/** Every REQUIRED step answered, no optional one, not paid. */
const requiredOnly: FlowFacts = {
  ...empty, gender: 'female', city: 'Lahore', area: 'DHA', subjectCount: 2, jobTypes: ['Home Tutor'],
  phoneVerified: true, whatsapp: '03000000000', cnicNumber: '0000000000000', cnicImagePath: 'y',
}
const everything: FlowFacts = {
  ...requiredOnly, hourlyRate: 5000, experienceYears: 2, degreesCount: 1, availabilityCount: 2,
  avatarUrl: 'x', selfieDone: true, headline: 't', bio: 'b',
}

test('the Required / Optional split (one list)', () => {
  const items = tutorProgressItems(empty, PR26_SPLIT)
  assert.deepEqual(items.filter((i) => i.required).map((i) => i.key),
    ['gender', 'city', 'area', 'subjects', 'jobtype', 'mobile', 'whatsapp', 'cnic_number', 'cnic_photos', 'verify'])
  assert.deepEqual(items.filter((i) => !i.required).map((i) => i.key),
    ['fee', 'experience', 'degree', 'availability', 'photo', 'selfie', 'tagline'])
  // The selfie is always a dash (optional) — in progress items, not completion items.
  assert.ok(items.some((i) => i.key === 'selfie'))
  assert.ok(!tutorRequiredItems(empty, PR26_SPLIT).some((i) => i.key === 'selfie'))
})

test('the flow optional steps mirror the item split exactly', () => {
  for (const i of tutorProgressItems(empty, PR26_SPLIT)) {
    assert.equal(optionalSteps(PR26_SPLIT).has(i.step), !i.required, `${i.key} (${i.step})`)
  }
  // The level screen is half of subjects; contact (mobile + WhatsApp) is required.
  assert.ok(!optionalSteps(PR26_SPLIT).has('level') && !optionalSteps(PR26_SPLIT).has('contact') && !optionalSteps(PR26_SPLIT).has('verify'))
  assert.ok(REQ_KEYS.has('cnic_photos') && !REQ_KEYS.has('photo') && !REQ_KEYS.has('selfie'))
})

test('profile completion % is unchanged by the split (16 items, selfie only once done)', () => {
  assert.equal(tutorRequired(empty, PR26_SPLIT).total, 16)
  assert.equal(tutorRequired(everything, PR26_SPLIT).total, 17)
  assert.equal(tutorRequired(requiredOnly, PR26_SPLIT).percent, Math.floor((9 / 16) * 100))
})

test('wording: Required: X of Y done → All required steps done ✓ · N optional left', () => {
  assert.equal(requiredProgressLine(stepProgress(tutorProgressItems(empty, PR26_SPLIT))), 'Required: 0 of 9 done')
  const half = stepProgress(tutorProgressItems({ ...empty, gender: 'male', city: 'Lahore', area: 'X', avatarUrl: 'x' }, PR26_SPLIT))
  assert.equal(requiredProgressLine(half), 'Required: 3 of 9 done', 'an optional step done never counts')
  const req = stepProgress(tutorProgressItems(requiredOnly, PR26_SPLIT))
  assert.equal(req.allRequiredDone, true)
  assert.equal(req.optionalLeft, 7)
  assert.equal(requiredProgressLine(req), 'All required steps done ✓ · 7 optional left')
  assert.equal(requiredProgressLine(stepProgress(tutorProgressItems(everything, PR26_SPLIT))), 'All required steps done ✓')
  // The fee is never counted in X of Y.
  assert.equal(req.requiredTotal, 9)
  assert.equal(stepProgress(tutorProgressItems({ ...requiredOnly, feePaid: true }, PR26_SPLIT)).requiredDone, 9)
  assert.equal(continueOnboardingLabel(half), 'Continue onboarding · Required: 3 of 9 done')
  assert.equal(missingSummary(requiredOnly, PR26_SPLIT).line, 'All required steps done ✓ · 7 optional left')
})

test('dash states: done navy, required grey, optional dotted, current highlighted', () => {
  const f: FlowFacts = { ...empty, gender: 'male', city: 'Lahore', avatarUrl: 'x' }
  const dashes = progressDashes(tutorProgressItems(f, PR26_SPLIT), 'area')
  const by = (k: string) => dashState(dashes.find((d) => d.key === k)!)
  assert.equal(by('gender'), 'done')
  assert.equal(by('photo'), 'done', 'an optional step done is solid navy too')
  assert.equal(by('area'), 'current')
  assert.equal(by('subjects'), 'required')
  assert.equal(by('cnic_photos'), 'required')
  assert.equal(by('experience'), 'optional')
  assert.equal(by('selfie'), 'optional')
  assert.equal(dashes.filter((d) => d.current).length, 1)
  assert.equal(dashLabel(dashes.find((d) => d.key === 'experience')!), 'Experience (optional, not done)')
  assert.equal(dashLabel(dashes.find((d) => d.key === 'gender')!), 'Gender (required, done)')
  const shell = code('components/onboarding/StepShell.tsx')
  assert.match(shell, /done: 'bg-tm-navy'/)
  assert.match(shell, /required: 'bg-gray-300'/)
  assert.match(shell, /optional: 'border border-dashed border-gray-400 bg-transparent'/)
})

test('every dash is tappable (done or not) and names its step', () => {
  const shell = code('components/onboarding/StepShell.tsx')
  assert.match(shell, /\{progress\.onJump && !d\.current \? \(/, 'not only done dashes')
  assert.match(shell, /onClick=\{\(\) => progress\.onJump\?\.\(d\.step\)\}/)
  assert.match(shell, /aria-label=\{`Open: \$\{name\}`\}/)
  assert.match(shell, /title=\{name\}/)
  assert.match(shell, /\{here\.label\} · \{here\.required \? 'Required' : 'Optional'\}/, 'the current step is named')
  const flow = code('components/tutor/NewOnboardingFlow.tsx')
  assert.match(flow, /dashes: progressDashes\(checklist\.steps, stepKey\)/)
  assert.match(flow, /onJump: \(step: FlowStepKey\) => \{ setFlowError\(null\); setStepKey\(step\) \}/)
})

test('resume goes to the first unfinished REQUIRED step; optional steps never block the fee', () => {
  // Stopped after subjects: job type is next (required).
  const a: FlowFacts = { ...empty, gender: 'f', city: 'Lahore', area: 'X', subjectCount: 1 }
  assert.equal(firstMissingStep(a, PR26_SPLIT, NEW_FLOW_ORDER), 'jobtype')
  // Stopped at the (optional) monthly fee: resume skips every optional step to Contact.
  const b: FlowFacts = { ...a, jobTypes: ['Home Tutor'] }
  assert.equal(firstMissingStep(b, PR26_SPLIT, NEW_FLOW_ORDER), 'contact')
  // Contact done, photo/selfie skipped: CNIC number.
  assert.equal(firstMissingStep({ ...b, phoneVerified: true, whatsapp: '03000000000' }, PR26_SPLIT, NEW_FLOW_ORDER), 'cnic_number')
  // Every required step done: the fee step, whatever is optional.
  assert.equal(firstMissingStep(requiredOnly, PR26_SPLIT, NEW_FLOW_ORDER), 'verify')
  assert.equal(nextItem(tutorProgressItems(requiredOnly, PR26_SPLIT))?.item.key, 'verify')
  // Onboarding is done once the required steps are (the fee is its own step).
  assert.equal(onboardingStepsComplete(requiredOnly, PR26_SPLIT), true)
  assert.equal(onboardingItemsDone(tutorProgressItems(requiredOnly, PR26_SPLIT)), true)
  assert.equal(onboardingStepsComplete({ ...requiredOnly, cnicImagePath: null }, PR26_SPLIT), false)
  // PR-35: walking forward skips After-fee steps (done later from the dashboard).
  assert.equal(nextMissingAfter(b, 'jobtype', PR26_SPLIT, NEW_FLOW_ORDER), 'contact')
  // Every optional step except the selfie (own button) gets "Add later".
  const flow = code('components/tutor/NewOnboardingFlow.tsx')
  assert.match(flow, /onAddLater=\{opts\.addLater \?\? \(stepKey !== 'final' && stepKey !== 'selfie' && isOptionalStep\(stepKey, split\)/)
  assert.match(code('components/onboarding/StepShell.tsx'), /data-add-later=""[\s\S]*?\{ADD_LATER_LABEL\}/)
})

test('the next step and chips: required first, optional marked', () => {
  const items = tutorProgressItems({ ...empty, gender: 'f', city: 'Lahore' }, PR26_SPLIT)
  const n = nextItem(items)!
  assert.equal(n.item.key, 'area')
  assert.equal(continueStepLabel(n), 'Continue: Add your teaching areas (required step 3 of 9)')
  const chips = remainingChips(items)
  const firstOptional = chips.findIndex((c) => !c.required)
  assert.ok(firstOptional > 0 && chips.slice(firstOptional).every((c) => !c.required), 'required chips first')
  assert.ok(!chips.some((c) => c.key === 'verify' || c.key === 'tagline'))
  assert.equal(firstOptionalLeft(tutorProgressItems(requiredOnly, PR26_SPLIT))?.key, 'fee')
  const h = headerSteps(missingSummary(requiredOnly, PR26_SPLIT))
  assert.deepEqual(h, { done: 9, total: 9, line: 'All required steps done ✓ · 7 optional left', allRequiredDone: true, optionalHref: '/tutor/complete-profile?step=fee' })
})

test('fee screen: the reassurance line once every required step is done, no price', () => {
  assert.equal(REQUIRED_COMPLETE_FEE_LINE, 'Your required steps are complete. Optional steps can be finished any time.')
  assert.ok(!/Rs|\d/.test(REQUIRED_COMPLETE_FEE_LINE))
  const flow = code('components/tutor/NewOnboardingFlow.tsx')
  assert.match(flow, /requiredDone=\{checklist\.progress\.allRequiredDone\}/)
  assert.match(flow, /\{requiredDone && \([\s\S]*?\{REQUIRED_COMPLETE_FEE_LINE\}[\s\S]*?<Link href=\{payChoiceHref\('verified', returnTo\)\}/, 'above the button')
})

test('the same wording on the dashboard, its next-step card, the bell and View as', () => {
  const card = code('components/tutor/NextStepCard.tsx')
  assert.match(card, /continueOnboardingLabel\(prog\)/)
  assert.match(card, /\{requiredProgressLine\(prog\)\}/)
  assert.match(card, /' · Optional'/)
  assert.match(code('components/tutor/TutorHeaderCard.tsx'), /\{steps\.line\}/)
  assert.match(code('app/(site)/tutor/dashboard/page.tsx'), /const stepItems = whatsMissing\?\.summary\.steps \?\? \[\]/)
  assert.match(code('app/(site)/tutor/dashboard/page.tsx'), /const steps = headerSteps\(whatsMissing\?\.summary\)/)
  assert.match(code('app/admin/view-as/[id]/page.tsx'), /steps=\{headerSteps\(whatsMissing\?\.summary\)\}/)
  assert.match(code('lib/onboardingNotice.ts'), /continueOnboardingLabel\(stepProgress\(items\)\)/)
  assert.match(code('components/tutor/WhatsMissing.tsx'), /\{line\}/)
  // "X of 16" is gone from what tutors read.
  for (const p of ['components/tutor/NextStepCard.tsx', 'components/tutor/TutorHeaderCard.tsx', 'components/tutor/WhatsMissing.tsx', 'components/onboarding/StepShell.tsx', 'lib/onboarding/progressCore.ts']) {
    assert.ok(!/steps done`|of 16/.test(code(p)), p)
  }
})
