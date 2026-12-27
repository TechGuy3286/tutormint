/**
 * scripts/report-pr37-indexes.ts — read-only. The indexes behind the PR-37
 * "Matching tutors" candidate read, and row counts (counts only).
 *   npx tsx --env-file=.env.local scripts/report-pr37-indexes.ts
 */
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

async function main() {
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 60000 })
  await c.connect()
  try {
    await c.query('set default_transaction_read_only = on')
    const idx = (
      await c.query(
        `select tablename, indexdef from pg_indexes where schemaname = 'public' and tablename = any($1) order by tablename, indexname`,
        [['tutor_subjects', 'job_subjects', 'tutor_areas', 'applications', 'tutor_profiles', 'admin_list_rows', 'member_follow_ups']],
      )
    ).rows
    for (const r of idx) console.log(`${r.tablename}: ${r.indexdef.replace(/^CREATE (UNIQUE )?INDEX \S+ ON public\.\S+ USING /, '$1')}`)
    const n = (
      await c.query(`select
        (select count(*) from tutor_subjects)::int ts, (select count(*) from tutor_areas)::int ta,
        (select count(*) from tutor_profiles)::int tp, (select count(*) from job_subjects)::int js,
        (select count(distinct tutor_id) from tutor_areas where lower(trim(city)) = 'faisalabad')::int fsd_area_tutors,
        (select count(*) from tutor_profiles where lower(trim(city)) = 'faisalabad')::int fsd_main`)
    ).rows[0]
    console.log(JSON.stringify(n))
    const jobs = (await c.query(`select ref_id, status, city, area, teaching_mode, gender_preference, (select count(*) from job_subjects s where s.job_id = j.id)::int subjects, (select count(*) from applications a where a.job_id = j.id)::int apps from jobs j where ref_id in ('TM-4023', 'TM-4022')`)).rows
    console.log(JSON.stringify(jobs))
    const cons = (await c.query(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'member_follow_ups_source_check'`)).rows[0]
    console.log('source check:', cons?.d)
  } finally {
    await c.end()
  }
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
