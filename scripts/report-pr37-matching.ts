/**
 * scripts/report-pr37-matching.ts — READ-ONLY (PR-37). Loads the "Matching
 * tutors" box exactly as the API does for the given tuitions and prints COUNTS
 * and the load time only — never a name, number or id. Writes nothing (the
 * box's loader only reads; no send is made).
 *   npx tsx --conditions=react-server --env-file=.env.local scripts/report-pr37-matching.ts TM-4023 TM-4022
 * A tuition is given by its TM reference.
 */
import { createClient } from '@supabase/supabase-js'

import { loadMatchingTutors } from '../lib/matchingTutors'

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

async function main() {
  const refs = process.argv.slice(2).filter((a) => /^TM-\d+$/.test(a))
  for (const ref of refs.length ? refs : ['TM-4023', 'TM-4022']) {
    const { data: j } = await admin.from('jobs').select('id, city, teaching_mode, gender_preference, status').eq('ref_id', ref).maybeSingle()
    if (!j) {
      console.log(`${ref}: not found`)
      continue
    }
    // Warm run (first connection / plan), then three timed runs.
    await loadMatchingTutors(j.id as string)
    const times: number[] = []
    let last = null as Awaited<ReturnType<typeof loadMatchingTutors>>
    for (let i = 0; i < 3; i++) {
      const t0 = Date.now()
      last = await loadMatchingTutors(j.id as string)
      times.push(Date.now() - t0)
    }
    if (!last || !last.open) {
      console.log(`${ref}: not open (${last ? last.status : 'none'})`)
      continue
    }
    const s = last.sections
    const sent = [...s.paid, ...s.unpaid].filter((r) => r.sent).length
    const sameArea = [...s.paid, ...s.unpaid].filter((r) => r.sameArea).length
    console.log(
      `${ref} (${j.city}, ${j.gender_preference ?? 'no preference'}, ${j.teaching_mode}): ${s.paid.length} paid · ${s.unpaid.length} not paid yet · ${sent} already sent · ${sameArea} same area · load ${times.join(' / ')} ms`,
    )
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : 'failed')
  process.exit(1)
})
