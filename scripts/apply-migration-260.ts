/**
 * scripts/apply-migration-260.ts — applies supabase/migrations/260_pr38_matching_paid_candidates.sql.
 * One transaction; without --apply it rolls back. Writes NO row: it adds the
 * admin_matching_paid_candidates() pre-filter (service role only). After a dry
 * run it re-reads production in a fresh, read-only session and fails unless
 * nothing changed.
 *
 * Proves inside the transaction: re-runs cleanly; the function is not
 * executable by anon / authenticated; for TM-4023 it returns only paid tutors
 * and no more than migration 259's pre-filter over the same rows (counts only).
 *   npx tsx --env-file=.env.local scripts/apply-migration-260.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

const conn = () => new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 120000 })

async function snapshot() {
  const c = conn()
  await c.connect()
  try {
    await c.query('set default_transaction_read_only = on')
    return (
      await c.query(`select
        (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'admin_matching_paid_candidates')::int fn,
        (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'admin_matching_tutor_candidates')::int old_fn,
        (select count(*) from tuition_match_sends)::int sends,
        (select count(*) from profiles)::int profiles`)
    ).rows[0] as { fn: number; old_fn: number; sends: number; profiles: number }
  } finally {
    await c.end()
  }
}

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/260_pr38_matching_paid_candidates.sql', 'utf8')
  const before = await snapshot()
  console.log(`before: function ${before.fn}, PR-37 function ${before.old_fn}`)

  const c = conn()
  await c.connect()
  await c.query('begin')
  try {
    await c.query(`set local lock_timeout = '10s'`)
    const one = async (q: string, p: unknown[] = []) => (await c.query(q, p)).rows[0]
    await c.query(sql)
    await c.query(sql) // idempotent
    console.log('✓ re-runs cleanly')

    const sig = 'public.admin_matching_paid_candidates(uuid, integer[], text)'
    const fx = await one(`select has_function_privilege('anon', '${sig}', 'execute') a, has_function_privilege('authenticated', '${sig}', 'execute') b`)
    assert.equal(fx.a, false)
    assert.equal(fx.b, false)
    console.log('✓ the pre-filter is service-role only')

    const job = await one(`select id, city from jobs where ref_id = 'TM-4023'`)
    if (job) {
      const ids = (await c.query(`select master_id from job_subjects where job_id = $1`, [job.id])).rows.map((r: { master_id: number }) => r.master_id)
      const t0 = Date.now()
      const n = (await one(`select count(*)::int n from admin_matching_paid_candidates($1, $2, $3)`, [job.id, ids, job.city])).n
      const ms = Date.now() - t0
      const old = (await one(`select count(*)::int n from admin_matching_tutor_candidates($1, $2)`, [job.id, job.city])).n
      const unpaid = (await one(`select count(*)::int n from admin_matching_paid_candidates($1, $2, $3) c join tutor_profiles tp on tp.id = c.tutor_id where tp.verified_fee_paid_at is null`, [job.id, ids, job.city])).n
      assert.equal(unpaid, 0, 'paid tutors only')
      assert.ok(n <= old, 'never more than the PR-37 pre-filter over the same rows')
      console.log(`✓ TM-4023: ${n} paid candidates (PR-37 pre-filter ${old}) in ${ms} ms`)
    }

    if (apply) {
      await c.query('commit')
      console.log('APPLIED migration 260')
    } else {
      await c.query('rollback')
      console.log('DRY RUN — rolled back')
    }
  } catch (e) {
    await c.query('rollback').catch(() => {})
    throw e
  } finally {
    await c.end()
  }

  const final = await snapshot()
  if (!apply) {
    assert.deepEqual(final, before, 'a dry run changed production')
    console.log('✓ production unchanged after the dry run')
  } else {
    assert.equal(final.fn, 1)
    assert.equal(final.old_fn, before.old_fn)
    assert.equal(final.sends, before.sends)
    assert.equal(final.profiles, before.profiles)
    console.log(`after: function ${final.fn}; PR-37 function, sends and profiles unchanged`)
  }
}

main().catch((e) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
