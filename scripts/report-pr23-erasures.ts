/** PR-23 read-only: every account_erasures row (status, error with digits/emails masked), and what each erased profile still holds (yes/no flags only — never a value). */
// @ts-expect-error pg ships no bundled types
import pg from 'pg'
const mask = (s: string | null) => (s ?? '').replace(/\S+@\S+/g, '[email]').replace(/\d{4,}/g, '[digits]')
async function main() {
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 30000 })
  await c.connect()
  try {
    const e = await c.query(`select e.id, e.member_id, e.status, e.source, e.requested_at, e.due_at, e.done_at, e.error, e.summary, p.role, p.erased_at is not null erased, p.city from account_erasures e left join profiles p on p.id = e.member_id order by e.requested_at`)
    for (const r of e.rows) console.log(JSON.stringify({ id: r.id.slice(0, 8), member: r.member_id.slice(0, 8), status: r.status, source: r.source, req: r.requested_at, due: r.due_at, done: r.done_at, role: r.role, erased: r.erased, city: r.city, error: mask(r.error), summary: r.summary }))
    const f = await c.query(`select p.id, p.role, p.erased_at, p.full_name = 'Deleted user' named,
        coalesce(p.cnic_number,'') <> '' cnic, coalesce(p.address,'') <> '' address, coalesce(p.phone_number,'') <> '' phone, coalesce(p.whatsapp,'') <> '' wa, coalesce(p.secondary_phone,'') <> '' phone2,
        coalesce(p.avatar_url,'') <> '' avatar, p.email not like 'erased-%' email_left, coalesce(p.cnic_name,'') <> '' cnic_name, coalesce(p.display_name,'') <> '' display_name, coalesce(p.cnic_image_path,'') <> '' cnic_img,
        (select count(*) from user_documents d where d.user_id = p.id) docs,
        (select string_agg(d.kind || ':' || coalesce(d.status,'-'), ',') from user_documents d where d.user_id = p.id) doc_kinds,
        (select count(*) from tutor_areas a where a.tutor_id = p.id) areas,
        (select count(*) from storage.objects o where (storage.foldername(o.name))[1] = p.id::text) files,
        (select string_agg(distinct o.bucket_id, ',') from storage.objects o where (storage.foldername(o.name))[1] = p.id::text) buckets,
        (select count(*) from address_suggestions s where s.user_id = p.id) addr_sugg,
        (select (coalesce(t.bio,'') <> '' or coalesce(t.headline,'') <> '' or coalesce(t.selfie_url,'') <> '' or coalesce(t.cnic_front_url,'') <> '' or coalesce(t.cnic_back_url,'') <> '' or coalesce(t.avatar_url,'') <> '' or coalesce(t.phone_number,'') <> '' or coalesce(t.whatsapp_number,'') <> '' or coalesce(t.video_youtube_id,'') <> '' or t.slug not like 'deleted-%') from tutor_profiles t where t.id = p.id) tp_left,
        (select count(*) from auth.users u where u.id = p.id and u.email not like 'erased-%') auth_left,
        (select count(*) from erased_fingerprints x where x.member_id = p.id) fps
      from profiles p where p.erased_at is not null or p.full_name = 'Deleted user' order by p.erased_at`)
    for (const r of f.rows) console.log(JSON.stringify({ ...r, id: r.id.slice(0, 8) }))
  } finally { await c.end() }
}
main().catch((e) => { console.error(mask(String(e?.message ?? e))); process.exit(1) })
