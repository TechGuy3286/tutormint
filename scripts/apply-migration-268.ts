/**
 * scripts/apply-migration-268.ts — applies supabase/migrations/268_pr51_call_remarks_seasonal_themes.sql.
 * One transaction; without --apply it rolls back. Writes NO row anywhere:
 *   • member_follow_ups.remarks (≤ 300) — a nullable column; no row changes;
 *   • parent_call_attempts — a new, empty table (admin read, service-role writes);
 *   • five restrictive policies so only the Owner reads or writes app_settings
 *     'seasonal.themes' (the defaults live in code — no setting is written).
 * Proves inside the transaction: re-runs cleanly; the column, its check and the
 * table exist; the policies are restrictive; anon still reads the public
 * settings rows (the anon read policy has no function call); no app_settings
 * row added or changed; no member_follow_ups row changed. After either run it
 * re-reads production in a fresh, read-only session.
 *   npx tsx --env-file=.env.local scripts/apply-migration-268.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

const conn = () => new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 120000 })

const POLICIES = [
  'app_settings_themes_owner_insert',
  'app_settings_themes_owner_update',
  'app_settings_themes_owner_delete',
  'app_settings_themes_owner_read',
  'app_settings_themes_anon_read',
]

type Snap = { policies: number; rows: number; themes_row: number; digest: string; fu_rows: number; fu_digest: string; has_col: boolean; has_table: boolean }

async function snapshot(): Promise<Snap> {
  const c = conn()
  await c.connect()
  try {
    await c.query('set default_transaction_read_only = on')
    return (
      await c.query(
        `select
          (select count(*) from pg_policies where schemaname = 'public' and tablename = 'app_settings' and policyname = any($1))::int policies,
          (select count(*) from app_settings)::int rows,
          (select count(*) from app_settings where key = 'seasonal.themes')::int themes_row,
          (select md5(coalesce(string_agg(key || '=' || coalesce(value::text, ''), '|' order by key), '')) from app_settings)::text digest,
          (select count(*) from member_follow_ups)::int fu_rows,
          (select md5(coalesce(string_agg(id::text || coalesce(undone_at::text, ''), '|' order by id), '')) from member_follow_ups)::text fu_digest,
          exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'member_follow_ups' and column_name = 'remarks') has_col,
          to_regclass('public.parent_call_attempts') is not null has_table`,
        [POLICIES],
      )
    ).rows[0] as Snap
  } finally {
    await c.end()
  }
}

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/268_pr51_call_remarks_seasonal_themes.sql', 'utf8')
  const before = await snapshot()
  console.log(`before: policies ${before.policies}, app_settings rows ${before.rows}, themes row ${before.themes_row}, follow-ups ${before.fu_rows}, remarks column ${before.has_col}, table ${before.has_table}`)

  const c = conn()
  await c.connect()
  await c.query('begin')
  try {
    await c.query(`set local lock_timeout = '10s'`)
    await c.query(sql)
    await c.query(sql) // idempotent
    console.log('✓ re-runs cleanly')
    const col = (await c.query(`select data_type, is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'member_follow_ups' and column_name = 'remarks'`)).rows[0]
    assert.ok(col, 'remarks column')
    assert.equal(col.is_nullable, 'YES')
    assert.equal((await c.query(`select count(*)::int n from pg_constraint where conname = 'member_follow_ups_remarks_len'`)).rows[0].n, 1)
    console.log('✓ member_follow_ups.remarks (nullable, ≤ 300)')
    const t = (await c.query(`select relrowsecurity from pg_class where oid = 'public.parent_call_attempts'::regclass`)).rows[0]
    assert.equal(t.relrowsecurity, true, 'RLS on parent_call_attempts')
    assert.equal((await c.query(`select count(*)::int n from public.parent_call_attempts`)).rows[0].n, 0)
    console.log('✓ parent_call_attempts exists, RLS on, empty')
    const pol = (await c.query(`select policyname, permissive from pg_policies where schemaname = 'public' and tablename = 'app_settings' and policyname = any($1)`, [POLICIES])).rows as { policyname: string; permissive: string }[]
    assert.equal(pol.length, POLICIES.length, 'five policies')
    for (const p of pol) assert.equal(p.permissive, 'RESTRICTIVE', p.policyname)
    console.log('✓ the five Owner-only policies exist and are restrictive')
    // anon still reads the public settings rows (support number etc.).
    await c.query('savepoint anon_probe')
    await c.query('set local role anon')
    const anonRows = (await c.query(`select count(*)::int n from public.app_settings`)).rows[0].n as number
    await c.query('rollback to savepoint anon_probe')
    assert.ok(anonRows > 0, 'anon still reads public settings')
    console.log(`✓ anon still reads ${anonRows} public settings rows`)
    const inside = (await c.query(`select count(*)::int n, md5(coalesce(string_agg(key || '=' || coalesce(value::text, ''), '|' order by key), '')) d from app_settings`)).rows[0]
    assert.equal(inside.n, before.rows, 'no app_settings row added')
    assert.equal(inside.d, before.digest, 'no setting changed')
    const fu = (await c.query(`select count(*)::int n, md5(coalesce(string_agg(id::text || coalesce(undone_at::text, ''), '|' order by id), '')) d from member_follow_ups`)).rows[0]
    assert.equal(fu.n, before.fu_rows)
    assert.equal(fu.d, before.fu_digest)
    console.log('✓ no setting and no follow-up written or changed')

    if (apply) {
      await c.query('commit')
      console.log('APPLIED migration 268')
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
    assert.equal(final.policies, POLICIES.length)
    assert.equal(final.themes_row, 0, 'no themes row (defaults are in code)')
    assert.equal(final.digest, before.digest, 'no setting changed')
    assert.equal(final.has_col, true)
    assert.equal(final.has_table, true)
    console.log('after: column + table + 5 policies; no setting written or changed')
  }
}

main().catch((e) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
