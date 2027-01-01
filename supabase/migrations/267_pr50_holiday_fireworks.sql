-- 267_pr50_holiday_fireworks.sql (PR-50, owner 1 Jan 2027)
--
-- app_settings 'seasonal.fireworks' ('on' | 'off') — the Owner's "Holiday
-- fireworks" switch, beside "Holiday snowfall". NO ROW IS WRITTEN: no row
-- means On (the default lives in code, lib/holidayFireworksCore
-- parseFireworks); a row appears only when the Owner changes the switch on
-- Settings → Tuition postings → Seasonal. The fireworks end by themselves at
-- 2 Jan 2027 23:59 Pakistan time (code-level end date).
--
-- Owner only, in the database too: RESTRICTIVE policies, as migration 261 does
-- for 'seasonal.snowfall'. Reading stays public like every other app_settings
-- row. Additive, idempotent, no begin/commit (the apply script wraps it).

drop policy if exists app_settings_fireworks_owner_insert on public.app_settings;
create policy app_settings_fireworks_owner_insert on public.app_settings
  as restrictive for insert to authenticated, anon
  with check (key <> 'seasonal.fireworks' or public.is_admin_with(array['owner']));

drop policy if exists app_settings_fireworks_owner_update on public.app_settings;
create policy app_settings_fireworks_owner_update on public.app_settings
  as restrictive for update to authenticated, anon
  using (key <> 'seasonal.fireworks' or public.is_admin_with(array['owner']))
  with check (key <> 'seasonal.fireworks' or public.is_admin_with(array['owner']));

drop policy if exists app_settings_fireworks_owner_delete on public.app_settings;
create policy app_settings_fireworks_owner_delete on public.app_settings
  as restrictive for delete to authenticated, anon
  using (key <> 'seasonal.fireworks' or public.is_admin_with(array['owner']));
