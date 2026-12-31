/**
 * scripts/apply-migration-266.ts — applies supabase/migrations/266_pr46_one_time_basic_pool.sql.
 * One transaction; without --apply it rolls back. Changes NO member row and NO
 * setting: usage_counters is compared before / inside / after (a checksum of
 * every row); the only row written is the one-row cutover table.
 *
 * Proves inside the transaction: re-runs cleanly; the new functions are
 * service-role only; the 'basic' baseline equals the sum of the old monthly
 * rows outside paid-plan months for every Basic tutor (the report's figure);
 * reading tutor_pool_used never creates a row; a spend on a new key (inside a
 * SAVEPOINT that is always rolled back) starts from the baseline and the cap
 * refuses at the baseline.
 *   npx tsx --env-file=.env.local scripts/apply-migration-266.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

const conn = () => new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 120000 })
const FUNCS = ['tutor_pool_baseline', 'tutor_pool_used', 'spend_tuition_pool', 'spend_parent_pool']

type Snap = { counters: string; countersN: number; settings: string; access: number; reveals: number }
async function snap(c: InstanceType<typeof pg.Client>): Promise<Snap> {
  return (
    await c.query(`select
      (select md5(coalesce(string_agg(user_id::text || period || jobs_applied || '/' || jobs_posted, '|' order by user_id, period), '')) from usage_counters) counters,
      (select count(*)::int from usage_counters) "countersN",
      (select md5(coalesce(string_agg(key || '=' || coalesce(value::text, ''), '|' order by key), '')) from app_settings) settings,
      (select count(*)::int from tuition_access) access,
      (select count(*)::int from contact_reveals) reveals`)
  ).rows[0] as Snap
}

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/266_pr46_one_time_basic_pool.sql', 'utf8')

  const r = conn()
  await r.connect()
  await r.query('set default_transaction_read_only = on')
  const before = await snap(r)
  await r.end()

  const c = conn()
  await c.connect()
  await c.query('begin')
  try {
    await c.query(`set local lock_timeout = '10s'`)
    await c.query(sql)
    await c.query(sql) // idempotent
    console.log('✓ re-runs cleanly')

    const cut = (await c.query(`select count(*)::int n from tutor_pool_cutover`)).rows[0].n
    assert.equal(cut, 1, 'one cutover row')
    const pol = (await c.query(`select count(*)::int n from information_schema.role_table_grants where table_schema = 'public' and table_name = 'tutor_pool_cutover' and grantee in ('anon','authenticated')`)).rows[0].n
    assert.equal(pol, 0, 'cutover: no anon/authenticated grant')

    for (const f of FUNCS) {
      const row = (await c.query(
        `select bool_or(has_function_privilege('anon', p.oid, 'execute')) anon, bool_or(has_function_privilege('authenticated', p.oid, 'execute')) auth,
                bool_or(has_function_privilege('service_role', p.oid, 'execute')) svc
           from pg_proc p where p.proname = $1 and p.pronamespace = 'public'::regnamespace`, [f])).rows[0]
      assert.equal(row.anon, false, `${f}: not anon`)
      assert.equal(row.auth, false, `${f}: not authenticated`)
      assert.equal(row.svc, true, `${f}: service role`)
    }
    console.log('✓ pool functions: service role only')

    // The Basic baseline vs the monthly sum, for every fee-paid tutor with no paid plan ever.
    const mismatch = (await c.query(`
      with t as (
        select tp.id from tutor_profiles tp
         where tp.verified_fee_paid_at is not null
           and not exists (select 1 from subscriptions s where s.user_id = tp.id and s.plan_code in ('premium','featured'))
      )
      select count(*)::int n, sum(tutor_pool_used(t.id, 'basic'))::int used,
             count(*) filter (where tutor_pool_used(t.id, 'basic') <> coalesce((select sum(jobs_applied) from usage_counters uc where uc.user_id = t.id and uc.period ~ '^\\d{4}-\\d{2}$'), 0))::int bad,
             count(*) filter (where tutor_pool_used(t.id, 'basic') >= 10)::int at_limit
        from t`)).rows[0]
    assert.equal(mismatch.bad, 0, 'basic baseline = the old monthly total')
    console.log(`✓ basic baseline = old monthly total for ${mismatch.n} tutors (${mismatch.at_limit} at 10 or more)`)

    const rowsAfterRead = (await c.query(`select count(*)::int n from usage_counters where period = 'basic' or period like 'sub:%'`)).rows[0].n
    assert.equal(rowsAfterRead, 0, 'reading creates no row')

    // A spend on a new key starts at the baseline (savepoint, always rolled back).
    await c.query('savepoint spend_rule')
    try {
      const who = (await c.query(`
        select tp.id from tutor_profiles tp
         where tp.verified_fee_paid_at is not null
           and tutor_pool_used(tp.id, 'basic') between 1 and 9 limit 1`)).rows[0]?.id as string | undefined
      const job = (await c.query(`select j.id from jobs j where not exists (select 1 from applications a where a.job_id = j.id and a.tutor_id = $1) and not exists (select 1 from tuition_access ta where ta.job_id = j.id and ta.tutor_id = $1) and not exists (select 1 from contact_reveals cr where cr.job_contact_id = j.id and cr.tutor_id = $1) limit 1`, [who])).rows[0]?.id as string | undefined
      if (who && job) {
        const base = (await c.query(`select tutor_pool_used($1, 'basic') n`, [who])).rows[0].n as number
        const refused = (await c.query(`select * from spend_tuition_pool($1, $2, $3, 'basic')`, [who, job, base])).rows[0]
        assert.equal(refused.allowed, false, 'cap at the baseline refuses')
        assert.equal(refused.used, base, 'the row starts at the baseline')
        const ok = (await c.query(`select * from spend_tuition_pool($1, $2, $3, 'basic')`, [who, job, base + 1])).rows[0]
        assert.equal(ok.allowed, true)
        assert.equal(ok.used, base + 1, 'one spend adds one')
        console.log('✓ a new basic row starts at the baseline; the cap holds')
      } else console.log('· no tutor with 1–9 used to prove the spend on (skipped)')
    } finally {
      await c.query('rollback to savepoint spend_rule')
    }

    const inside = await snap(c)
    assert.deepEqual(inside, before, 'usage_counters, settings, access and reveals unchanged')
    console.log('✓ no stored usage, setting, access or reveal row changed')

    if (apply) {
      await c.query('commit')
      console.log('APPLIED migration 266')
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

  const f = conn()
  await f.connect()
  await f.query('set default_transaction_read_only = on')
  const after = await snap(f)
  const exists = (await f.query(`select count(*)::int n from pg_proc where proname = 'tutor_pool_used'`)).rows[0].n
  await f.end()
  assert.equal(after.counters, before.counters)
  if (apply) assert.equal(exists, 1, 'applied')
  else assert.equal(exists, 0, 'dry run: nothing left behind')
  console.log(`after (${apply ? 'applied' : 'dry run'}): usage_counters as before ✓`)
}

main().catch((e) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
