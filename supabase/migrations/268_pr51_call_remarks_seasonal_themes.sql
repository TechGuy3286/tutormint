-- 268_pr51_call_remarks_seasonal_themes.sql (PR-51, owner 1 Jan 2027)
--
-- PART A — the Call pop-up for every member, with optional Remarks.
--   1. member_follow_ups.remarks: the staff member's optional words about a call
--      that reached the member ("Yes, talked"), at most 300 characters. The app
--      refuses phone numbers, CNIC numbers and emails in it
--      (lib/callRemarksCore); the words are never written to the audit log.
--      The timeline reads them from here (lib/memberTimeline).
--   2. parent_call_attempts: a call to a PARENT that did not reach them ("No
--      answer" / "Wrong number") — an attempt only, never a follow-up, like a
--      tutor's attempt in tutor_contact_logs (kept apart so a parent row can
--      never be counted as a tutor call). Remarks ≤ 300 characters. Admin read,
--      service-role writes. Nothing is deleted.
--   Tutors' attempts keep tutor_contact_logs (its `note` carries the remarks).
--
-- PART C — Seasonal themes (Owner only).
--   3. app_settings 'seasonal.themes' (JSON text): the Owner's per-theme On/Off,
--      dates, greeting strip and effect switches. NO ROW IS WRITTEN: no row =
--      the defaults in code (lib/seasonalThemesCore). Owner only in the
--      database: RESTRICTIVE policies on insert / update / delete, and on read
--      (a signed-in non-Owner never reads it; anon never does). The Winter
--      effects keep their PR-41 / PR-50 rows 'seasonal.snowfall' /
--      'seasonal.fireworks' (migrations 261 / 267).
--
-- Additive, idempotent, no begin/commit (the apply script wraps it).

-- 1 ---------------------------------------------------------------------------
alter table public.member_follow_ups add column if not exists remarks text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'member_follow_ups_remarks_len') then
    alter table public.member_follow_ups
      add constraint member_follow_ups_remarks_len check (remarks is null or char_length(remarks) <= 300);
  end if;
end $$;

-- 2 ---------------------------------------------------------------------------
create table if not exists public.parent_call_attempts (
  id          uuid primary key default gen_random_uuid(),
  member_id   uuid not null references public.profiles(id) on delete cascade,
  outcome     text not null check (outcome in ('no_answer', 'wrong_number')),
  remarks     text check (remarks is null or char_length(remarks) <= 300),
  staff_id    uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);

create index if not exists parent_call_attempts_member_idx
  on public.parent_call_attempts (member_id, created_at desc);

alter table public.parent_call_attempts enable row level security;

drop policy if exists parent_call_attempts_admin_read on public.parent_call_attempts;
create policy parent_call_attempts_admin_read on public.parent_call_attempts
  for select using (public.is_admin());

-- 3 ---------------------------------------------------------------------------
drop policy if exists app_settings_themes_owner_insert on public.app_settings;
create policy app_settings_themes_owner_insert on public.app_settings
  as restrictive for insert to authenticated, anon
  with check (key <> 'seasonal.themes' or public.is_admin_with(array['owner']));

drop policy if exists app_settings_themes_owner_update on public.app_settings;
create policy app_settings_themes_owner_update on public.app_settings
  as restrictive for update to authenticated, anon
  using (key <> 'seasonal.themes' or public.is_admin_with(array['owner']))
  with check (key <> 'seasonal.themes' or public.is_admin_with(array['owner']));

drop policy if exists app_settings_themes_owner_delete on public.app_settings;
create policy app_settings_themes_owner_delete on public.app_settings
  as restrictive for delete to authenticated, anon
  using (key <> 'seasonal.themes' or public.is_admin_with(array['owner']));

-- Reading: the Owner only. anon gets a plain key test (no function call, so a
-- public read of the other rows can never trip over is_admin_with's grant).
drop policy if exists app_settings_themes_owner_read on public.app_settings;
create policy app_settings_themes_owner_read on public.app_settings
  as restrictive for select to authenticated
  using (key <> 'seasonal.themes' or public.is_admin_with(array['owner']));

drop policy if exists app_settings_themes_anon_read on public.app_settings;
create policy app_settings_themes_anon_read on public.app_settings
  as restrictive for select to anon
  using (key <> 'seasonal.themes');
