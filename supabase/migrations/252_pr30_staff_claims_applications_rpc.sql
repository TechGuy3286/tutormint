-- 252_pr30_staff_claims_applications_rpc.sql (owner, 8 Dec 2026 — PR-30)
--
-- 1. member_work_claims.release_reason may also be 'former_staff': when a staff
--    member is removed from the team (Team → Former staff) every open claim of
--    theirs ("I'm on it", follow-up mode holds) is released back to unassigned
--    with this reason. Widening a check list only — no row changes.
-- 2. admin_applications_board() — Admin → Applications in ONE round trip
--    (PR-30 Part D). Returns, as one jsonb value (so PostgREST's 1,000-row cap
--    never applies), exactly the rows the board loader used to read in seven
--    steps one after another: the live applications (not withdrawn, with a
--    tuition) ordered by id, and for them their tutors' flags / names /
--    numbers / pictures, scheduled erasures, tuition owners (+ owner names),
--    tuitions, staff first-opened times, follow-ups (not undone), parent
--    contacts and consent records. Every rule (the People rule, erase holds,
--    hidden tuitions, the follow-up schedule) stays in lib/ — this function
--    only reads. Service role only.
-- 3. admin_forward_inputs() — the Forward to parents panel's inputs (all
--    applications, tuition_access, contact_reveals, hidden tuitions, the
--    tutors' fee / block flags, forwards and outcomes) in ONE round trip, in
--    the orders the loader read them. Service role only.
-- Additive and re-runnable. No begin/commit (the apply script wraps it).

-- 1 ---------------------------------------------------------------------------
alter table public.member_work_claims drop constraint if exists member_work_claims_release_reason_check;
alter table public.member_work_claims add constraint member_work_claims_release_reason_check
  check (release_reason is null or release_reason in ('skip', 'done', 'expired', 'released', 'reassigned', 'former_staff'));

-- 2 ---------------------------------------------------------------------------
create or replace function public.admin_applications_board()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with live as (
    select a.id, a.job_id, a.tutor_id, a.stage, a.stage_changed_at, a.stage_changed_by_name,
           a.created_at, a.withdrawn_at, a.worked_at, a.worked_by_name
      from public.applications a
     where a.withdrawn_at is null and a.job_id is not null
  ),
  tutor_ids as (select distinct tutor_id as id from live),
  job_ids as (select distinct job_id as id from live),
  owner_rows as (select o.job_id, o.staff_id from public.tuition_owners o where o.job_id in (select id from job_ids)),
  job_rows as (
    select j.id, j.created_at, j.status, j.ref_id, j.title, j.city, j.public_slug, j.job_tx_id, j.parent_id
      from public.jobs j where j.id in (select id from job_ids)
  )
  select jsonb_build_object(
    'apps', coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from live l), '[]'::jsonb),
    'tutors', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'role', p.role, 'is_seed', p.is_seed, 'is_team_account', p.is_team_account,
               'is_test_name', p.is_test_name, 'hidden_from_public', p.hidden_from_public, 'erased_at', p.erased_at,
               'full_name', p.full_name, 'phone_number', p.phone_number, 'whatsapp', p.whatsapp, 'avatar_url', p.avatar_url)
             order by p.id)
        from public.profiles p where p.id in (select id from tutor_ids)), '[]'::jsonb),
    'tutor_profiles', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'slug', t.slug, 'avatar_url', t.avatar_url, 'gender', t.gender) order by t.id)
        from public.tutor_profiles t where t.id in (select id from tutor_ids)), '[]'::jsonb),
    'erasing', coalesce((
      select jsonb_agg(distinct e.member_id)
        from public.account_erasures e
       where e.status in ('scheduled', 'failed') and e.member_id in (select id from tutor_ids)), '[]'::jsonb),
    'owners', coalesce((select jsonb_agg(jsonb_build_object('job_id', o.job_id, 'staff_id', o.staff_id) order by o.job_id) from owner_rows o), '[]'::jsonb),
    'owner_names', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name, 'former_staff_at', p.former_staff_at) order by p.id)
        from public.profiles p where p.id in (select staff_id from owner_rows where staff_id is not null)), '[]'::jsonb),
    'jobs', coalesce((select jsonb_agg(to_jsonb(j) order by j.id) from job_rows j), '[]'::jsonb),
    'views', coalesce((
      select jsonb_agg(jsonb_build_object('application_id', v.application_id, 'seen_at', v.seen_at) order by v.application_id)
        from public.application_views v where v.application_id in (select id from live)), '[]'::jsonb),
    'follow_ups', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'application_id', f.application_id, 'stage', f.stage, 'kind', f.kind,
               'recipient', f.recipient, 'message_key', f.message_key, 'staff_name', f.staff_name, 'created_at', f.created_at) order by f.id)
        from public.application_follow_ups f
       where f.undone_at is null and f.application_id in (select id from live)), '[]'::jsonb),
    'contacts', coalesce((
      select jsonb_agg(jsonb_build_object('job_id', c.job_id, 'contact_name', c.contact_name, 'contact_phone', c.contact_phone,
               'contact_whatsapp', c.contact_whatsapp) order by c.job_id)
        from public.job_contacts c where c.job_id in (select id from job_ids)), '[]'::jsonb),
    'parents', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name, 'phone_number', p.phone_number,
               'whatsapp', p.whatsapp, 'is_team_account', p.is_team_account) order by p.id)
        from public.profiles p where p.id in (select parent_id from job_rows where parent_id is not null)), '[]'::jsonb),
    'consents', coalesce((
      select jsonb_agg(jsonb_build_object('job_id', c.job_id, 'status', c.status, 'method', c.method,
               'recorded_by_name', c.recorded_by_name, 'recorded_at', c.recorded_at, 'note', c.note) order by c.job_id)
        from public.tuition_consents c where c.job_id in (select id from job_ids)), '[]'::jsonb)
  )
