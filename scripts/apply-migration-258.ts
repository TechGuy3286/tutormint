/**
 * scripts/apply-migration-258.ts — applies supabase/migrations/258_pr35_tutor_onboarding_settings.sql.
 * One transaction; without --apply it rolls back. Writes NO member row, NO
 * setting and NO audit line: it adds the empty tutor_onboarding_state table,
 * the Owner-only restrictive policies on the 'onboarding.tutor_steps' setting,
 * and the PR-35 Verified rule in the three badge mirrors. After a dry run it
 * re-reads production in a fresh, read-only session and fails unless nothing
 * changed.
 *
 * Proves inside the transaction: re-runs cleanly (the second run changes no
 * function); the new table is empty, RLS on, no privilege for anon /
 * authenticated; no 'onboarding.tutor_steps' row exists (the defaults stay for
 * the Owner); the three functions carry the PR-35 rule and still compile;
 * listed_tutor_slugs() returns exactly today's set (the flag table is empty, so
 * the CNIC-approved half alone decides — no paid tutor gains or loses
 * anything until lib/onboardingState writes the flags).
 *   npx tsx --env-file=.env.local scripts/apply-migration-258.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

const conn = () => new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 180000 })

const FNS = ['listed_tutor_slugs', 'refresh_tutor_rank_cache', 'rank_tutors_live']

async function snapshot() {
  const c = conn()
  await c.connect()
  try {
    await c.query('set default_transaction_read_only = on')
    const r = (
      await c.query(`select
        (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'tutor_onboarding_state')::int state_table,
        (select count(*) from app_settings where key = 'onboarding.tutor_steps')::int setting_rows,
        (select count(*) from pg_policies where tablename = 'app_settings' and policyname like 'app_settings_onboarding_owner_%')::int policies,
        (select md5(string_agg(pg_get_functiondef(p.oid), '|' order by p.oid)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = any($1)) fn_md5,
        (select count(*) from listed_tutor_slugs())::int listed,
        (select count(*) from profiles)::int profiles,
        (select count(*) from tutor_profiles)::int tutor_profiles`, [FNS])
    ).rows[0]
    return r as { state_table: number; setting_rows: number; policies: number; fn_md5: string; listed: number; profiles: number; tutor_profiles: number }
  } finally {
    await c.end()
  }
}

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/258_pr35_tutor_onboarding_settings.sql', 'utf8')
  const before = await snapshot()
  console.log(`before: state table ${before.state_table}, setting rows ${before.setting_rows}, owner policies ${before.policies}, listed tutors ${before.listed}`)
  const listedBefore = await (async () => {
    const c = conn()
    await c.connect()
    try {
      await c.query('set default_transaction_read_only = on')
      return new Set((await c.query('select slug from listed_tutor_slugs()')).rows.map((r: { slug: string }) => r.slug))
    } finally {
      await c.end()
    }
  })()

  const c = conn()
  await c.connect()
  await c.query('begin')
  try {
    await c.query(`set local lock_timeout = '10s'`)
    const one = async (q: string, p: unknown[] = []) => (await c.query(q, p)).rows[0]

    await c.query(sql)
    const defs1 = (await one(`select md5(string_agg(pg_get_functiondef(p.oid), '|' order by p.oid)) m from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = any($1)`, [FNS])).m
    await c.query(sql) // idempotent
    const defs2 = (await one(`select md5(string_agg(pg_get_functiondef(p.oid), '|' order by p.oid)) m from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = any($1)`, [FNS])).m
    assert.equal(defs1, defs2, 'a second run changes no function')
    console.log('✓ re-runs cleanly')

    for (const fn of FNS) {
      const d = (await one(`select string_agg(pg_get_functiondef(p.oid), '\n') d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`, [fn])).d as string
      assert.match(d, /tutor_onboarding_state/, `${fn} reads the stored flag`)
      if (fn !== 'listed_tutor_slugs') {
        assert.match(d, /PR-35 Verified rule/, `${fn} carries the PR-35 rule`)
        assert.match(d, /plpgsql/i, `${fn} stays plpgsql`)
      }
    }
    const rankLive = (await one(`select string_agg(pg_get_functiondef(p.oid), '\n') d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'rank_tutors'`)).d as string
    assert.match(rankLive, /force_custom_plan/, 'rank_tutors keeps force_custom_plan')
    console.log('✓ the three badge mirrors carry the PR-35 rule')

    const t = await one(`select relrowsecurity rls from pg_class where oid = 'public.tutor_onboarding_state'::regclass`)
    assert.equal(t.rls, true, 'RLS on')
    const priv = await one(`select has_table_privilege('anon', 'public.tutor_onboarding_state', 'select') a, has_table_privilege('authenticated', 'public.tutor_onboarding_state', 'select') b`)
    assert.equal(priv.a, false)
    assert.equal(priv.b, false)
    assert.equal((await one('select count(*)::int n from tutor_onboarding_state')).n, 0, 'the table starts empty')
    assert.equal((await one(`select count(*)::int n from app_settings where key = 'onboarding.tutor_steps'`)).n, 0, 'no setting written — the defaults stay')
    assert.equal((await one(`select count(*)::int n from pg_policies where tablename = 'app_settings' and policyname like 'app_settings_onboarding_owner_%' and permissive = 'RESTRICTIVE'`)).n, 3)
    console.log('✓ table empty and locked; setting untouched; Owner-only policies in place')

    // listed_tutor_slugs compiles and returns exactly today's set (no flags yet).
    const after = new Set((await c.query('select slug from listed_tutor_slugs()')).rows.map((r: { slug: string }) => r.slug))
    assert.equal(after.size, listedBefore.size, 'same number of listed tutors')
    for (const s of listedBefore) assert.ok(after.has(s), 'no listed tutor dropped')
    console.log(`✓ listed_tutor_slugs(): ${after.size} — unchanged`)

    // plpgsql is checked only when it runs: run both patched bodies (savepoint, rolled back).
    await c.query('savepoint s1')
    const live = await c.query('select * from rank_tutors_live(p_limit => 5)')
    assert.ok(live.rows.length > 0, 'rank_tutors_live() returns tutors')
    const ids = (await c.query('select id from tutor_rank_cache limit 50')).rows.map((r: { id: string }) => r.id)
    const vBefore = await c.query('select id, verified_ok from tutor_rank_cache where id = any($1) order by id', [ids])
    await c.query('select refresh_tutor_rank_cache($1::uuid[])', [ids])
    const vAfter = await c.query('select id, verified_ok from tutor_rank_cache where id = any($1) order by id', [ids])
    assert.deepEqual(vAfter.rows, vBefore.rows, 'the cached Verified flag is unchanged (no flags stored yet)')
    await c.query('rollback to savepoint s1')
    console.log(`✓ rank_tutors_live() and refresh_tutor_rank_cache() run; ${ids.length} cached rows keep their Verified flag`)

    if (apply) {
      await c.query('commit')
      console.log('APPLIED migration 258')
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
    assert.equal(final.state_table, 1)
    assert.equal(final.setting_rows, 0)
    assert.equal(final.policies, 3)
    assert.equal(final.listed, before.listed)
    console.log(`after: state table ${final.state_table}, setting rows ${final.setting_rows}, owner policies ${final.policies}, listed tutors ${final.listed}`)
  }
}

main().catch((e) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
