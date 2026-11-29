/** PR-23 read-only: for erased members, do their user_documents / address_suggestions point at files still in storage? Prints counts and bucket/path SHAPES only (ids cut, no names). */
// @ts-expect-error pg ships no bundled types
import pg from 'pg'
async function main() {
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 30000 })
  await c.connect()
  try {
    const r = await c.query(`select d.user_id, d.kind, d.status, d.original_path, d.preview_path,
        exists(select 1 from storage.objects o where o.name = d.original_path) orig_exists,
        exists(select 1 from storage.objects o where o.name = d.preview_path) prev_exists,
        (select string_agg(o.bucket_id, ',') from storage.objects o where o.name in (d.original_path, d.preview_path)) b
      from user_documents d join profiles p on p.id = d.user_id where p.erased_at is not null`)
    const shape = (s: string | null) => (s ?? '').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '<uuid>').replace(/\d{6,}/g, '<n>')
    for (const x of r.rows) console.log(x.user_id.slice(0, 8), x.kind, x.status, shape(x.original_path), x.orig_exists, x.prev_exists, x.b)
    const cols = await c.query(`select column_name from information_schema.columns where table_schema='public' and table_name='user_documents' order by ordinal_position`)
    console.log(cols.rows.map((x: { column_name: string }) => x.column_name).join(', '))
    const o = await c.query(`select bucket_id, count(*) from storage.objects o where exists (select 1 from profiles p where p.erased_at is not null and position(p.id::text in o.name) > 0) group by 1`)
    console.log('objects naming an erased id anywhere in the path:', o.rows)
  } finally { await c.end() }
}
main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1) })
