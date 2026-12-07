// scripts/dataop-pr28-school-voice.ts (PR-28 Part F, owner 7 Dec 2026).
//
// Open teacher-type tuitions that name NO school and whose description speaks
// as a parent ("our child"…). Only those whose Mode is At school / At academy /
// At school or academy are rewritten (lib/tuitionVoiceCore
// unnamedSchoolCandidate); Home / Online ones are left and counted.
//
//   (no flag)          READ-ONLY, local: counts and job codes — never a
//                      description, phone or name.
//   --remote           dry run on production (/api/internal/pr28-school-voice):
//                      the proposed descriptions, nothing written. Needs the deploy.
//   --remote --apply   rewrites the description only, one audit row each.
//
//   npx tsx --env-file=.env.local scripts/dataop-pr28-school-voice.ts [--remote [--apply]]
import { createClient } from '@supabase/supabase-js'
import { hasParentVoice, institutionName, isAiWritten, isInstitutionPost, unnamedSchoolCandidate } from '../lib/tuitionVoiceCore'
import { tuitionMode } from '../lib/tuitionModeCore'
import { hasNumberLeft } from '../lib/postRedactCore'

async function local() {
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
  const rows: Record<string, unknown>[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('jobs').select('id, ref_id, title, description, teaching_mode, city').eq('status', 'open').order('id').range(from, from + 999)
    if (error) throw new Error(error.message)
    rows.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }
  const v = (r: Record<string, unknown>) => ({ jobType: r.teaching_mode as string, title: r.title as string, city: r.city as string })
  const unnamed = rows.filter((r) => isInstitutionPost(v(r)) && !institutionName(v(r)) && hasParentVoice(r.description as string))
  const todo = unnamed.filter((r) => unnamedSchoolCandidate({ ...v(r), description: r.description as string, mode: tuitionMode(v(r)) }))
  const ids = todo.map((r) => r.id as string)
  const { data: src } = ids.length ? await db.from('tuition_post_sources').select('job_id, source').in('job_id', ids) : { data: [] }
  const source = new Map((src ?? []).map((s) => [s.job_id as string, s.source as 'ai' | 'manual']))
  const ai = todo.filter((r) => isAiWritten(r.description as string, source.get(r.id as string) ?? null))
  const numbers = ai.filter((r) => hasNumberLeft((r.description as string) ?? ''))
  console.log(
    `open: ${rows.length} · teacher posts with no school name in parent voice: ${unnamed.length} · ` +
      `school Mode (to rewrite): ${todo.length} · Home/Online left: ${unnamed.length - todo.length} · ` +
      `AI-written ${ai.length} (number-shaped text, skipped: ${numbers.length}) · staff-written left ${todo.length - ai.length}`,
  )
  for (const r of unnamed) console.log(`${r.ref_id} | ${r.teaching_mode} | ${tuitionMode(v(r))} | ${todo.includes(r) ? (ai.includes(r) ? 'AI-written' : 'staff-written') : 'left'}`)
}

async function remote(apply: boolean) {
  const res = await fetch('https://www.tutormint.org/api/internal/pr28-school-voice', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ apply }),
  })
  const json = await res.json()
  console.log(JSON.stringify(json, null, 2))
}

const args = process.argv.slice(2)
;(args.includes('--remote') ? remote(args.includes('--apply')) : local()).catch((e) => {
  console.error(String(e))
  process.exit(1)
})
