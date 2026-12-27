// scripts/dataop-pr36-onboarding-state.ts — PR-36 item 6: recalculate EVERY
// paid tutor's stored "every Before-fee step done" flag (tutor_onboarding_state,
// a DERIVED table — lib/onboardingState) now, against the Owner's saved Tutor
// onboarding settings, instead of the 5-minute job's batches. Member data is
// never changed: only the derived rows are rewritten.
//
//   npx tsx --conditions=react-server --env-file=.env.local scripts/dataop-pr36-onboarding-state.ts          (dry run: counts only)
//   ALLOW_SEED_ON_PRODUCTION=1 npx tsx --conditions=react-server --env-file=.env.local scripts/dataop-pr36-onboarding-state.ts --apply --confirm=<ref>
//
// Counts only — no name, number or id printed. A tutor whose flag moves has
// their rank-cache row refreshed here (a database call); their profile page
// and the tutor listings rebuild on the site's own rules (the 24 h limit, or
// the 5-minute job) — the script cannot reach the site's page cache.

import { guardWrites } from './target'
import { createAdminClient } from '../lib/supabase/admin'
import { pageAll } from '../lib/pageAll'
import { loadOnboardingSplit } from '../lib/onboardingSettings'
import { computeOnboardingState, refreshOnboardingState } from '../lib/onboardingState'
import { refreshRankCacheFor } from '../lib/rankCache'

async function main() {
  const apply = process.argv.includes('--apply')
  await guardWrites({
    scriptName: 'dataop-pr36-onboarding-state',
    env: process.env as Record<string, string>,
    action: "rewrite every paid tutor's derived tutor_onboarding_state row (the Before-fee flag) from the saved settings",
    dryRun: !apply,
  })
  const admin = createAdminClient()
  if (!admin) throw new Error('no service role')
  const split = await loadOnboardingSplit()
  const ids = (await pageAll<{ id: string }>((f, t) => admin.from('tutor_profiles').select('id').not('verified_fee_paid_at', 'is', null).order('id').range(f, t))).map((r) => r.id)
  console.log(`Paid tutors: ${ids.length} · CNIC photos ${split.cnic_photos === 'after' ? 'After fee' : 'Before fee'}`)

  let checked = 0
  let wouldChange = 0
  let doneNow = 0
  for (let i = 0; i < ids.length; i += 300) {
    const r = await computeOnboardingState(ids.slice(i, i + 300), split)
    checked += r.checked
    wouldChange += r.changed.length
    doneNow += r.writes.filter((w) => w.before_fee_done === true).length
  }
  console.log(`Checked ${checked} · flag "every Before-fee step done" true: ${doneNow} · would change: ${wouldChange}`)
  if (!apply) {
    console.log('Dry run — nothing written.')
    return
  }

  let written = 0
  const changed: string[] = []
  for (let i = 0; i < ids.length; i += 300) {
    const r = await refreshOnboardingState(ids.slice(i, i + 300), split, { revalidate: false })
    written += r.checked
    changed.push(...r.changed)
  }
  for (let i = 0; i < changed.length; i += 200) await refreshRankCacheFor(changed.slice(i, i + 200))
  console.log(`Recalculated ${written} paid tutors · flags changed: ${changed.length} (rank-cache rows refreshed)`)
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error('FAILED:', e instanceof Error ? e.message : e)
    process.exit(1)
  },
)
