// scripts/report-pr35-stuck.ts — READ-ONLY. PR-35: how many unpaid tutors stuck
// in onboarding reach the fee screen sooner with the default Tutor onboarding
// settings than with the PR-26 rule, and how many go straight to the fee
// screen on their next visit. Counts only — no name, number or id printed.
//   npx tsx --conditions=react-server --env-file=.env.local scripts/report-pr35-stuck.ts

import { stuckUnpaidFacts, remainingBeforeFee } from '../lib/onboardingSettings'
import { DEFAULT_SPLIT, PR26_SPLIT, previewCounts } from '../lib/onboardingSettingsCore'

async function main() {
  const stuck = await stuckUnpaidFacts(PR26_SPLIT, DEFAULT_SPLIT)
  const facts = [...stuck.values()]
  const p = previewCounts(facts, remainingBeforeFee, PR26_SPLIT, DEFAULT_SPLIT)
  const stuckOld = facts.filter((f) => remainingBeforeFee(f, PR26_SPLIT) > 1).length
  const stuckNew = facts.filter((f) => remainingBeforeFee(f, DEFAULT_SPLIT) > 1).length
  const straightToFee = facts.filter((f) => remainingBeforeFee(f, PR26_SPLIT) > 1 && remainingBeforeFee(f, DEFAULT_SPLIT) === 1).length
  console.log(`Unpaid tutors with a Before-fee step left under the PR-26 rule: ${stuckOld}`)
  console.log(`  …under the PR-35 defaults: ${stuckNew}`)
  console.log(`Would reach the fee screen sooner with the defaults: ${p.sooner}`)
  console.log(`Would reach it later: ${p.later}`)
  console.log(`Go straight to the fee screen on their next visit: ${straightToFee}`)
  console.log(`Preview line: ${p.message}`)
}

main().catch((e) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
