/**
 * scripts/apply-migration-251.ts — applies supabase/migrations/251_pr29_speed.sql.
 * One transaction; without --apply it rolls back. Proves: the migration
 * re-runs cleanly; both admin_audit_log indexes exist; the planner uses an
 * index (not a sequential scan) for the Team activity posting read; the rank
 * cache job is scheduled every 2 minutes, exactly once. Counts / yes-no only.
 *   npx tsx --env-file=.env.local scripts/apply-migration-251.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/251_pr29_speed.sql', 'utf8')
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 120000 })
  await c.connect()
  await c.query('begin')
  try {
    await c.query(`set local lock_timeout = '10s'`)
    await c.query(sql)
    await c.query(sql) // re-runnable

    const idx = (await c.query(`select indexname from pg_indexes where schemaname = 'public' and tablename = 'admin_audit_log' and indexname in ('admin_audit_log_action_actor_idx', 'admin_audit_log_action_target_idx')`)).rows
    assert.equal(idx.length, 2, 'both indexes')
    console.log('admin_audit_log: (action, actor_id) and (action, target_id) indexes present')

    await c.query('analyze public.admin_audit_log')
    const plan = (await c.query(`explain select id, actor_id, created_at, target_id from public.admin_audit_log where action = 'job.post' and actor_id = any(array[gen_random_uuid()]) order by id`)).rows
      .map((r: Record<string, string>) => r['QUERY PLAN'])
      .join('\n')
    assert.ok(!/Seq Scan on admin_audit_log/.test(plan), 'posting read uses an index')
    console.log('posting read plan: index, no sequential scan')

    const jobs = (await c.query(`select schedule from cron.job where jobname = 'tm-rank-cache-refresh'`)).rows
    assert.equal(jobs.length, 1, 'one rank cache job')
    assert.equal(jobs[0].schedule, '*/2 * * * *')
    console.log('tm-rank-cache-refresh: every 2 minutes, scheduled once')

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
