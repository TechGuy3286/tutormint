/**
 * scripts/report-pr37-before.ts — read-only. PR-37 "before" counts: the stored
 * People badge, and the stored tutor pipeline rows by stage (counts only — no
 * name, phone or id is printed).
 *   npx tsx --env-file=.env.local scripts/report-pr37-before.ts
 */
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

async function main() {
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 60000 })
  await c.connect()
  try {
    await c.query('set default_transaction_read_only = on')
    const cols = (await c.query(`select column_name from information_schema.columns where table_schema='public' and table_name='admin_list_rows' order by ordinal_position`)).rows.map((r: { column_name: string }) => r.column_name)
    console.log('admin_list_rows columns:', cols.join(', '))
    const lists = (await c.query(`select list, count(*)::int n from admin_list_rows group by list order by list`)).rows
    console.log('lists:', JSON.stringify(lists))
    const badges = (await c.query(`select payload->'peopleWaiting' w, payload->'pipelineDue' d from admin_summary where key = 'badges'`)).rows[0]
    console.log('stored badges: peopleWaiting', badges?.w, 'pipelineDue', badges?.d)
    const sample = (await c.query(`select tags from admin_list_rows where list = 'people:tutor' limit 1`)).rows[0]
    console.log('tag keys:', Object.keys(sample?.tags ?? {}).join(', '))
    const stages = (await c.query(`select tags->>'stage' stage, count(*)::int n from admin_list_rows where list = 'people:tutor' group by 1 order by 1`)).rows
    console.log('people:tutor by stage:', JSON.stringify(stages))
    const rk = (await c.query(`select tags->>'docs' kind, (tags->>'paid') paid, count(*)::int n from admin_list_rows where list = 'people:tutor' group by 1, 2 order by 1, 2`)).rows
    console.log('docs kind × feePaid:', JSON.stringify(rk))
  } finally {
    await c.end()
  }
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
