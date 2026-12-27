/**
 * scripts/report-pr37-matching.ts — READ-ONLY (PR-37, PR-38). Loads the
 * "Matching tutors" box exactly as the API does for the given tuitions and
 * prints COUNTS and the load time only — never a name, number or id. Writes
 * nothing (the box's loader only reads; no send is made).
 *   npx tsx --conditions=react-server --env-file=.env.local scripts/report-pr37-matching.ts TM-4023 TM-4022
 * A tuition is given by its TM reference.
 */
import { createClient } from '@supabase/supabase-js'

import { loadMatchingTutors } from '../lib/matchingTutors'
import { countsLine, type MatchRow } from '../lib/matchingTutorsCore'

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

const reasonKind = (r: MatchRow) => (r.reason ?? '').split(':')[0]

async function main() {
  const refs = process.argv.slice(2).filter((a) => /^TM-\d+$/.test(a))
  for (const ref of refs.length ? refs : ['TM-4023', 'TM-4022']) {
    const { data: j } = await admin.from('jobs').select('id, city, teaching_mode, gender_preference, status').eq('ref_id', ref).maybeSingle()
    if (!j) {
      console.log(`${ref}: not found`)
      continue
    }
    // Warm run (first connection / plan, taxonomy cache), then three timed runs.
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
    const all = [...s.exact, ...s.close]
    const byReason = new Map<string, number>()
    for (const r of s.close) byReason.set(reasonKind(r), (byReason.get(reasonKind(r)) ?? 0) + 1)
    const reasons = [...byReason].map(([k, n]) => `${k} ${n}`).join(', ') || 'none'
    console.log(`${ref} (${j.city}, ${j.gender_preference ?? 'no preference'}, ${j.teaching_mode})`)
    console.log(`  ${countsLine(s)}`)
    console.log(`  close matches by reason: ${reasons}`)
    console.log(`  opted out: ${all.filter((r) => r.optedOut).length} · gender not set: ${all.filter((r) => r.genderNotSet).length} · using mobile: ${all.filter((r) => r.usingMobile).length} · no number: ${all.filter((r) => !r.hasNumber).length} · same area: ${all.filter((r) => r.sameArea).length}`)
    console.log(`  load ${times.join(' / ')} ms (cold first run not timed)`)
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : 'failed')
  process.exit(1)
})
