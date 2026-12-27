/**
 * scripts/report-pr37-steps.ts — READ-ONLY (PR-37). Times each read behind the
 * Matching tutors box for one tuition (counts and milliseconds only).
 *   npx tsx --conditions=react-server --env-file=.env.local scripts/report-pr37-steps.ts TM-4023
 */
import { createClient } from '@supabase/supabase-js'

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

async function time<T>(label: string, f: () => PromiseLike<T>): Promise<T> {
  const t0 = Date.now()
  const r = await f()
  console.log(`${label.padEnd(28)} ${Date.now() - t0} ms`)
  return r
}

async function main() {
  const ref = process.argv[2] ?? 'TM-4023'
  await time('warm (one select)', () => admin.from('jobs').select('id').limit(1))
  const { data: j } = await time('job', () => admin.from('jobs').select('id, city').eq('ref_id', ref).maybeSingle())
  if (!j) return
  await time('job_subjects', () => admin.from('job_subjects').select('master_id').eq('job_id', j.id))
  const { data: cand } = await time('rpc candidates', () => admin.rpc('admin_matching_tutor_candidates', { p_job: j.id, p_city: j.city }))
  const ids = ((cand ?? []) as { tutor_id: string }[]).map((r) => r.tutor_id)
  console.log('candidates', ids.length)
  await time('tutor_profiles', () => admin.from('tutor_profiles').select('id, verified_fee_paid_at, city, job_types, gender').in('id', ids))
  await time('profiles', () => admin.from('profiles').select('id, full_name').in('id', ids))
  await time('tutor_subjects', () => admin.from('tutor_subjects').select('tutor_id, master_id').in('tutor_id', ids))
  await time('account_erasures', () => admin.from('account_erasures').select('id').in('member_id', ids))
  await time('admin_list_rows (json paths)', () =>
    admin.from('admin_list_rows').select('member_id, last:row->pipe->>lastActiveAt, badge:row->pipe->>badge, plan:tags->>plan').eq('list', 'people:tutor').in('member_id', ids),
  )
  await time('tuition_match_sends', () => admin.from('tuition_match_sends').select('tutor_id').eq('job_id', j.id))
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : 'failed')
  process.exit(1)
})
