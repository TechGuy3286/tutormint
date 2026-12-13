/**
 * scripts/apply-migration-254.ts — applies supabase/migrations/254_pr31_tuition_pause_setting.sql.
 * One transaction; without --apply it rolls back. Proves: re-runs cleanly; the
 * setting row is 20 (today's rule, nothing changes on apply); the Owner-only
 * restrictive policies exist; the Extend columns exist at 0 on every tuition
 * (no pause date moves); admin_forward_details returns the same row counts as
 * the direct reads for a sample; anon / authenticated cannot run it.
 * Counts / yes-no only.
 *   npx tsx --env-file=.env.local scripts/apply-migration-254.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/254_pr31_tuition_pause_setting.sql', 'utf8')
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 120000 })
  await c.connect()
  await c.query('begin')
  try {
    await c.query(`set local lock_timeout = '10s'`)
    const one = async (q: string, p: unknown[] = []) => (await c.query(q, p)).rows[0]
    const before = await one(`select value from app_settings where key = 'tuitions.pause_after_days'`).catch(() => null)
    await c.query(sql)
    await c.query(sql) // re-runnable
    const v = await one(`select value from app_settings where key = 'tuitions.pause_after_days'`)
    console.log(`setting row: ${before ? 'already there' : 'added'} · value ${JSON.stringify(v.value)}`)
    assert.equal(Number(String(v.value).replace(/"/g, '')), 20)

    const pol = await one(`select count(*)::int n from pg_policies where tablename = 'app_settings' and policyname like 'app_settings_pause_days_owner_%' and permissive = 'RESTRICTIVE'`)
    assert.equal(pol.n, 3, 'three restrictive policies')
    console.log('Owner-only restrictive policies: 3')

    const ext = await one(`select count(*)::int n, count(*) filter (where pause_extend_days <> 0 or pause_extend_base is not null)::int moved from jobs`)
    assert.equal(ext.moved, 0)
    console.log(`Extend columns on ${ext.n} tuitions, all 0 — no pause date moves`)
    const trg = await one(`select count(*)::int n from pg_trigger where tgname = 'jobs_guard_pause_extend' and not tgisinternal`)
    assert.equal(trg.n, 1)

    const jobIds = (await c.query(`select id from jobs order by created_at desc limit 40`)).rows.map((r: { id: string }) => r.id)
    const tutorIds = (await c.query(`select tutor_id from (select tutor_id, max(created_at) m from applications group by tutor_id order by m desc limit 60) t`)).rows.map((r: { tutor_id: string }) => r.tutor_id)
    const d = (await one(`select public.admin_forward_details($1::uuid[], $2::uuid[]) d`, [jobIds, tutorIds])).d
    const direct = {
      jobs: (await one(`select count(*)::int n from jobs where id = any($1::uuid[])`, [jobIds])).n,
      job_subjects: (await one(`select count(*)::int n from job_subjects where job_id = any($1::uuid[])`, [jobIds])).n,
      tutor_profiles: (await one(`select count(*)::int n from tutor_profiles where id = any($1::uuid[])`, [tutorIds])).n,
      tutor_subjects: (await one(`select count(*)::int n from tutor_subjects where tutor_id = any($1::uuid[])`, [tutorIds])).n,
    }
    for (const [k, n] of Object.entries(direct)) assert.equal((d[k] as unknown[]).length, n, k)
    console.log(`admin_forward_details agrees on a sample (${jobIds.length} tuitions, ${tutorIds.length} tutors): ${Object.entries(direct).map(([k, n]) => `${k} ${n}`).join(', ')}`)

    for (const role of ['anon', 'authenticated']) {
      const ok = (await one(`select has_function_privilege($1, 'public.admin_forward_details(uuid[], uuid[])', 'execute') ok`, [role])).ok
      assert.equal(ok, false, `${role} may not run admin_forward_details`)
    }
    console.log('anon / authenticated: no execute')

    if (apply) {
      await c.query('commit')
      console.log('APPLIED')
    } else {
      await c.query('rollback')
      console.log('dry run — rolled back')
    }
  } catch (e) {
    await c.query('rollback').catch(() => {})
    throw e
  } finally {
    await c.end()
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
