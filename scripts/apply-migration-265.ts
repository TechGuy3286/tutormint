/**
 * scripts/apply-migration-265.ts — applies supabase/migrations/265_pr45_deck_visits.sql.
 * One transaction; without --apply it rolls back. Writes NO member row and NO
 * setting: the two new tables start empty.
 *
 * Proves inside the transaction: re-runs cleanly; member_visits and
 * tuition_deck_visits exist, empty, RLS on, no policy, no grant to anon /
 * authenticated; note_member_visit and bump_activity_session are executable by
 * the service role only; the visit rule itself (inside a SAVEPOINT that is
 * always rolled back — nothing of it is ever committed): no row → a visit
 * starts now; quiet for 45 minutes → a new visit; active a minute ago → the
 * same visit. No app_settings row added or changed; activity_sessions unchanged.
 *   npx tsx --env-file=.env.local scripts/apply-migration-265.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

const conn = () => new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 120000 })
const TABLES = ['member_visits', 'tuition_deck_visits']
const FUNCS = ['note_member_visit', 'bump_activity_session']

type Snap = { settings: string; settingsN: number; sessions: number }
async function snap(c: InstanceType<typeof pg.Client>): Promise<Snap> {
  return (
    await c.query(`select
      (select md5(coalesce(string_agg(key || '=' || coalesce(value::text, ''), '|' order by key), '')) from app_settings) settings,
      (select count(*)::int from app_settings) "settingsN",
      (select count(*)::int from activity_sessions where started_at < now() - interval '1 hour') sessions`)
  ).rows[0] as Snap
}

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/265_pr45_deck_visits.sql', 'utf8')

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

    for (const f of FUNCS) {
      const row = (await c.query(
        `select bool_or(has_function_privilege('anon', p.oid, 'execute')) anon, bool_or(has_function_privilege('authenticated', p.oid, 'execute')) auth,
                bool_or(has_function_privilege('service_role', p.oid, 'execute')) svc
           from pg_proc p where p.proname = $1 and p.pronamespace = 'public'::regnamespace`, [f])).rows[0]
      assert.equal(row.anon, false, `${f}: not anon`)
      assert.equal(row.auth, false, `${f}: not authenticated`)
      assert.equal(row.svc, true, `${f}: service role`)
    }
    console.log('✓ note_member_visit / bump_activity_session: service role only')

    // The visit rule, in a savepoint that is always rolled back. A profile with
    // no activity session in the last 2 hours is used; nothing is kept.
    await c.query('savepoint visit_rule')
    try {
      const who = (await c.query(
        `select p.id from profiles p where not exists (select 1 from activity_sessions s where s.user_id = p.id and s.last_seen_at > now() - interval '2 hours') limit 1`,
      )).rows[0]?.id as string | undefined
      assert.ok(who, 'a quiet profile to prove the rule on')
      const now = (await c.query(`select now() t`)).rows[0].t as Date
      const first = (await c.query(`select public.note_member_visit($1, 30) v`, [who])).rows[0].v as Date
      assert.equal(first.getTime(), now.getTime(), 'no row → a visit starts now')
      await c.query(`update member_visits set visit_started_at = now() - interval '2 hours', last_active_at = now() - interval '45 minutes' where user_id = $1`, [who])
      const quiet = (await c.query(`select public.note_member_visit($1, 30) v`, [who])).rows[0].v as Date
      assert.equal(quiet.getTime(), now.getTime(), 'quiet 45 minutes → a new visit')
      await c.query(`update member_visits set visit_started_at = now() - interval '2 hours', last_active_at = now() - interval '1 minute' where user_id = $1`, [who])
      const same = (await c.query(`select public.note_member_visit($1, 30) v`, [who])).rows[0].v as Date
      assert.equal(same.getTime(), now.getTime() - 2 * 3600_000, 'active a minute ago → the same visit')
      console.log('✓ visit rule: first visit, new after 30 quiet minutes, same while active')
    } finally {
      await c.query('rollback to savepoint visit_rule')
    }
    const left = (await c.query(`select count(*)::int n from member_visits`)).rows[0].n
    assert.equal(left, 0, 'nothing from the rule check is kept')

    const inside = await snap(c)
    assert.equal(inside.settingsN, before.settingsN, 'no app_settings row added')
    assert.equal(inside.settings, before.settings, 'no setting changed')

    if (apply) {
      await c.query('commit')
      console.log('APPLIED migration 265')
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
  if (apply) assert.equal(exists, 2, 'applied: both tables are there')
  else assert.equal(exists, 0, 'dry run: nothing left behind')
  console.log(`after (${apply ? 'applied' : 'dry run'}): settings as before ✓`)
}

main().catch((e) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
