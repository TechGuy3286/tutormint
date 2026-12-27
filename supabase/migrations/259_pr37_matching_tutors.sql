-- 259_pr37_matching_tutors.sql (PR-37, owner 27 Dec 2026)
--
-- The "Matching tutors" box on an open tuition's admin page.
--
-- 1. member_follow_ups.source may also be 'tuition_match' — "WhatsApp tutor"
--    in the box is a WhatsApp follow-up by the same rule as every other one
--    (lib/conversionCreditCore isRealFollowUp: channel whatsapp counts). Every
--    existing value stays allowed.
-- 2. tuition_match_sends — one row per "WhatsApp tutor" tap: which tuition,
--    which tutor, which staff member (and their name as shown), when, and the
--    follow-up it recorded. Shared by every staff member ("Sent ✓ by …");
--    never deleted. Ids, a staff name and a time only — never a phone, a
--    message or the tutor's name. Service role only (RLS on, no policy).
-- 3. admin_matching_tutor_candidates(job, city) — the tutors who COULD match:
--    they teach one of the tuition's taxonomy rows (subject at its level),
--    have not applied, and (for an in-person tuition with a city) teach in that
--    city — their main city or a chosen area's city. A NECESSARY-conditions
--    pre-filter only, so the box reads a few hundred tutors instead of all of
--    them; the match itself (Job Type, gender, the exclusions, the order) is
--    decided in TypeScript by the existing rules (lib/tutorTeasersCore
--    jobMatches, lib/matchingTutorsCore). Service role only.
-- No member row is changed. Additive, idempotent, no begin/commit (the apply
-- script wraps it).

-- 1 ---------------------------------------------------------------------------
alter table public.member_follow_ups drop constraint if exists member_follow_ups_source_check;
alter table public.member_follow_ups
  add constraint member_follow_ups_source_check
  check (source in ('stuck', 'unpaid', 'abandoned', 'documents', 'status_image', 'parents', 'social_links', 'welcome', 'tuition_match'));

-- 2 ---------------------------------------------------------------------------
create table if not exists public.tuition_match_sends (
  id            uuid primary key default gen_random_uuid(),
  job_id        uuid not null references public.jobs (id),
  tutor_id      uuid not null references public.profiles (id),
  staff_id      uuid references public.profiles (id),
  staff_name    text,
  follow_up_id  uuid,
  created_at    timestamptz not null default now()
);
create index if not exists tuition_match_sends_job_idx on public.tuition_match_sends (job_id, tutor_id, created_at desc);
create index if not exists tuition_match_sends_tutor_idx on public.tuition_match_sends (tutor_id, created_at desc);
alter table public.tuition_match_sends enable row level security;
revoke all on public.tuition_match_sends from anon, authenticated;

-- 3 ---------------------------------------------------------------------------
create or replace function public.admin_matching_tutor_candidates(p_job uuid, p_city text)
returns table (tutor_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select distinct ts.tutor_id
  from public.job_subjects js
  join public.tutor_subjects ts on ts.master_id = js.master_id
  where js.job_id = p_job
    and not exists (select 1 from public.applications a where a.job_id = p_job and a.tutor_id = ts.tutor_id)
    and (
      nullif(lower(btrim(coalesce(p_city, ''))), '') is null
      or exists (
        select 1 from public.tutor_profiles tp
        where tp.id = ts.tutor_id and lower(btrim(coalesce(tp.city, ''))) = lower(btrim(p_city))
      )
      or exists (
        select 1 from public.tutor_areas ta
        where ta.tutor_id = ts.tutor_id and lower(btrim(coalesce(ta.city, ''))) = lower(btrim(p_city))
      )
    )
$$;
revoke all on function public.admin_matching_tutor_candidates(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_matching_tutor_candidates(uuid, text) to service_role;
