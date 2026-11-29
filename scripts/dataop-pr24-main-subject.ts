// scripts/dataop-pr24-main-subject.ts (owner, 29 Nov 2026 — PR-24 Part A).
// Backfills tutor_main_subjects for every tutor with subjects (lib/mainSubject
// refreshMainSubjects — the same rule as the save paths and the cron). A hand
// pick is kept. Without --apply it only prints counts by source; nothing
// personal is printed (counts, plus one named public profile's result).
//   npx tsx --conditions=react-server --env-file=.env.local scripts/dataop-pr24-main-subject.ts [--apply]
import { guardWrites } from './target'
import { createAdminClient } from '../lib/supabase/admin'
import { pageAll } from '../lib/pageAll'
import { readStoredMain, refreshMainSubjects } from '../lib/mainSubject'

async function main() {
  const apply = process.argv.includes('--apply')
  await guardWrites({ scriptName: 'dataop-pr24-main-subject', env: process.env as Record<string, string>, action: 'write each tutor’s main subject (tutor_main_subjects)', dryRun: !apply })
  const admin = createAdminClient()
  if (!admin) throw new Error('no service role')
  const ids = (await pageAll<{ id: string }>((f, t) => admin.from('tutor_profiles').select('id').order('id').range(f, t))).map((r) => r.id)
  const before = await readStoredMain(admin, ids)
  const bySource: Record<string, number> = {}
  let chosenN = 0
  let changedN = 0
  for (let i = 0; i < ids.length; i += 150) {
    const part = ids.slice(i, i + 150)
    const r = await refreshMainSubjects(part, { admin, revalidate: false, dryRun: !apply })
    chosenN += r.chosen.size
    changedN += r.changed.length
    for (const v of r.chosen.values()) bySource[v.source] = (bySource[v.source] ?? 0) + 1
  }
  console.log(`tutors: ${ids.length} · with a main subject: ${chosenN} · no subjects: ${ids.length - chosenN} · stored before: ${before.size} · new/changed: ${changedN}`)
  console.log('by source:', JSON.stringify(bySource))
  // The profile that started this (public page): its result.
  const { data: s } = await admin.from('tutor_profiles').select('id').eq('slug', 'sidra-noorkhan-tutor').maybeSingle()
  if (s) {
    const r = await refreshMainSubjects([s.id as string], { admin, revalidate: false, dryRun: true })
    const c = r.chosen.get(s.id as string)
    if (c) {
      const { data: m } = await admin.from('taxonomy_master').select('subject_slug, level_slug').eq('id', c.masterId).maybeSingle()
      console.log(`/tutor/sidra-noorkhan-tutor → ${m?.subject_slug ?? m?.level_slug} (${m?.level_slug}) · source ${c.source}`)
    }
  }
  console.log(apply ? '✓ written' : 'dry run — nothing written. Re-run with --apply.')
}
main().catch((e) => {
  console.error('✗', e instanceof Error ? e.message : 'failed')
  process.exit(1)
})
