// scripts/report-pr31-staff-status.ts — READ-ONLY (PR-31 Part B audit).
// Lists every staff / former-staff account with the status fields and the
// staff role audit events, so the "latest event wins" rule can be checked.
// Names and roles only — never a phone, email or CNIC.
// npx tsx --env-file=.env.local scripts/report-pr31-staff-status.ts
// @ts-expect-error pg ships no bundled types
import pg from 'pg'
const { Client } = pg

async function main() {
  const c = new Client({ connectionString: process.env.DATABASE_URL ?? process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } })
  await c.connect()
  try {
    const { rows } = await c.query(`
      select p.id, p.full_name, p.role, p.admin_role, p.former_staff_at, p.former_staff_role, p.staff_paused_at, p.is_suspended
        from profiles p
       where p.role = 'admin' or p.admin_role is not null or p.former_staff_at is not null
       order by p.full_name`)
    for (const r of rows) {
      const { rows: ev } = await c.query(
        `select action, created_at, detail->>'adminRole' as ar, detail->>'to' as to_role
           from admin_audit_log
          where target_id = $1 and action like 'staff.%'
          order by created_at`, [r.id])
      console.log(`${r.full_name} | role=${r.role} admin_role=${r.admin_role} former=${r.former_staff_at?.toISOString?.() ?? null} formerRole=${r.former_staff_role} paused=${r.staff_paused_at?.toISOString?.() ?? null} susp=${r.is_suspended}`)
      for (const e of ev) console.log(`    ${e.created_at.toISOString()} ${e.action} ${e.ar ?? ''}${e.to_role ? '→' + e.to_role : ''}`)
    }
  } finally {
    await c.end()
  }
}
main().catch((e) => { console.error(String(e)); process.exit(1) })
