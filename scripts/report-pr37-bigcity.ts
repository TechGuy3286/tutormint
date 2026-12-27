/**
 * scripts/report-pr37-bigcity.ts — READ-ONLY (PR-37). Finds the open tuitions
 * with the most matching candidates (Lahore and online) and times the box for
 * them. Counts and times only — never a name, number or id.
 *   npx tsx --conditions=react-server --env-file=.env.local scripts/report-pr37-bigcity.ts
 */
import { createClient } from '@supabase/supabase-js'

import { loadMatchingTutors } from '../lib/matchingTutors'

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

async function main() {
  const { data: jobs } = await admin.from('jobs').select('id, ref_id, city, teaching_mode').eq('status', 'open').in('city', ['Lahore', 'Karachi']).order('created_at', { ascending: false }).limit(40)
  const sized: { id: string; ref: string; city: string; mode: string; n: number }[] = []
  for (const j of jobs ?? []) {
    const online = /online/i.test(String(j.teaching_mode ?? ''))
    const { data } = await admin.rpc('admin_matching_tutor_candidates', { p_job: j.id, p_city: online ? null : j.city })
    sized.push({ id: j.id as string, ref: j.ref_id as string, city: j.city as string, mode: String(j.teaching_mode), n: (data ?? []).length })
  }
  sized.sort((a, b) => b.n - a.n)
  for (const j of sized.slice(0, 3)) {
    await loadMatchingTutors(j.id)
    const times: number[] = []
    let last = null as Awaited<ReturnType<typeof loadMatchingTutors>>
    for (let i = 0; i < 3; i++) {
      const t0 = Date.now()
      last = await loadMatchingTutors(j.id)
      times.push(Date.now() - t0)
    }
    const s = last && last.open ? last.sections : null
    console.log(`${j.ref} (${j.city}, ${j.mode}): ${j.n} candidates → ${s ? s.paid.length : 0} paid · ${s ? s.unpaid.length : 0} not paid yet · load ${times.join(' / ')} ms`)
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : 'failed')
  process.exit(1)
})
