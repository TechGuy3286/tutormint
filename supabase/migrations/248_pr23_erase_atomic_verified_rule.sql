-- 248_pr23_erase_atomic_verified_rule.sql (owner, 29 Nov 2026 — PR-23)
--
-- 1. account_erasures: a step ledger so an erase is resumable and never shows
--    "erased" until every step has succeeded — steps (step → time done),
--    failed_step (the step that failed last), files (the stored files the
--    erase found BEFORE the rows that name them were removed: bucket + path
--    only, which carry ids and timestamps, never a name).
-- 2. address_suggestions.document_id: ON DELETE SET NULL. The PR-07 foreign key
--    had no action, so deleting the member's user_documents failed every erase
--    of a tutor whose CNIC back had been address-read — the cause of the
--    half-finished erases (the erase now deletes address_suggestions first, too).
-- 3. erase_member_rows(): every row change of an erase in ONE transaction —
--    all or nothing. Service role only. The profile / tutor patches come from
--    lib/accountEraseCore (one source of the cleared fields); the masked texts
--    (notes, call notes, application messages, tuition descriptions, payment
--    payloads) are computed by the app and applied here.
-- 4. The Verified rule (owner): fee paid + CNIC approved; the profile photo is
--    optional like the selfie.
--      listed_tutor_slugs()         — Google indexing / sitemap
--      refresh_tutor_rank_cache()   — the cached verified_ok ("Verified first")
--      rank_tutors_live()           — the same expression in the fallback
--    The two ranking bodies are patched in place (only the badge lines change;
--    plpgsql + force_custom_plan are kept). Re-runnable: a second run finds the
--    new lines and changes nothing.
-- No member row is changed by this migration.

-- 1 -----------------------------------------------------------------------------
alter table public.account_erasures add column if not exists steps jsonb not null default '{}'::jsonb;
alter table public.account_erasures add column if not exists failed_step text;
alter table public.account_erasures add column if not exists files jsonb not null default '[]'::jsonb;

-- 2 -----------------------------------------------------------------------------
alter table public.address_suggestions drop constraint if exists address_suggestions_document_id_fkey;
alter table public.address_suggestions
  add constraint address_suggestions_document_id_fkey
  foreign key (document_id) references public.user_documents (id) on delete set null;

