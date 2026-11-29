/** PR-23 read-only: nullability + check constraints of the tables the erase writes (schema only). */
// @ts-expect-error pg ships no bundled types
import pg from 'pg'
async function main() {
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 30000 })
  await c.connect()
  try {
    const tables = (process.argv[2] ?? 'job_contacts').split(',')
    const r = await c.query(`select table_name, column_name, is_nullable, column_default from information_schema.columns where table_schema='public' and table_name = any($1) and is_nullable = 'NO' order by table_name, ordinal_position`, [tables])
    for (const x of r.rows) console.log(`${x.table_name}.${x.column_name} NOT NULL default=${x.column_default ?? '-'}`)
    const k = await c.query(`select conrelid::regclass::text t, conname, pg_get_constraintdef(oid) d from pg_constraint where contype='c' and conrelid::regclass::text = any($1)`, [tables.map((t) => t)])
    for (const x of k.rows) console.log(x.t, x.conname, x.d.slice(0, 160))
  } finally { await c.end() }
}
main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1) })
