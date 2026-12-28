-- 261_pr41_holiday_snowfall.sql (PR-41 Part A, owner 28 Dec 2026)
--
-- app_settings 'seasonal.snowfall' ('on' | 'off') — the Owner's "Holiday
-- snowfall" switch. NO ROW IS WRITTEN: no row means On (the default lives in
-- code, lib/holidaySnowCore parseSnowfall); a row appears only when the Owner
-- changes the switch on Settings → Tuition postings → Seasonal.
--
-- Owner only, in the database too: RESTRICTIVE policies let an authenticated
-- caller insert/update/delete that key only when they are the Owner
-- (is_admin_with('{owner}')), as migration 254 does for the pause setting.
-- Reading stays public like every other app_settings row (not a secret).
-- Additive, idempotent, no begin/commit (the apply script wraps it).

drop policy if exists app_settings_snowfall_owner_insert on public.app_settings;
create policy app_settings_snowfall_owner_insert on public.app_settings
  as restrictive for insert to authenticated, anon
  with check (key <> 'seasonal.snowfall' or public.is_admin_with(array['owner']));

drop policy if exists app_settings_snowfall_owner_update on public.app_settings;
create policy app_settings_snowfall_owner_update on public.app_settings
  as restrictive for update to authenticated, anon
  using (key <> 'seasonal.snowfall' or public.is_admin_with(array['owner']))
  with check (key <> 'seasonal.snowfall' or public.is_admin_with(array['owner']));

drop policy if exists app_settings_snowfall_owner_delete on public.app_settings;
create policy app_settings_snowfall_owner_delete on public.app_settings
  as restrictive for delete to authenticated, anon
  using (key <> 'seasonal.snowfall' or public.is_admin_with(array['owner']));
