/**
 * scripts/report-pr30-staff.ts — READ ONLY (PR-30 Part B audit).
 *   npx tsx --env-file=.env.local scripts/report-pr30-staff.ts
 * Prints staff and former staff names (name fields only — never a phone,
 * email or CNIC), and open claims / assignments still held by former staff.
 */
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

async function main() {
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 30000 })
  await c.connect()
  try {
    const cols = await c.query(`select column_name from information_schema.columns where table_schema='public' and table_name='profiles' and column_name ~ 'name'`)
    console.log('name columns:', cols.rows.map((r: { column_name: string }) => r.column_name).join(', '))
    const r = await c.query(`select id, role, admin_role, full_name, display_name, cnic_name, former_staff_at, former_staff_role, staff_paused_at
      from profiles where admin_role is not null or former_staff_at is not null order by former_staff_at nulls first, full_name`)
    for (const p of r.rows) console.log(JSON.stringify({ id: p.id.slice(0, 8), role: p.role, ar: p.admin_role, full: p.full_name, disp: p.display_name, cnic: p.cnic_name, former: p.former_staff_at, formerRole: p.former_staff_role, paused: p.staff_paused_at }))
  } finally {
    await c.end()
  }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : 'failed'); process.exit(1) })
