-- 265_pr45_deck_visits.sql — PR-45 Part B (owner, 30 Dec 2026).
--
-- The tutor dashboard's tuition swipe deck now opens on every NEW VISIT (right
-- after signing in, or after 30 minutes or more without any activity on
-- TutorMint), once per visit — no longer once a Pakistan day.
--
-- 1. member_visits: one row per member — when their current visit began and the
--    last time a visit was noted. Written only when a new visit begins (no
--    write per page or heartbeat). Service role only (RLS on, no policy).
-- 2. note_member_visit(user): "has a new visit begun?" — the member's last
--    activity is the newest of member_visits.last_active_at and their activity
--    sessions' last_seen_at (the signed-in tracker, every page, every tab and
--    device). Nothing in the last 30 minutes (or never) → a new visit starts
--    now. Returns the current visit's start. Service role only.
-- 3. bump_activity_session (the tracker's heartbeat, migration 128) notes the
--    visit BEFORE it moves last_seen_at — only when this session has been quiet
--    for 30 minutes (a returning hidden tab), so a normal beat adds no work.
--    The update itself is unchanged.
-- 4. tuition_deck_visits: the deck's one showing per tutor per visit (shown /
--    closed times, cards and matches). Service role only.
-- tuition_deck_days (migration 264) is kept as it is (nothing deleted); it is
-- no longer written.
-- No member row and no setting is written. Additive, idempotent, no
-- begin/commit (the apply script wraps it).

-- 1 ---------------------------------------------------------------------------
create table if not exists public.member_visits (
  user_id           uuid primary key references public.profiles (id),
  visit_started_at  timestamptz not null default now(),
  last_active_at    timestamptz not null default now()
);
alter table public.member_visits enable row level security;
revoke all on public.member_visits from anon, authenticated;

-- 2 ---------------------------------------------------------------------------
create or replace function public.note_member_visit(p_user uuid, p_gap_minutes int default 30)
returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  v_gap interval := make_interval(mins => greatest(coalesce(p_gap_minutes, 30), 1));
  v_row public.member_visits%rowtype;
  v_recent boolean;
begin
  if p_user is null then return null; end if;
  select * into v_row from public.member_visits where user_id = p_user;
  v_recent := (v_row.user_id is not null and v_row.last_active_at > now() - v_gap)
    or exists (
      select 1 from public.activity_sessions s
       where s.user_id = p_user and s.last_seen_at > now() - v_gap
    );
  if v_row.user_id is not null and v_recent then
    return v_row.visit_started_at;
  end if;
  insert into public.member_visits as mv (user_id, visit_started_at, last_active_at)
  values (p_user, now(), now())
  on conflict (user_id) do update
     -- Reached only with no recent activity; a row that is fresh here was just
     -- started by a concurrent call (another tab), whose start is kept.
     set visit_started_at = case when mv.last_active_at > now() - v_gap then mv.visit_started_at else now() end,
         last_active_at = now()
  returning visit_started_at into v_row.visit_started_at;
  return v_row.visit_started_at;
end;
$$;
revoke all on function public.note_member_visit(uuid, int) from public, anon, authenticated;
grant execute on function public.note_member_visit(uuid, int) to service_role;

-- 3 ---------------------------------------------------------------------------
create or replace function public.bump_activity_session(
  p_session uuid, p_active_ms bigint, p_pages int
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid;
  v_seen timestamptz;
begin
  select user_id, last_seen_at into v_user, v_seen from public.activity_sessions where id = p_session;
  -- A session quiet for 30 minutes coming back may be a new visit (PR-45).
  if v_user is not null and v_seen <= now() - interval '30 minutes' then
    perform public.note_member_visit(v_user, 30);
  end if;
  update public.activity_sessions
     set active_ms = active_ms + greatest(coalesce(p_active_ms, 0), 0),
         page_count = page_count + greatest(coalesce(p_pages, 0), 0),
         last_seen_at = now()
   where id = p_session;
end;
$$;
revoke all on function public.bump_activity_session(uuid, bigint, int) from public, anon, authenticated;
grant execute on function public.bump_activity_session(uuid, bigint, int) to service_role;

-- 4 ---------------------------------------------------------------------------
create table if not exists public.tuition_deck_visits (
  tutor_id          uuid not null references public.profiles (id),
  visit_started_at  timestamptz not null,
  shown_at          timestamptz not null default now(),
  closed_at         timestamptz,
  cards             integer not null default 0 check (cards >= 0),
  matching          integer not null default 0 check (matching >= 0),
  primary key (tutor_id, visit_started_at)
);
create index if not exists tuition_deck_visits_shown_idx on public.tuition_deck_visits (shown_at);
alter table public.tuition_deck_visits enable row level security;
revoke all on public.tuition_deck_visits from anon, authenticated;
