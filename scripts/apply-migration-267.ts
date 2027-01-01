/**
 * scripts/apply-migration-267.ts — applies supabase/migrations/267_pr50_holiday_fireworks.sql.
 * One transaction; without --apply it rolls back. Writes NO row: it adds three
 * restrictive policies so only the Owner's token may write app_settings
 * 'seasonal.fireworks' (the fireworks default On lives in code — no setting is
 * changed). After either run it re-reads production in a fresh, read-only
 * session: a dry run must leave everything as it was; an apply must add the
 * three policies and still no 'seasonal.fireworks' row.
 *
 * Proves inside the transaction: re-runs cleanly; the three policies exist and
 * are restrictive; no app_settings row was added or changed.
 *   npx tsx --env-file=.env.local scripts/apply-migration-267.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

const conn = () => new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 120000 })

const POLICIES = ['app_settings_fireworks_owner_insert', 'app_settings_fireworks_owner_update', 'app_settings_fireworks_owner_delete']

async function snapshot() {
  const c = conn()
  await c.connect()
  try {
    await c.query('set default_transaction_read_only = on')
    return (
      await c.query(
        `select
          (select count(*) from pg_policies where schemaname = 'public' and tablename = 'app_settings' and policyname = any($1))::int policies,
          (select count(*) from app_settings)::int rows,
          (select count(*) from app_settings where key = 'seasonal.fireworks')::int fw_row,
          (select md5(coalesce(string_agg(key || '=' || coalesce(value::text, ''), '|' order by key), '')) from app_settings)::text digest`,
        [POLICIES],
      )
    ).rows[0] as { policies: number; rows: number; fw_row: number; digest: string }
  } finally {
    await c.end()
  }
}

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/267_pr50_holiday_fireworks.sql', 'utf8')
  const before = await snapshot()
  console.log(`before: policies ${before.policies}, app_settings rows ${before.rows}, fireworks row ${before.fw_row}`)

  const c = conn()
  await c.connect()
  await c.query('begin')
  try {
    await c.query(`set local lock_timeout = '10s'`)
    await c.query(sql)
    await c.query(sql) // idempotent
    console.log('✓ re-runs cleanly')
    const pol = (await c.query(`select policyname, permissive from pg_policies where schemaname = 'public' and tablename = 'app_settings' and policyname = any($1)`, [POLICIES])).rows as { policyname: string; permissive: string }[]
    assert.equal(pol.length, 3, 'three policies')
    for (const p of pol) assert.equal(p.permissive, 'RESTRICTIVE', p.policyname)
    console.log('✓ the three Owner-only policies exist and are restrictive')
    const inside = (await c.query(`select count(*)::int n, md5(coalesce(string_agg(key || '=' || coalesce(value::text, ''), '|' order by key), '')) d from app_settings`)).rows[0]
    assert.equal(inside.n, before.rows, 'no app_settings row added')
    assert.equal(inside.d, before.digest, 'no setting changed')
    console.log('✓ no setting written or changed')

    if (apply) {
      await c.query('commit')
      console.log('APPLIED migration 267')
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
    assert.equal(final.policies, 3)
    assert.equal(final.fw_row, 0, 'no fireworks row (default On is in code)')
    assert.equal(final.digest, before.digest, 'no setting changed')
    console.log('after: 3 policies; no setting written or changed')
  }
}

main().catch((e) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
