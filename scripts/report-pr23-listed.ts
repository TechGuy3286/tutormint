/** PR-23 read-only: tutors in listed_tutor_slugs() now, and how many of them have an approved profile photo (= the old rule). Counts only. */
// @ts-expect-error pg ships no bundled types
import pg from 'pg'
async function main() {
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 30000 })
  await c.connect()
  try {
    const r = await c.query(`select count(*) n, count(*) filter (where p.profile_pic_status = 'approved') with_photo from listed_tutor_slugs() s join tutor_profiles tp on tp.slug = s.slug join profiles p on p.id = tp.id`)
    console.log(`listed_tutor_slugs(): ${r.rows[0].n} (with an approved photo: ${r.rows[0].with_photo})`)
    const v = await c.query(`select count(*) filter (where verified_ok) v from tutor_rank_cache`)
    console.log(`rank cache verified_ok: ${v.rows[0].v}`)
  } finally { await c.end() }
}
main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1) })
