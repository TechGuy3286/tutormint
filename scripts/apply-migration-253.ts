/**
 * scripts/apply-migration-253.ts — applies supabase/migrations/253_pr30_people_joined.sql.
 * One transaction; without --apply it rolls back. Proves: re-runs cleanly; the
 * People list's existing orders return exactly the same rows in the same order
 * as before the change; 'joined_desc' / 'joined_asc' sort by sign-up time;
 * admin_list_window_counts agrees with admin_list_page's own count for a
 * window; anon / authenticated cannot run either. Counts / yes-no only.
 *   npx tsx --env-file=.env.local scripts/apply-migration-253.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

const FIXED = JSON.stringify({ excluded: false })
const page = (order: string, rows = '[]', since: string | null = null, until: string | null = null) =>
  `select public.admin_list_page('people:tutor', '${FIXED}'::jsonb, ${since ? `'${since}'` : 'null'}, ${until ? `'${until}'` : 'null'}, '', '', '${rows}'::jsonb, null, null, '${order}', 0, 500) p`

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/253_pr30_people_joined.sql', 'utf8')
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 120000 })
  await c.connect()
  await c.query('begin')
  try {
    await c.query(`set local lock_timeout = '10s'`)
    const ids = async (q: string) => ((await c.query(q)).rows[0].p.rows as { id: string }[]).map((r) => r.id)
    const stageRows = JSON.stringify([{ param: 'stages', value: 'missing' }])
    const before = { pos: await ids(page('pos')), sort: await ids(page('sort_asc', stageRows)) }
    await c.query(sql)
    await c.query(sql) // re-runnable
    const after = { pos: await ids(page('pos')), sort: await ids(page('sort_asc', stageRows)) }
    assert.deepEqual(after.pos, before.pos, 'pos order unchanged')
    assert.deepEqual(after.sort, before.sort, 'sort_asc order unchanged')
    console.log(`existing orders unchanged (${after.pos.length} rows by pos, ${after.sort.length} Documents missing by sort_asc)`)

    const joined = (await c.query(`select member_id, (tags->>'joined_at')::timestamptz j from admin_list_rows where list = 'people:tutor' and tags @> '${FIXED}'::jsonb`)).rows as { member_id: string; j: Date | null }[]
    const at = new Map(joined.map((r) => [r.member_id, r.j ? r.j.getTime() : null]))
    const desc = await ids(page('joined_desc'))
    const asc = await ids(page('joined_asc'))
    const okOrder = (list: string[], dir: 1 | -1) => list.every((id, i) => i === 0 || at.get(list[i - 1]) == null || at.get(id) == null || dir * ((at.get(id) as number) - (at.get(list[i - 1]) as number)) >= 0)
    assert.ok(okOrder(desc, -1), 'joined_desc newest first')
    assert.ok(okOrder(asc, 1), 'joined_asc oldest first')
    console.log('joined_desc / joined_asc: sorted by sign-up time')

    const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
    const until = new Date(Date.now() + 1000).toISOString()
    const pg1 = (await c.query(page('pos', stageRows, since, until))).rows[0].p.total as number
    const wc = (await c.query(`select public.admin_list_window_counts('people:tutor', '${FIXED}'::jsonb, '', '', '${stageRows}'::jsonb, '[{"key":"w","since":"${since}","until":"${until}"}]'::jsonb) w`)).rows[0].w
    assert.equal(wc.w, pg1, 'window count = list total')
    console.log(`window count agrees with the list (${pg1} Documents missing in the last 30 days)`)

    for (const fn of [`admin_list_window_counts(text, jsonb, text, text, jsonb, jsonb)`, `admin_list_page(text, jsonb, timestamptz, timestamptz, text, text, jsonb, text, text[], text, integer, integer)`]) {
      for (const role of ['anon', 'authenticated']) {
        const ok = (await c.query(`select has_function_privilege($1, 'public.${fn}', 'execute') ok`, [role])).rows[0].ok
        assert.equal(ok, false, `${role} may not run ${fn}`)
      }
    }
    console.log('anon / authenticated: no execute')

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
