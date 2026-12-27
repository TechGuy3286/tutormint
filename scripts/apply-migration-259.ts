/**
 * scripts/apply-migration-259.ts — applies supabase/migrations/259_pr37_matching_tutors.sql.
 * One transaction; without --apply it rolls back. Writes NO member row and NO
 * send: it widens the member_follow_ups source check ('tuition_match'), adds
 * the empty tuition_match_sends table (service role only) and the
 * admin_matching_tutor_candidates() pre-filter (service role only). After a
 * dry run it re-reads production in a fresh, read-only session and fails
 * unless nothing changed.
 *
 * Proves inside the transaction: re-runs cleanly; the table is empty, RLS on,
 * no privilege for anon / authenticated; the function is not executable by
 * anon / authenticated and runs for TM-4023 (count only); every existing
 * member_follow_ups row still passes the check.
 *   npx tsx --env-file=.env.local scripts/apply-migration-259.ts [--apply]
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
        (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'tuition_match_sends')::int sends_table,
        (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'admin_matching_tutor_candidates')::int fn,
        (select pg_get_constraintdef(oid) from pg_constraint where conname = 'member_follow_ups_source_check') source_check,
        (select count(*) from member_follow_ups)::int follow_ups,
        (select count(*) from profiles)::int profiles`)
    ).rows[0] as { sends_table: number; fn: number; source_check: string; follow_ups: number; profiles: number }
  } finally {
    await c.end()
  }
}

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/259_pr37_matching_tutors.sql', 'utf8')
  const before = await snapshot()
  console.log(`before: sends table ${before.sends_table}, function ${before.fn}, follow-ups ${before.follow_ups}`)

  const c = conn()
  await c.connect()
  await c.query('begin')
  try {
    await c.query(`set local lock_timeout = '10s'`)
    const one = async (q: string, p: unknown[] = []) => (await c.query(q, p)).rows[0]
    await c.query(sql)
    await c.query(sql) // idempotent
    console.log('✓ re-runs cleanly')

    const check = (await one(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'member_follow_ups_source_check'`)).d as string
    assert.match(check, /tuition_match/, 'the source check allows tuition_match')
    for (const old of ['stuck', 'unpaid', 'abandoned', 'documents', 'status_image', 'parents', 'social_links', 'welcome']) assert.ok(check.includes(`'${old}'`), `${old} still allowed`)
    console.log('✓ member_follow_ups.source may be tuition_match; every old value kept')

    const t = await one(`select relrowsecurity rls from pg_class where oid = 'public.tuition_match_sends'::regclass`)
    assert.equal(t.rls, true, 'RLS on')
    const priv = await one(`select has_table_privilege('anon', 'public.tuition_match_sends', 'select') a, has_table_privilege('authenticated', 'public.tuition_match_sends', 'select') b, has_table_privilege('authenticated', 'public.tuition_match_sends', 'insert') i`)
    assert.equal(priv.a, false)
    assert.equal(priv.b, false)
    assert.equal(priv.i, false)
    assert.equal((await one('select count(*)::int n from tuition_match_sends')).n, 0, 'the table starts empty')
    console.log('✓ tuition_match_sends empty and service-role only')

    const fx = await one(`select has_function_privilege('anon', 'public.admin_matching_tutor_candidates(uuid, text)', 'execute') a, has_function_privilege('authenticated', 'public.admin_matching_tutor_candidates(uuid, text)', 'execute') b`)
    assert.equal(fx.a, false)
    assert.equal(fx.b, false)
    const job = await one(`select id, city from jobs where ref_id = 'TM-4023'`)
    if (job) {
      const t0 = Date.now()
      const n = (await one(`select count(*)::int n from admin_matching_tutor_candidates($1, $2)`, [job.id, job.city])).n
      console.log(`✓ candidates for TM-4023 (in its city): ${n} in ${Date.now() - t0} ms`)
    }
    console.log('✓ the pre-filter is service-role only')

    if (apply) {
      await c.query('commit')
      console.log('APPLIED migration 259')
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
    assert.equal(final.sends_table, 1)
    assert.equal(final.fn, 1)
    assert.equal(final.follow_ups, before.follow_ups)
    console.log(`after: sends table ${final.sends_table}, function ${final.fn}, follow-ups ${final.follow_ups} (unchanged)`)
  }
}

main().catch((e) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
