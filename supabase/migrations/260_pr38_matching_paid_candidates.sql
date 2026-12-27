-- 260_pr38_matching_paid_candidates.sql (PR-38, owner 27 Dec 2026)
--
-- The "Matching tutors" box lists PAID tutors only and adds "Close matches"
-- when a tuition has fewer than 5 exact matches. One pre-filter serves both:
--
-- admin_matching_paid_candidates(job, master_ids, city) — the tutors who COULD
-- be listed: they paid the Verification Fee, teach one of `p_master_ids`
-- (taxonomy rows: the tuition's own for exact matches and nearby cities; the
-- tuition's subject group and level for close matches), have not applied to
-- this tuition, and — when `p_city` is given — teach in that city (their main
-- city or a chosen area's city). A NECESSARY-conditions pre-filter only; who is
-- listed, in which section and in what order is decided in TypeScript by the
-- existing rules (lib/tutorTeasersCore jobMatches, lib/matchingTutorsCore).
-- Service role only. No row is changed; migration 259's function stays.
-- Additive, idempotent, no begin/commit (the apply script wraps it).

create or replace function public.admin_matching_paid_candidates(p_job uuid, p_master_ids integer[], p_city text)
returns table (tutor_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select distinct ts.tutor_id
  from public.tutor_subjects ts
  join public.tutor_profiles tp on tp.id = ts.tutor_id and tp.verified_fee_paid_at is not null
  where ts.master_id = any (coalesce(p_master_ids, '{}'::integer[]))
    and not exists (select 1 from public.applications a where a.job_id = p_job and a.tutor_id = ts.tutor_id)
    and (
      nullif(lower(btrim(coalesce(p_city, ''))), '') is null
      or lower(btrim(coalesce(tp.city, ''))) = lower(btrim(p_city))
      or exists (
        select 1 from public.tutor_areas ta
        where ta.tutor_id = ts.tutor_id and lower(btrim(coalesce(ta.city, ''))) = lower(btrim(p_city))
      )
    )
$$;
revoke all on function public.admin_matching_paid_candidates(uuid, integer[], text) from public, anon, authenticated;
grant execute on function public.admin_matching_paid_candidates(uuid, integer[], text) to service_role;
