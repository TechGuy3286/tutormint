/** PR-23 read-only: schema facts for the erase — columns of the personal tables, FKs into user_documents, the one tutor-media object naming an erased id (path shape only). */
// @ts-expect-error pg ships no bundled types
import pg from 'pg'
async function main() {
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 30000 })
  await c.connect()
  try {
    const tables = (process.argv[2] ?? 'profiles,tutor_profiles').split(',')
    for (const t of tables) {
      const r = await c.query(`select column_name, data_type from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position`, [t])
      console.log(`${t}: ` + r.rows.map((x: { column_name: string; data_type: string }) => x.column_name).join(', '))
    }
    const fk = await c.query(`select con.conname, con.conrelid::regclass::text tbl, con.confrelid::regclass::text ref, con.confdeltype from pg_constraint con where con.contype='f' and con.confrelid in ('public.user_documents'::regclass) `)
    console.table(fk.rows)
    const o = await c.query(`select o.bucket_id, regexp_replace(o.name, '[0-9a-f]{8}-[0-9a-f-]{27}', '<uuid>', 'g') n from storage.objects o where exists (select 1 from profiles p where p.erased_at is not null and position(p.id::text in o.name) > 0)`)
    console.table(o.rows)
  } finally { await c.end() }
}
main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1) })