-- 3 -----------------------------------------------------------------------------
create or replace function public.erase_member_rows(p_uid uuid, p_profile jsonb, p_tutor jsonb, p_texts jsonb, p_email text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  sets text;
  n_docs integer := 0;
begin
  if p_uid is null or p_profile is null or jsonb_typeof(p_profile) <> 'object' then
    raise exception 'erase_member_rows: profile patch missing';
  end if;
  if not exists (select 1 from public.profiles where id = p_uid) then
    raise exception 'erase_member_rows: member not found';
  end if;
  if exists (select 1 from public.profiles where id = p_uid and admin_role is not null) then
    raise exception 'erase_member_rows: a staff account cannot be erased';
  end if;

  -- The CNIC address read (PR-07) points at the documents: it goes first.
  delete from public.address_suggestions
   where user_id = p_uid
      or document_id in (select id from public.user_documents where user_id = p_uid);

  -- The profile (erased_at set here, so the note guard allows the masking below).
  select string_agg(format('%I = r.%I', k, k), ', ') into sets from jsonb_object_keys(p_profile) k;
  execute format('update public.profiles p set %s from jsonb_populate_record(null::public.profiles, $1) r where p.id = $2', sets)
    using p_profile, p_uid;
  update public.profiles set linked_account_id = null where linked_account_id = p_uid;

  if p_tutor is not null and jsonb_typeof(p_tutor) = 'object' and exists (select 1 from public.tutor_profiles where id = p_uid) then
    select string_agg(format('%I = r.%I', k, k), ', ') into sets from jsonb_object_keys(p_tutor) k;
    execute format('update public.tutor_profiles t set %s from jsonb_populate_record(null::public.tutor_profiles, $1) r where t.id = $2', sets)
      using p_tutor, p_uid;
  end if;

  delete from public.tutor_areas where tutor_id = p_uid;
  delete from public.tutor_field_history where tutor_id = p_uid;
  delete from public.slug_history where tutor_id = p_uid;
  delete from public.user_documents where user_id = p_uid;
  get diagnostics n_docs = row_count;
  delete from public.avatar_rotations where user_id = p_uid;
  delete from public.phone_otps where user_id = p_uid;
  delete from public.tutor_search_alerts where user_id = p_uid;

  update public.messages
     set body = '[deleted]', message = '[deleted]', sender = '[deleted]',
         attachment_path = null, attachment_w = null, attachment_h = null, attachment_bytes = null
   where sender_id = p_uid;
  if coalesce(btrim(p_email), '') <> '' then
    update public.messages set recipient = '[deleted]' where recipient = p_email;
    update public.email_sends set recipient = '[deleted]' where recipient = p_email;
  end if;
  update public.admin_messages set body = '[deleted]' where member_id = p_uid and direction = 'in';
  update public.children set name = 'Child', notes = null where parent_id = p_uid;
  -- A tuition's seeded contact for this parent (staff posts, Number first).
  update public.job_contacts
     set contact_name = null, contact_phone = null, contact_whatsapp = null, contact_email = null, contact_address = null, contact_social = null
   where parent_account_id = p_uid or job_id in (select id from public.jobs where parent_id = p_uid);

  -- The masked texts (phones, CNICs, emails → masked), computed by the app.
  update public.member_notes m set body = r.v
    from jsonb_to_recordset(coalesce(p_texts -> 'member_notes', '[]'::jsonb)) as r(id uuid, v text)
   where m.id = r.id and m.member_id = p_uid and m.body is distinct from r.v;
  update public.tutor_contact_logs l set note = r.v
    from jsonb_to_recordset(coalesce(p_texts -> 'tutor_contact_logs', '[]'::jsonb)) as r(id uuid, v text)
   where l.id = r.id and l.tutor_id = p_uid;
  update public.applications a set message = r.v
    from jsonb_to_recordset(coalesce(p_texts -> 'applications', '[]'::jsonb)) as r(id uuid, v text)
   where a.id = r.id and a.tutor_id = p_uid;
  update public.jobs j set description = r.v
    from jsonb_to_recordset(coalesce(p_texts -> 'jobs', '[]'::jsonb)) as r(id uuid, v text)
   where j.id = r.id and j.parent_id = p_uid;
  update public.payments y set raw = r.raw
    from jsonb_to_recordset(coalesce(p_texts -> 'payments', '[]'::jsonb)) as r(id uuid, raw jsonb)
   where y.id = r.id and y.user_id = p_uid;
  update public.payments set screenshot_path = null, refund_proof_path = null
   where user_id = p_uid and (screenshot_path is not null or refund_proof_path is not null);

  -- Sign-in closed for good (migration 203).
  perform public.erase_auth_user(p_uid);

  return jsonb_build_object('documents', n_docs);
end
$$;
revoke all on function public.erase_member_rows(uuid, jsonb, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.erase_member_rows(uuid, jsonb, jsonb, jsonb, text) to service_role;

-- 4 -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.listed_tutor_slugs()
 RETURNS TABLE(slug text, updated_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- lastmod = the profile's last REAL change (PR-11, migration 239), never before it was created.
  select d.slug, greatest(d.created_at, coalesce(tp.content_updated_at, tp.updated_at, d.created_at))
  from tutor_directory d
  join tutor_profiles tp on tp.id = d.id
  join profiles p on p.id = d.id
  where d.slug is not null
    and coalesce(p.is_seed, false) = false
    -- The Verified rule (PR-23): fee paid + CNIC approved. Photo and selfie optional.
    and tp.verified_fee_paid_at is not null
    -- CNIC approved = deriveCnicStatus(...) === 'approved' (marker + number + image)
    and (p.cnic_verified_at is not null or lower(coalesce(p.verification_state, '')) = 'approved')
    and coalesce(btrim(p.cnic_number), '') <> ''
    and coalesce(btrim(p.cnic_image_path), '') <> '';
$function$;

do $do$
declare
  fn text;
  def text;
  patched text;
begin
  foreach fn in array array['public.refresh_tutor_rank_cache(uuid[])', 'public.rank_tutors_live(integer,text,text,text,text,integer,integer,text,integer,integer,date,integer,integer,numeric,text,integer,integer[])'] loop
    def := pg_get_functiondef(fn::regprocedure);
    if position('PR-23 Verified rule' in def) > 0 then
      continue; -- already patched
    end if;
    patched := def;
    -- CNIC must be APPROVED (marker + number + image), not just submitted.
    patched := replace(patched,
      $a$and (x.cnic_docs and (x.cnic_marker or x.cnic_state in ('approved', 'submitted', 'rejected')))$a$,
      $b$and (x.cnic_docs and x.cnic_marker) -- PR-23 Verified rule: fee paid + CNIC approved$b$);
    -- The profile photo is optional.
    patched := replace(patched, $a$and (x.photo_file or x.photo_state = 'rejected')$a$, '');
    patched := replace(patched,
      $a$and not ((not (x.photo_file and x.photo_state = 'approved')) and (x.photo_state = 'rejected' or (x.photo_reason and x.photo_state <> 'approved')))$a$, '');
    if position('PR-23 Verified rule' in patched) = 0 or position('x.photo_file or x.photo_state' in patched) > 0 then
      raise exception 'PR-23: % — the badge lines were not found; nothing changed', fn;
    end if;
    execute patched;
  end loop;
end
$do$;
