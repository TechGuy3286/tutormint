-- 254_pr31_tuition_pause_setting.sql (PR-31 Part A, owner 13 Dec 2026)
--
-- 1. app_settings 'tuitions.pause_after_days' — how many days an open tuition
--    stays live before the nightly check pauses it (posted or last reopened +
--    N days). Default '20': today's rule (TUITION_LIVE_DAYS, owner 21 Oct 2026),
--    so nothing changes until the Owner changes it. Whole number 3–90.
-- 2. Owner only, in the database too: a RESTRICTIVE policy on app_settings
--    lets an authenticated caller insert/update/delete that key only when they
--    are the Owner (is_admin_with('{owner}')). Reading stays public like every
--    other app_settings row (the number is not secret; public pages need it).
-- 3. jobs.pause_extend_days / pause_extend_base — the Owner's per-tuition
--    "Extend by 7 days". The extra days count only while the tuition's clock
--    base (coalesce(resumed_at, created_at)) still equals pause_extend_base, so
--    any reopen (which moves resumed_at) restarts the count with no extension,
--    on every path. Service role only: members never get UPDATE on new jobs
--    columns (migration 103's deny-by-default), and a member INSERT cannot set
--    them (trigger below).
-- Additive, idempotent, no begin/commit (the apply script wraps it).

-- 1 ---------------------------------------------------------------------------
insert into public.app_settings (key, value) values ('tuitions.pause_after_days', '20')
on conflict (key) do nothing;

-- 2 ---------------------------------------------------------------------------
drop policy if exists app_settings_pause_days_owner_insert on public.app_settings;
create policy app_settings_pause_days_owner_insert on public.app_settings
  as restrictive for insert to authenticated, anon
  with check (key <> 'tuitions.pause_after_days' or public.is_admin_with(array['owner']));

drop policy if exists app_settings_pause_days_owner_update on public.app_settings;
create policy app_settings_pause_days_owner_update on public.app_settings
  as restrictive for update to authenticated, anon
  using (key <> 'tuitions.pause_after_days' or public.is_admin_with(array['owner']))
  with check (key <> 'tuitions.pause_after_days' or public.is_admin_with(array['owner']));

drop policy if exists app_settings_pause_days_owner_delete on public.app_settings;
create policy app_settings_pause_days_owner_delete on public.app_settings
  as restrictive for delete to authenticated, anon
  using (key <> 'tuitions.pause_after_days' or public.is_admin_with(array['owner']));

-- 3 ---------------------------------------------------------------------------
alter table public.jobs add column if not exists pause_extend_days integer not null default 0;
alter table public.jobs add column if not exists pause_extend_base timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'jobs_pause_extend_days_range') then
    alter table public.jobs add constraint jobs_pause_extend_days_range check (pause_extend_days between 0 and 365);
  end if;
end $$;

revoke update (pause_extend_days, pause_extend_base) on public.jobs from authenticated, anon;

create or replace function public.guard_job_pause_extend()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Members (PostgREST with a user or anon token) never set an extension.
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    new.pause_extend_days := 0;
    new.pause_extend_base := null;
  end if;
  return new;
end $$;

drop trigger if exists jobs_guard_pause_extend on public.jobs;
create trigger jobs_guard_pause_extend
  before insert on public.jobs
  for each row execute function public.guard_job_pause_extend();

-- 4 ---------------------------------------------------------------------------
-- PR-31 Part D: Admin → Applications "Forward to parents" read its card details
-- in ~50 chunked requests (jobs, parents, subjects, contacts, tutors, tutor
-- profiles, tutor subjects, plans — 100 ids a request). One call returns the
-- same rows, in the same order (lib/applicantForwards keeps the step-by-step
-- reads as the fallback). Service role only.
create or replace function public.admin_forward_details(p_job_ids uuid[], p_tutor_ids uuid[])
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with j as (
    select id, ref_id, title, class_level, city, area, status, pause_source, created_at, parent_id, public_slug
      from public.jobs where id = any(p_job_ids)
  )
  select jsonb_build_object(
    'jobs', coalesce((select jsonb_agg(to_jsonb(x) order by x.id) from j x), '[]'::jsonb),
    'parents', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name, 'phone_number', p.phone_number,
               'whatsapp', p.whatsapp, 'is_team_account', p.is_team_account) order by p.id)
        from public.profiles p where p.id in (select parent_id from j where parent_id is not null)), '[]'::jsonb),
    'job_subjects', coalesce((
      select jsonb_agg(jsonb_build_object('job_id', s.job_id, 'master_id', s.master_id) order by s.job_id, s.master_id)
        from public.job_subjects s where s.job_id = any(p_job_ids)), '[]'::jsonb),
    'contacts', coalesce((
      select jsonb_agg(jsonb_build_object('job_id', c.job_id, 'contact_name', c.contact_name, 'contact_phone', c.contact_phone,
               'contact_whatsapp', c.contact_whatsapp) order by c.job_id)
        from public.job_contacts c where c.job_id = any(p_job_ids)), '[]'::jsonb),
    'tutors', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name, 'avatar_url', p.avatar_url,
               'profile_pic_status', p.profile_pic_status) order by p.id)
        from public.profiles p where p.id = any(p_tutor_ids)), '[]'::jsonb),
    'tutor_profiles', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'slug', t.slug, 'city', t.city, 'area', t.area, 'gender', t.gender,
               'experience_years', t.experience_years, 'show_avatar', t.show_avatar) order by t.id)
        from public.tutor_profiles t where t.id = any(p_tutor_ids)), '[]'::jsonb),
    'tutor_subjects', coalesce((
      select jsonb_agg(jsonb_build_object('tutor_id', s.tutor_id, 'master_id', s.master_id) order by s.tutor_id, s.master_id)
        from public.tutor_subjects s where s.tutor_id = any(p_tutor_ids)), '[]'::jsonb),
    'subs', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', s.user_id, 'plan_code', s.plan_code) order by s.user_id, s.plan_code)
        from public.subscriptions s
       where s.status = 'active' and s.expires_at > now() and s.user_id = any(p_tutor_ids)), '[]'::jsonb)
  )
$$;

revoke all on function public.admin_forward_details(uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.admin_forward_details(uuid[], uuid[]) to service_role;
