/**
 * scripts/apply-migration-248.ts — applies supabase/migrations/248_pr23_erase_atomic_verified_rule.sql.
 * One transaction; without --apply it rolls back. Proves (inside a savepoint,
 * always rolled back) on an INVENTED member: an erase with a CNIC document and
 * a CNIC-address suggestion now completes (the PR-07 foreign key no longer
 * blocks it); every patched profile field is cleared; documents, address
 * suggestion, areas and one-time codes are gone; the auth user is scrubbed;
 * a failure part-way leaves NOTHING changed (all or nothing). Also: the two
 * ranking bodies carry the new Verified rule and still run; listed_tutor_slugs()
 * runs; the migration re-runs cleanly. Counts / yes-no only — nothing personal
 * is printed.
 *   npx tsx --env-file=.env.local scripts/apply-migration-248.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'
import { profileErasePatch, tutorErasePatch, PROFILE_FIELDS_CLEARED } from '../lib/accountEraseCore'

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/248_pr23_erase_atomic_verified_rule.sql', 'utf8')
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 120000 })
  await c.connect()
  await c.query('begin')
  try {
    await c.query(`set local lock_timeout = '10s'`)
    await c.query(sql)
    await c.query(sql) // re-runnable

    for (const fn of ['refresh_tutor_rank_cache', 'rank_tutors_live']) {
      const d = (await c.query(`select pg_get_functiondef(p.oid) d from pg_proc p where p.proname = $1 and p.pronamespace = 'public'::regnamespace`, [fn])).rows[0].d as string
      assert.ok(d.includes('PR-23 Verified rule'), `${fn}: new Verified rule`)
      assert.ok(!d.includes('x.photo_file or x.photo_state'), `${fn}: photo no longer required`)
      if (fn === 'rank_tutors_live') assert.ok(/plan_cache_mode/.test(d), 'rank_tutors_live keeps force_custom_plan')
    }
    await c.query('savepoint rk')
    const n = (await c.query(`select count(*) n from rank_tutors_live(null, null, null, null, null, null, null, null, 3, 0)`)).rows[0].n
    assert.ok(Number(n) >= 0, 'rank_tutors_live runs')
    await c.query(`select public.refresh_tutor_rank_cache(array[gen_random_uuid()])`)
    await c.query('rollback to savepoint rk')
    const slugs = (await c.query(`select count(*) n from listed_tutor_slugs()`)).rows[0].n
    const sdef = (await c.query(`select pg_get_functiondef('public.listed_tutor_slugs()'::regprocedure) d`)).rows[0].d as string
    assert.ok(sdef.includes('content_updated_at'), 'listed_tutor_slugs keeps the PR-11 lastmod')
    assert.ok(!sdef.includes("profile_pic_status = 'approved'"), 'listed_tutor_slugs no longer needs the photo')
    console.log(`listed_tutor_slugs() under the new rule: ${slugs}`)

    // erase_member_rows on an invented member -------------------------------------
    await c.query('savepoint e')
    const uid = randomUUID()
    const email = `invented-${uid.slice(0, 8)}@example.invalid`
    await c.query(
      `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, phone, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, 'not-a-hash', '920001234567', '{"full_name":"Invented Person","role":"tutor"}'::jsonb, '{"provider":"email"}'::jsonb, now(), now())`,
      [uid, email],
    )
    // The sign-up trigger may have made the profile; make sure it exists as a tutor.
    await c.query(
      `insert into profiles (id, full_name, email, phone_number, role) values ($1, 'Invented Person', $2, '', 'tutor')
       on conflict (id) do update set role = 'tutor'`,
      [uid, email],
    )
    await c.query(`update profiles set cnic_number = $2, address = 'Invented street', cnic_name = 'Invented Person', avatar_pending_url = 'x' where id = $1`, [uid, '0' + String(Date.now()).slice(-12)])
    await c.query(
      `insert into tutor_profiles (id, full_name, email, bio, slug) values ($1, 'Invented Person', $2, 'Invented bio', $3) on conflict (id) do update set bio = 'Invented bio'`,
      [uid, email, `invented-${uid.slice(0, 8)}`],
    )
    const doc = (await c.query(`insert into user_documents (user_id, kind, original_path, status) values ($1, 'cnic', $2, 'active') returning id`, [uid, `${uid}/cnic/1-original`])).rows[0].id
    await c.query(`insert into address_suggestions (user_id, document_id, address, city) values ($1, $2, 'Invented address', 'Lahore')`, [uid, doc])
    await c.query(`insert into member_notes (member_id, kind, body, staff_name) values ($1, 'note', 'called 03001234567', 'Invented staff')`, [uid])
    const note = (await c.query(`select id from member_notes where member_id = $1`, [uid])).rows[0].id

    // All or nothing: a broken patch fails the whole call and changes nothing.
    await c.query('savepoint bad')
    let failed = false
    try {
      await c.query(`select public.erase_member_rows($1, $2::jsonb, null, '{}'::jsonb, $3)`, [uid, JSON.stringify({ ...profileErasePatch(uid, new Date().toISOString()), not_a_column: 1 }), email])
    } catch {
      failed = true
    }
    await c.query('rollback to savepoint bad')
    assert.ok(failed, 'a broken step fails the call')
    const still = (await c.query(`select (select count(*) from user_documents where user_id = $1) d, (select count(*) from address_suggestions where user_id = $1) a, (select erased_at from profiles where id = $1) e`, [uid])).rows[0]
    assert.deepEqual([Number(still.d), Number(still.a), still.e], [1, 1, null], 'nothing changed after the failed call')

    const now = new Date().toISOString()
    const r = await c.query(`select public.erase_member_rows($1, $2::jsonb, $3::jsonb, $4::jsonb, $5) r`, [
      uid,
      JSON.stringify(profileErasePatch(uid, now)),
      JSON.stringify(tutorErasePatch(uid)),
      JSON.stringify({ member_notes: [{ id: note, v: 'called 0300•••••67' }] }),
      email,
    ])
    assert.equal(r.rows[0].r.documents, 1, 'one document removed')
    const p = (await c.query(`select ${PROFILE_FIELDS_CLEARED.join(', ')}, erased_at, is_suspended from profiles where id = $1`, [uid])).rows[0]
    assert.equal(p.full_name, 'Deleted user')
    for (const k of ['cnic_name', 'display_name', 'cnic_number', 'address', 'avatar_url', 'avatar_pending_url', 'whatsapp']) assert.equal(p[k], null, `profile ${k} cleared`)
    assert.ok(p.erased_at && p.is_suspended, 'erased + suspended')
    const t = (await c.query(`select bio, slug from tutor_profiles where id = $1`, [uid])).rows[0]
    assert.equal(t.bio, null, 'bio cleared')
    assert.ok(String(t.slug).startsWith('deleted-'), 'neutral slug')
    const left = (await c.query(`select (select count(*) from user_documents where user_id = $1) d, (select count(*) from address_suggestions where user_id = $1) a, (select body from member_notes where member_id = $1) nb, (select email from auth.users where id = $1) ue, (select phone from auth.users where id = $1) up`, [uid])).rows[0]
    assert.deepEqual([Number(left.d), Number(left.a)], [0, 0], 'documents + address suggestion gone')
    assert.ok(!/03001234567/.test(left.nb), 'note masked')
    assert.ok(String(left.ue).startsWith('erased-') && left.up === null, 'auth user scrubbed')
    // Re-runnable: a second run on the erased member succeeds and changes nothing more.
    await c.query(`select public.erase_member_rows($1, $2::jsonb, $3::jsonb, '{}'::jsonb, null)`, [uid, JSON.stringify(profileErasePatch(uid, now)), JSON.stringify(tutorErasePatch(uid))])
    for (const role of ['anon', 'authenticated']) {
      await c.query('savepoint g')
      let refused = false
      try {
        await c.query(`set local role ${role}`)
        await c.query(`select public.erase_member_rows($1, '{}'::jsonb, null, '{}'::jsonb, null)`, [uid])
      } catch {
        refused = true
      }
      await c.query('rollback to savepoint g')
      assert.ok(refused, `${role} cannot call erase_member_rows`)
    }
    await c.query('rollback to savepoint e')
    const fk = (await c.query(`select confdeltype from pg_constraint where conname = 'address_suggestions_document_id_fkey'`)).rows[0].confdeltype
    assert.equal(fk, 'n', 'address_suggestions.document_id ON DELETE SET NULL')
    console.log('erase_member_rows: all-or-nothing, re-runnable, service role only · address FK set null · ranking + sitemap on the new Verified rule')

    if (apply) {
      await c.query('commit')
      console.log('✓ migration 248 APPLIED')
    } else {
      await c.query('rollback')
      console.log('✓ dry run passed (rolled back). Re-run with --apply.')
    }
  } catch (e) {
    await c.query('rollback').catch(() => undefined)
    console.error('✗', e instanceof Error ? e.message : 'failed')
    process.exitCode = 1
  } finally {
    await c.end()
  }
}
main()
