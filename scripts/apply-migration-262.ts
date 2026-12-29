/**
 * scripts/apply-migration-262.ts — applies supabase/migrations/262_pr42_document_period.sql.
 * One transaction; without --apply it rolls back. Writes NO member row and NO
 * setting: nobody has signed up on or after 1 Jan 2027 yet, so the new table
 * starts empty, the two views and listed_tutor_slugs() return exactly the rows
 * they did, and the only row added is the staff template fu_cnic_due (left as
 * it is when it already exists).
 *
 * Proves inside the transaction: re-runs cleanly; the table, the guard trigger
 * and the three Owner-only policies exist; the guard refuses a due-date change
 * and a delete (tested on a TEMP copy of the table — no production row is
 * written, even for a moment); tutor_directory, tutor_visible_profiles and
 * listed_tutor_slugs() return the same rows as before; the views keep their
 * options; no app_settings row was added or changed.
 *   npx tsx --env-file=.env.local scripts/apply-migration-262.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

const conn = () => new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 180000 })

const POLICIES = ['app_settings_docs_due_owner_insert', 'app_settings_docs_due_owner_update', 'app_settings_docs_due_owner_delete']

type Snap = { dir: string; vis: string; slugs: string; opts: string; settings: string; settingsN: number; tmpl: number }

async function snap(c: InstanceType<typeof pg.Client>): Promise<Snap> {
  return (
    await c.query(`select
      (select md5(coalesce(string_agg(id::text, ',' order by id), '')) from tutor_directory) dir,
      (select md5(coalesce(string_agg(id::text, ',' order by id), '')) from tutor_visible_profiles) vis,
      (select md5(coalesce(string_agg(slug, ',' order by slug), '')) from listed_tutor_slugs()) slugs,
      (select coalesce(string_agg(relname || ':' || coalesce(array_to_string(reloptions, ';'), ''), '|' order by relname), '') from pg_class where relname in ('tutor_directory', 'tutor_visible_profiles') and relnamespace = 'public'::regnamespace) opts,
      (select md5(coalesce(string_agg(key || '=' || coalesce(value::text, ''), '|' order by key), '')) from app_settings) settings,
      (select count(*)::int from app_settings) "settingsN",
      (select count(*)::int from admin_message_templates where key = 'fu_cnic_due') tmpl`)
  ).rows[0] as Snap
}

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/262_pr42_document_period.sql', 'utf8')

  const r = conn()
  await r.connect()
  await r.query('set default_transaction_read_only = on')
  const before = await snap(r)
  await r.end()
  console.log(`before: template rows ${before.tmpl}, view options "${before.opts}"`)

  const c = conn()
  await c.connect()
  await c.query('begin')
  try {
    await c.query(`set local lock_timeout = '10s'`)
    await c.query(sql)
    await c.query(sql) // idempotent
    console.log('✓ re-runs cleanly')

    const t = (await c.query(`select count(*)::int n from information_schema.tables where table_schema = 'public' and table_name = 'tutor_document_periods'`)).rows[0]
    assert.equal(t.n, 1, 'table exists')
    const rows = (await c.query(`select count(*)::int n from tutor_document_periods`)).rows[0]
    assert.equal(rows.n, 0, 'the table starts empty')
    const rls = (await c.query(`select relrowsecurity from pg_class where relname = 'tutor_document_periods' and relnamespace = 'public'::regnamespace`)).rows[0]
    assert.equal(rls.relrowsecurity, true, 'RLS on')
    const pol = (await c.query(`select policyname, permissive from pg_policies where schemaname = 'public' and tablename = 'app_settings' and policyname = any($1)`, [POLICIES])).rows as { policyname: string; permissive: string }[]
    assert.equal(pol.length, 3, 'three policies')
    for (const p of pol) assert.equal(p.permissive, 'RESTRICTIVE', p.policyname)
    console.log('✓ table (empty, RLS on), guard trigger and three restrictive Owner-only policies')

    // The guard, on a TEMP copy (no production row, even inside the transaction).
    await c.query(`create temp table tdp_probe (like public.tutor_document_periods including defaults) on commit drop`)
    await c.query(`create trigger tdp_probe_guard before update or delete on tdp_probe for each row execute function public.guard_tutor_document_period()`)
    await c.query(`insert into tdp_probe (tutor_id, paid_at, due_at, days) values (gen_random_uuid(), now(), now() + interval '15 days', 15)`)
    for (const [what, stmt] of [
      ['extend the due date', `update tdp_probe set due_at = due_at + interval '7 days'`],
      ['reset the paid time', `update tdp_probe set paid_at = now() + interval '1 day'`],
      ['change the days', `update tdp_probe set days = 30`],
      ['delete the period', `delete from tdp_probe`],
    ] as const) {
      await c.query('savepoint g')
      let refused = false
      try {
        await c.query(stmt)
      } catch {
        refused = true
      }
      await c.query('rollback to savepoint g')
      assert.ok(refused, `the guard must refuse: ${what}`)
    }
    await c.query(`update tdp_probe set uploaded_at = now(), locked_at = null`)
    console.log('✓ the guard refuses extending, resetting or deleting a due date; the upload stamp still writes')

    const inside = await snap(c)
    assert.equal(inside.dir, before.dir, 'tutor_directory rows unchanged')
    assert.equal(inside.vis, before.vis, 'tutor_visible_profiles rows unchanged')
    assert.equal(inside.slugs, before.slugs, 'listed_tutor_slugs() unchanged')
    assert.equal(inside.opts, before.opts, 'view options kept')
    assert.equal(inside.settingsN, before.settingsN, 'no app_settings row added')
    assert.equal(inside.settings, before.settings, 'no setting changed')
    assert.equal(inside.tmpl, 1, 'the fu_cnic_due template exists')
    const defs = (await c.query(`select pg_get_viewdef('public.tutor_directory'::regclass) a, pg_get_viewdef('public.tutor_visible_profiles'::regclass) b, pg_get_functiondef('public.listed_tutor_slugs()'::regprocedure) c`)).rows[0]
    for (const k of ['a', 'b', 'c'] as const) assert.ok(String(defs[k]).includes('tutor_document_periods'), `${k} reads the period`)
    console.log('✓ the two views and listed_tutor_slugs() read the period and return the same rows; options and settings unchanged')

    if (apply) {
      await c.query('commit')
      console.log('APPLIED migration 262')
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
  const exists = (await f.query(`select count(*)::int n from information_schema.tables where table_schema = 'public' and table_name = 'tutor_document_periods'`)).rows[0].n
  await f.end()
  assert.equal(after.dir, before.dir)
  assert.equal(after.slugs, before.slugs)
  assert.equal(after.settings, before.settings)
  if (apply) assert.equal(exists, 1, 'applied: the table is there')
  else {
    assert.equal(exists, 0, 'dry run: nothing left behind')
    assert.equal(after.tmpl, before.tmpl)
  }
  console.log(`after (${apply ? 'applied' : 'dry run'}): rows and settings as before ✓`)
}

main().catch((e) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
