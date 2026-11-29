/** PR-23 read-only (C.5): tutors who finished onboarding with no profile photo — dates and status facts only, no names/contacts. */
// @ts-expect-error pg ships no bundled types
import pg from 'pg'
async function main() {
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 30000 })
  await c.connect()
  try {
    const r = await c.query(`select p.created_at::date joined, tp.onboarded_at::date onboarded, p.profile_pic_status pic, p.profile_pic_reason is not null had_reason, tp.imported, p.avatar_pending_url is not null pending,
        (select count(*) from admin_audit_log a where a.target_id = p.id::text and a.action ilike '%photo%') photo_audit,
        (select string_agg(distinct a.action, ',') from admin_audit_log a where a.target_id = p.id::text and (a.action ilike '%photo%' or a.action ilike '%avatar%' or a.action ilike '%onboard%')) actions,
        (select string_agg(distinct l.event, ',') from user_activity_log l where l.user_id = p.id and (l.event ilike '%photo%' or l.event ilike '%avatar%')) events
      from profiles p join tutor_profiles tp on tp.id = p.id
      where p.role = 'tutor' and p.erased_at is null and coalesce(btrim(p.avatar_url), '') = '' and tp.onboarded_at is not null
        and coalesce(p.is_seed,false) = false and coalesce(p.is_team_account,false) = false and coalesce(p.is_test_name,false) = false
      order by tp.onboarded_at`)
    console.table(r.rows)
  } finally { await c.end() }
}
main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1) })
