/**
 * scripts/apply-migration-264.ts — applies supabase/migrations/264_pr43_tuition_deck.sql.
 * One transaction; without --apply it rolls back. Writes NO member row and NO
 * setting: the two new tables start empty, and the only row added is the
 * staff template fu_mobile_verify (left as it is when it already exists).
 *
 * Proves inside the transaction: re-runs cleanly; both tables exist, empty,
 * RLS on, no policy and no grant to anon / authenticated (service role only);
 * the template exists with the Owner's exact words; no app_settings row added
 * or changed; no other template changed.
 *   npx tsx --env-file=.env.local scripts/apply-migration-264.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

import { MOBILE_VERIFY_DEFAULT } from '../lib/mobileVerifyCore'

const conn = () => new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 120000 })
const TABLES = ['tuition_deck_days', 'tuition_deck_skips']

type Snap = { settings: string; settingsN: number; tmplOthers: string; tmpl: number }
async function snap(c: InstanceType<typeof pg.Client>): Promise<Snap> {
  return (
    await c.query(`select
      (select md5(coalesce(string_agg(key || '=' || coalesce(value::text, ''), '|' order by key), '')) from app_settings) settings,
      (select count(*)::int from app_settings) "settingsN",
      (select md5(coalesce(string_agg(key || '=' || coalesce(body, ''), '|' order by key), '')) from admin_message_templates where key <> 'fu_mobile_verify') "tmplOthers",
      (select count(*)::int from admin_message_templates where key = 'fu_mobile_verify') tmpl`)
  ).rows[0] as Snap
}

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/264_pr43_tuition_deck.sql', 'utf8')

  const r = conn()
  await r.connect()
  await r.query('set default_transaction_read_only = on')
  const before = await snap(r)
  await r.end()
  console.log(`before: fu_mobile_verify rows ${before.tmpl}`)

  const c = conn()
  await c.connect()
  await c.query('begin')
  try {
    await c.query(`set local lock_timeout = '10s'`)
    await c.query(sql)
    await c.query(sql) // idempotent
    console.log('✓ re-runs cleanly')

    for (const t of TABLES) {
      const n = (await c.query(`select count(*)::int n from public.${t}`)).rows[0].n
      assert.equal(n, 0, `${t} starts empty`)
      const rls = (await c.query(`select relrowsecurity from pg_class where relname = $1 and relnamespace = 'public'::regnamespace`, [t])).rows[0]
      assert.equal(rls.relrowsecurity, true, `${t}: RLS on`)
      const pol = (await c.query(`select count(*)::int n from pg_policies where schemaname = 'public' and tablename = $1`, [t])).rows[0].n
      assert.equal(pol, 0, `${t}: no policy (service role only)`)
      const grants = (await c.query(`select count(*)::int n from information_schema.role_table_grants where table_schema = 'public' and table_name = $1 and grantee in ('anon', 'authenticated')`, [t])).rows[0].n
      assert.equal(grants, 0, `${t}: no grant to anon / authenticated`)
    }
    console.log('✓ both tables: empty, RLS on, no policy, no anon/authenticated grant')

    const tmpl = (await c.query(`select body from admin_message_templates where key = 'fu_mobile_verify'`)).rows[0]
    assert.ok(tmpl, 'the template exists')
    if (before.tmpl === 0) assert.equal(tmpl.body, MOBILE_VERIFY_DEFAULT, 'the Owner’s exact words')
    const inside = await snap(c)
    assert.equal(inside.settingsN, before.settingsN, 'no app_settings row added')
    assert.equal(inside.settings, before.settings, 'no setting changed')
    assert.equal(inside.tmplOthers, before.tmplOthers, 'no other template changed')
    console.log('✓ template fu_mobile_verify in place; settings and other templates unchanged')

    if (apply) {
      await c.query('commit')
      console.log('APPLIED migration 264')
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
  const exists = (await f.query(`select count(*)::int n from information_schema.tables where table_schema = 'public' and table_name = any($1)`, [TABLES])).rows[0].n
  await f.end()
  assert.equal(after.settings, before.settings)
  assert.equal(after.tmplOthers, before.tmplOthers)
  if (apply) assert.equal(exists, 2, 'applied: both tables are there')
  else {
    assert.equal(exists, 0, 'dry run: nothing left behind')
    assert.equal(after.tmpl, before.tmpl)
  }
  console.log(`after (${apply ? 'applied' : 'dry run'}): settings and templates as before ✓`)
}

main().catch((e) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
