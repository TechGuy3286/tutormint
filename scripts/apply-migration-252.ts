/**
 * scripts/apply-migration-252.ts — applies supabase/migrations/252_pr30_staff_claims_applications_rpc.sql.
 * One transaction; without --apply it rolls back. Proves: the migration re-runs
 * cleanly; 'former_staff' is an allowed claim release reason; both read
 * functions run, return the expected keys and row counts that match direct
 * reads; anon / authenticated may not execute them. Counts / yes-no only.
 *   npx tsx --env-file=.env.local scripts/apply-migration-252.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/252_pr30_staff_claims_applications_rpc.sql', 'utf8')
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 120000 })
  await c.connect()
  await c.query('begin')
  try {
    await c.query(`set local lock_timeout = '10s'`)
    await c.query(sql)
    await c.query(sql) // re-runnable

    const def = (await c.query(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'member_work_claims_release_reason_check'`)).rows
    assert.equal(def.length, 1)
    assert.ok(def[0].d.includes('former_staff'), 'former_staff allowed')
    console.log('member_work_claims: former_staff is an allowed release reason')

    const t0 = Date.now()
    const b = (await c.query(`select public.admin_applications_board() b`)).rows[0].b
    const ms = Date.now() - t0
    const keys = ['apps', 'tutors', 'tutor_profiles', 'erasing', 'owners', 'owner_names', 'jobs', 'views', 'follow_ups', 'contacts', 'parents', 'consents']
    for (const k of keys) assert.ok(Array.isArray(b[k]), `board.${k}`)
    const live = Number((await c.query(`select count(*) n from applications where withdrawn_at is null and job_id is not null`)).rows[0].n)
    assert.equal(b.apps.length, live, 'every live application')
    console.log(`admin_applications_board: ${b.apps.length} applications, ${b.jobs.length} tuitions, ${b.follow_ups.length} follow-ups, in ${ms} ms`)

    const f = (await c.query(`select public.admin_forward_inputs() f`)).rows[0].f
    for (const k of ['apps', 'access', 'reveals', 'hidden', 'tutors', 'profiles', 'forwards', 'outcomes']) assert.ok(Array.isArray(f[k]), `forward.${k}`)
    const all = Number((await c.query(`select count(*) n from applications`)).rows[0].n)
    const acc = Number((await c.query(`select count(*) n from tuition_access`)).rows[0].n)
    assert.equal(f.apps.length, all)
    assert.equal(f.access.length, acc)
    console.log(`admin_forward_inputs: ${f.apps.length} applications, ${f.access.length} access rows`)

    for (const fn of ['admin_applications_board()', 'admin_forward_inputs()']) {
      for (const role of ['anon', 'authenticated']) {
        const ok = (await c.query(`select has_function_privilege($1, 'public.${fn}', 'execute') ok`, [role])).rows[0].ok
        assert.equal(ok, false, `${role} may not run ${fn}`)
      }
    }
    console.log('anon / authenticated: no execute on either function')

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
