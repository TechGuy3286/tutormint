-- 258_pr35_tutor_onboarding_settings.sql (PR-35, owner 20 Dec 2026)
--
-- 1. tutor_onboarding_state — per tutor, "every step set to Before fee is
--    completed" (the Owner's Tutor onboarding settings, worked out in
--    TypeScript by lib/onboardingState from the same step tests as onboarding;
--    a Before-fee document counts once APPROVED; a rejected CNIC or photo
--    makes it false), the Before-fee steps still missing, and the profile items
--    still to do (People's nudges for paid tutors, "No photo"). Service role
--    only (RLS on, no policy). Ids, booleans and step keys only — nothing
--    personal.
-- 2. app_settings 'onboarding.tutor_steps' — Owner only in the database too:
--    RESTRICTIVE policies let an authenticated caller write that key only when
--    they are the Owner (as migration 254 did for the tuition pause setting).
--    No row is written: no row = the defaults (lib/onboardingSettingsCore);
--    the Owner decides.
-- 3. The Verified rule (PR-35): fee paid AND (CNIC approved — today's rule,
--    so no paid tutor loses the badge — OR every Before-fee step completed,
--    the stored flag). Patched in:
--      listed_tutor_slugs()         — Google indexing / sitemap
--      refresh_tutor_rank_cache()   — the cached verified_ok ("Verified first")
--      rank_tutors_live()           — the same expression in the fallback
--    Only the badge lines change (plpgsql + force_custom_plan kept).
--    Re-runnable: a second run finds the PR-35 marker and changes nothing.
-- No member row is changed by this migration. Additive, idempotent, no
-- begin/commit (the apply script wraps it).

-- 1 ---------------------------------------------------------------------------
create table if not exists public.tutor_onboarding_state (
  tutor_id         uuid primary key references public.profiles (id),
  before_fee_done  boolean not null default false,
  missing          text[] not null default '{}',
  incomplete       text[] not null default '{}',
  digest           text,
  checked_at       timestamptz not null default now()
);
alter table public.tutor_onboarding_state add column if not exists incomplete text[] not null default '{}';
create index if not exists tutor_onboarding_state_done_idx on public.tutor_onboarding_state (tutor_id) where before_fee_done;
alter table public.tutor_onboarding_state enable row level security;
revoke all on public.tutor_onboarding_state from anon, authenticated;

-- 2 ---------------------------------------------------------------------------
drop policy if exists app_settings_onboarding_owner_insert on public.app_settings;
create policy app_settings_onboarding_owner_insert on public.app_settings
  as restrictive for insert to authenticated, anon
  with check (key <> 'onboarding.tutor_steps' or public.is_admin_with(array['owner']));

drop policy if exists app_settings_onboarding_owner_update on public.app_settings;
create policy app_settings_onboarding_owner_update on public.app_settings
  as restrictive for update to authenticated, anon
  using (key <> 'onboarding.tutor_steps' or public.is_admin_with(array['owner']))
  with check (key <> 'onboarding.tutor_steps' or public.is_admin_with(array['owner']));

drop policy if exists app_settings_onboarding_owner_delete on public.app_settings;
create policy app_settings_onboarding_owner_delete on public.app_settings
  as restrictive for delete to authenticated, anon
  using (key <> 'onboarding.tutor_steps' or public.is_admin_with(array['owner']));

-- 3 ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.listed_tutor_slugs()
 RETURNS TABLE(slug text, updated_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- lastmod = the profile's last REAL change (PR-11, migration 239), never before it was created.
  select d.slug, greatest(d.created_at, coalesce(tp.content_updated_at, tp.updated_at, d.created_at))
  from tutor_directory d
  join tutor_profiles tp on tp.id = d.id
  join profiles p on p.id = d.id
  where d.slug is not null
    and coalesce(p.is_seed, false) = false
    -- The Verified rule (PR-35): fee paid + (CNIC approved, or every
    -- Before-fee step completed — tutor_onboarding_state, lib/onboardingState).
    and tp.verified_fee_paid_at is not null
    and (
      (
        -- CNIC approved = deriveCnicStatus(...) === 'approved' (marker + number + image)
        (p.cnic_verified_at is not null or lower(coalesce(p.verification_state, '')) = 'approved')
        and coalesce(btrim(p.cnic_number), '') <> ''
        and coalesce(btrim(p.cnic_image_path), '') <> ''
      )
      or exists (select 1 from tutor_onboarding_state os where os.tutor_id = p.id and os.before_fee_done)
    );
$function$;

do $do$
declare
  fn text;
  def text;
  patched text;
begin
  foreach fn in array array['public.refresh_tutor_rank_cache(uuid[])', 'public.rank_tutors_live(integer,text,text,text,text,integer,integer,text,integer,integer,date,integer,integer,numeric,text,integer,integer[])'] loop
    def := pg_get_functiondef(fn::regprocedure);
    if position('PR-35 Verified rule' in def) > 0 then
      continue; -- already patched
    end if;
    patched := def;
    -- The stored flag, beside the document facts.
    patched := replace(patched,
      $a$(coalesce(btrim(p.profile_pic_reason), '') <> '') as photo_reason$a$,
      $b$(coalesce(btrim(p.profile_pic_reason), '') <> '') as photo_reason,
      exists (select 1 from tutor_onboarding_state os where os.tutor_id = p.id and os.before_fee_done) as before_fee_done$b$);
    -- Fee paid + (CNIC approved, or every Before-fee step completed).
    patched := replace(patched,
      $a$and (x.cnic_docs and x.cnic_marker) -- PR-23 Verified rule: fee paid + CNIC approved$a$,
      $b$and ((x.cnic_docs and x.cnic_marker) or x.before_fee_done) -- PR-35 Verified rule: fee paid + (CNIC approved, or every Before-fee step completed)$b$);
    -- The existing line "not ((CNIC not approved) and (CNIC rejected or a
    -- rejection reason))" is kept as it is: a rejected CNIC still pauses the
    -- badge on either path ("as today"), even before the stored flag is redone.
    if position('PR-35 Verified rule' in patched) = 0
       or position('as before_fee_done' in patched) = 0 then
      raise exception 'PR-35: % — the badge lines were not found; nothing changed', fn;
    end if;
    execute patched;
  end loop;
end
$do$;
