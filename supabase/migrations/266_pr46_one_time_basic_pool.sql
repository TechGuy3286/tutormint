-- 266_pr46_one_time_basic_pool.sql (PR-46, Owner's rule)
--
-- The tutor allowance (the shared pool: applying + viewing a number, migration
-- 123) is no longer a calendar month:
--   * Basic    — ONE lifetime allowance, given once with the Verification Fee.
--                Counter key 'basic' (one row per tutor). Never resets.
--   * Premium / Featured — the allowance belongs to each PAID subscription
--                period. Counter key 'sub:<subscription id>'. A renewal (or
--                any new purchase / grant) is a new subscription row, so a
--                new key starting at 0 — nothing rolls over.
-- The YYYY-MM keys stay for parents (job posts) and the incoming-request
-- counter; tutors' old monthly rows are left exactly as they are.
--
-- NO STORED USAGE IS CHANGED. A new key's row does not exist yet; its starting
-- figure (the BASELINE) is worked out read-only from what was already used:
--   * 'basic'      — the sum of the tutor's old monthly jobs_applied rows up
--                    to the cutover month, leaving out months that overlap a
--                    paid Premium/Featured plan (that usage belonged to it).
--   * 'sub:<id>'   — the pool spends recorded inside that subscription's
--                    window before the cutover (tuition_access + parent
--                    contact_reveals). A subscription bought after the cutover
--                    starts at 0.
-- The row is created with that baseline only when the tutor next spends
-- (spend_* below); tutor_pool_used() reads it without writing.
--
-- Additive and idempotent: one new one-row table (the cutover moment, set once
-- on the first apply), three new functions, the two spend functions replaced
-- with the same signature. Service role only.

create table if not exists public.tutor_pool_cutover (
  id smallint primary key default 1 check (id = 1),
  at timestamptz not null default now()
);
alter table public.tutor_pool_cutover enable row level security;
revoke all on public.tutor_pool_cutover from anon, authenticated;
insert into public.tutor_pool_cutover (id) values (1) on conflict (id) do nothing;

-- The starting figure for a pool key that has no counter row yet. 0 for any
-- other key (a month, a key with a row already).
create or replace function public.tutor_pool_baseline(p_tutor uuid, p_period text)
returns int
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cut timestamptz;
  v_sub record;
  v_n int := 0;
begin
  select at into v_cut from tutor_pool_cutover where id = 1;
  if v_cut is null then return 0; end if;

  if p_period = 'basic' then
    select coalesce(sum(uc.jobs_applied), 0) into v_n
      from usage_counters uc
     where uc.user_id = p_tutor
       and uc.period ~ '^\d{4}-\d{2}$'
       and uc.period <= to_char(v_cut at time zone 'UTC', 'YYYY-MM')
       and not exists (
         select 1 from subscriptions s
          where s.user_id = p_tutor
            and s.plan_code in ('premium', 'featured')
            and s.expires_at is not null
            and s.starts_at < (to_date(uc.period || '-01', 'YYYY-MM-DD') + interval '1 month')
            and s.expires_at > to_date(uc.period || '-01', 'YYYY-MM-DD')
       );
    return v_n;
  end if;

  if p_period like 'sub:%' then
    if substr(p_period, 5) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      return 0;
    end if;
    select s.starts_at, s.expires_at, s.created_at into v_sub
      from subscriptions s
     where s.id = substr(p_period, 5)::uuid and s.user_id = p_tutor;
    if not found or v_sub.created_at >= v_cut then return 0; end if;
    select
      (select count(*) from tuition_access ta
        where ta.tutor_id = p_tutor and ta.created_at >= v_sub.starts_at
          and ta.created_at < least(coalesce(v_sub.expires_at, v_cut), v_cut))
      + (select count(*) from contact_reveals cr
        where cr.tutor_id = p_tutor and cr.parent_id is not null and cr.created_at >= v_sub.starts_at
          and cr.created_at < least(coalesce(v_sub.expires_at, v_cut), v_cut))
      into v_n;
    return coalesce(v_n, 0);
  end if;

  return 0;
end $$;

revoke all on function public.tutor_pool_baseline(uuid, text) from public, anon, authenticated;
grant execute on function public.tutor_pool_baseline(uuid, text) to service_role;

-- What the tutor has used on this key: the counter row, else the baseline.
-- Read-only (never creates the row).
create or replace function public.tutor_pool_used(p_tutor uuid, p_period text)
returns int
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_used int;
begin
  select uc.jobs_applied into v_used from usage_counters uc where uc.user_id = p_tutor and uc.period = p_period;
  if found then return coalesce(v_used, 0); end if;
  return tutor_pool_baseline(p_tutor, p_period);
end $$;

revoke all on function public.tutor_pool_used(uuid, text) from public, anon, authenticated;
grant execute on function public.tutor_pool_used(uuid, text) to service_role;

-- The spend functions (migration 123), unchanged except that a NEW key's row
-- starts at its baseline instead of 0.
create or replace function public.spend_tuition_pool(
  p_tutor uuid,
  p_job uuid,
  p_cap int,
  p_period text
)
returns table(allowed boolean, already boolean, used int)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_used int;
  v_ins int;
begin
  if exists (select 1 from tuition_access where tutor_id = p_tutor and job_id = p_job)
     or exists (select 1 from applications where tutor_id = p_tutor and job_id = p_job)
     or exists (select 1 from contact_reveals where tutor_id = p_tutor and job_contact_id = p_job)
  then
    v_used := tutor_pool_used(p_tutor, p_period);
    insert into tuition_access(tutor_id, job_id) values (p_tutor, p_job)
      on conflict do nothing;
    return query select true, true, coalesce(v_used, 0);
    return;
  end if;

  insert into usage_counters(user_id, period, jobs_applied)
    values (p_tutor, p_period, tutor_pool_baseline(p_tutor, p_period))
    on conflict (user_id, period) do nothing;
  select coalesce(uc.jobs_applied, 0) into v_used
    from usage_counters uc where uc.user_id = p_tutor and uc.period = p_period
    for update;

  if v_used >= p_cap then
    return query select false, false, v_used;
    return;
  end if;

  insert into tuition_access(tutor_id, job_id) values (p_tutor, p_job)
    on conflict do nothing;
  get diagnostics v_ins = row_count;
  if v_ins = 0 then
    return query select true, true, v_used;
    return;
  end if;

  update usage_counters set jobs_applied = jobs_applied + 1, updated_at = now()
    where user_id = p_tutor and period = p_period
    returning jobs_applied into v_used;
  return query select true, false, v_used;
end $$;

revoke all on function public.spend_tuition_pool(uuid, uuid, int, text) from public, anon, authenticated;
grant execute on function public.spend_tuition_pool(uuid, uuid, int, text) to service_role;

create or replace function public.spend_parent_pool(
  p_tutor uuid,
  p_parent uuid,
  p_cap int,
  p_period text
)
returns table(allowed boolean, already boolean, used int)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_used int;
  v_ins int;
begin
  if exists (select 1 from contact_reveals where tutor_id = p_tutor and parent_id = p_parent) then
    v_used := tutor_pool_used(p_tutor, p_period);
    return query select true, true, coalesce(v_used, 0);
    return;
  end if;

  insert into usage_counters(user_id, period, jobs_applied)
    values (p_tutor, p_period, tutor_pool_baseline(p_tutor, p_period))
    on conflict (user_id, period) do nothing;
  select coalesce(uc.jobs_applied, 0) into v_used
    from usage_counters uc where uc.user_id = p_tutor and uc.period = p_period
    for update;

  if v_used >= p_cap then
    return query select false, false, v_used;
    return;
  end if;

  insert into contact_reveals(tutor_id, parent_id) values (p_tutor, p_parent)
    on conflict do nothing;
  get diagnostics v_ins = row_count;
  if v_ins = 0 then
    return query select true, true, v_used;
    return;
  end if;

  update usage_counters set jobs_applied = jobs_applied + 1, updated_at = now()
    where user_id = p_tutor and period = p_period
    returning jobs_applied into v_used;
  return query select true, false, v_used;
end $$;

revoke all on function public.spend_parent_pool(uuid, uuid, int, text) from public, anon, authenticated;
grant execute on function public.spend_parent_pool(uuid, uuid, int, text) to service_role;
