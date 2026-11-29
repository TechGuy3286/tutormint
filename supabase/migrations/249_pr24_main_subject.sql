-- 249_pr24_main_subject.sql (owner, 29 Nov 2026 — PR-24 Part A)
--
-- 1. tutor_main_subjects: each tutor's ONE main subject — one of their own
--    taxonomy_master rows (subject + level). It leads the profile title / meta,
--    the OG text, the structured data, the first subject chip and the
--    creatives. Chosen by lib/mainSubjectCore (experience → tagline/About →
--    highest degree → most-taught) and written by the app (service role) on a
--    profile save and by the 5-minute cron; `set_by_hand` = the tutor picked it
--    in Edit Profile, and the automatic choice never overwrites it while it is
--    still one of their subjects. Public read, like tutor_subjects: a subject
--    id per tutor, nothing personal. No write policy (service role only).
-- 2. tutor_main_subject_label(): the stored main subject first (the profile
--    address helper tutor_canonical_slug() reads it), else the old rule.
-- No member row is changed by this migration (the backfill is
-- scripts/dataop-pr24-main-subject.ts).

-- 1 -----------------------------------------------------------------------------
create table if not exists public.tutor_main_subjects (
  tutor_id uuid primary key references public.tutor_profiles (id) on delete cascade,
  master_id integer not null references public.taxonomy_master (id),
  source text not null check (source in ('experience', 'about', 'degree', 'most_taught', 'hand')),
  set_by_hand boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.tutor_main_subjects enable row level security;

drop policy if exists tutor_main_subjects_public_read on public.tutor_main_subjects;
create policy tutor_main_subjects_public_read on public.tutor_main_subjects
  for select to anon, authenticated using (true);

revoke insert, update, delete, truncate on public.tutor_main_subjects from anon, authenticated;
grant select on public.tutor_main_subjects to anon, authenticated;

-- 2 -----------------------------------------------------------------------------
create or replace function public.tutor_main_subject_label(p_tutor uuid)
returns text
language sql
stable security definer
set search_path to 'public'
as $function$
  with stored as (
    select coalesce(sub.name, lvl.name) as name
    from public.tutor_main_subjects ms
    join public.tutor_subjects ts on ts.tutor_id = ms.tutor_id and ts.master_id = ms.master_id
    join public.taxonomy_master tm on tm.id = ms.master_id
    left join public.taxonomy_subjects sub on sub.slug = tm.subject_slug
    left join public.taxonomy_levels lvl on lvl.slug = tm.level_slug
    where ms.tutor_id = p_tutor
  ),
  mine as (
    select ts.master_id from public.tutor_subjects ts where ts.tutor_id = p_tutor
  ),
  pool as (
    select ts.master_id, count(*)::int as n
    from public.tutor_subjects ts
    join public.tutor_directory td on td.id = ts.tutor_id
    where ts.master_id in (select master_id from mine)
    group by ts.master_id
  ),
  old_rule as (
    select coalesce(sub.name, lvl.name) as name
    from mine
    left join pool on pool.master_id = mine.master_id
    join public.taxonomy_master tm on tm.id = mine.master_id
    left join public.taxonomy_subjects sub on sub.slug = tm.subject_slug
    left join public.taxonomy_levels lvl on lvl.slug = tm.level_slug
    order by coalesce(pool.n, 0) desc, mine.master_id
    limit 1
  )
  select coalesce((select name from stored), (select name from old_rule))
$function$;