$$;

revoke all on function public.admin_applications_board() from public, anon, authenticated;
grant execute on function public.admin_applications_board() to service_role;

-- 3 ---------------------------------------------------------------------------
create or replace function public.admin_forward_inputs()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with tutor_ids as (
    select tutor_id as id from public.applications
    union select tutor_id from public.tuition_access
    union select tutor_id from public.contact_reveals where job_contact_id is not null
  )
  select jsonb_build_object(
    'apps', coalesce((
      select jsonb_agg(jsonb_build_object('job_id', a.job_id, 'tutor_id', a.tutor_id, 'created_at', a.created_at, 'withdrawn_at', a.withdrawn_at) order by a.id)
        from public.applications a), '[]'::jsonb),
    'access', coalesce((
      select jsonb_agg(jsonb_build_object('job_id', v.job_id, 'tutor_id', v.tutor_id, 'created_at', v.created_at) order by v.created_at, v.tutor_id, v.job_id)
        from public.tuition_access v), '[]'::jsonb),
    'reveals', coalesce((
      select jsonb_agg(jsonb_build_object('job_contact_id', r.job_contact_id, 'tutor_id', r.tutor_id, 'created_at', r.created_at) order by r.created_at, r.tutor_id)
        from public.contact_reveals r where r.job_contact_id is not null), '[]'::jsonb),
    'hidden', coalesce((select jsonb_agg(j.id order by j.id) from public.jobs j where j.status = 'hidden'), '[]'::jsonb),
    'tutors', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'verified_fee_paid_at', t.verified_fee_paid_at) order by t.id)
        from public.tutor_profiles t where t.id in (select id from tutor_ids)), '[]'::jsonb),
    'profiles', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'is_suspended', p.is_suspended, 'is_banned', p.is_banned,
               'hidden_from_public', p.hidden_from_public, 'is_test_name', p.is_test_name, 'is_seed', p.is_seed) order by p.id)
        from public.profiles p where p.id in (select id from tutor_ids)), '[]'::jsonb),
    'forwards', coalesce((
      select jsonb_agg(jsonb_build_object('job_id', f.job_id, 'tutor_ids', f.tutor_ids, 'created_at', f.created_at,
               'staff_name', f.staff_name, 'channel', f.channel) order by f.created_at, f.id)
        from public.applicant_forwards f where f.undone_at is null), '[]'::jsonb),
    'outcomes', coalesce((
      select jsonb_agg(jsonb_build_object('job_id', o.job_id, 'outcome', o.outcome, 'tutor_id', o.tutor_id, 'note', o.note,
               'created_at', o.created_at, 'staff_name', o.staff_name) order by o.created_at, o.id)
        from public.applicant_forward_outcomes o), '[]'::jsonb)
  )
$$;

revoke all on function public.admin_forward_inputs() from public, anon, authenticated;
grant execute on function public.admin_forward_inputs() to service_role;
