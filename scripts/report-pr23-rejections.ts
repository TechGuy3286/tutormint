/** PR-23 read-only (F.2): the shapes of payments.rejection_reason (emails/digits masked) and whether reviewed_by is set — what the "Rejected:" line shows. */
// @ts-expect-error pg ships no bundled types
import pg from 'pg'
const mask = (s: string | null) => (s ?? '').replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g, '[email]').replace(/\d{4,}/g, '[digits]').slice(0, 80)
async function main() {
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 30000 })
  await c.connect()
  try {
    const r = await c.query(`select rejection_reason, reviewed_by is not null has_reviewer, reviewed_at::date d from payments where status = 'rejected' order by created_at desc limit 40`)
    for (const x of r.rows) console.log(x.d?.toISOString?.().slice(0, 10), x.has_reviewer, JSON.stringify(mask(x.rejection_reason)), /@/.test(x.rejection_reason ?? '') ? 'HAS@' : '')
    const a = await c.query(`select action, count(*) from admin_audit_log where action ilike 'payment.%reject%' group by 1`)
    console.table(a.rows)
    const d = await c.query(`select jsonb_object_keys(detail) k, count(*) from admin_audit_log where action ilike 'payment.%reject%' group by 1`)
    console.table(d.rows)
  } finally { await c.end() }
}
main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1) })
