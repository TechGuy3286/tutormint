-- 262_pr42_document_period.sql (PR-42, owner 29 Dec 2026)
--
-- "Pay first, CNIC within the document period" — only tutors who sign up on
-- or after 1 January 2027 00:00 Pakistan time (lib/docPeriodCore). Nobody has
-- signed up then yet, so this migration changes no member row and no setting.
--
-- 1. tutor_document_periods — one row per new-group tutor, written when the
--    Verification Fee is paid: the paid time, the STORED due date (paid time +
--    the Owner's "Documents due within N days", default 15), when all three
--    (CNIC number + front + back) were on file, the lock and unlock stamps and
--    the reminders already sent. Service role only (RLS on, no policy). Ids,
--    times and day numbers only — nothing personal.
--    NO EXTENSION, EVER: a trigger refuses any change to paid_at / due_at /
--    days and refuses a delete, for every caller including the service role,
--    so no staff role, route or script can extend or reset a deadline.
-- 2. app_settings 'onboarding.docs_due_days' — Owner only in the database too
--    (restrictive policies, as migration 258 did for 'onboarding.tutor_steps').
--    No row is written: no row = 15 days (the default lives in code).
-- 3. A locked account (locked_at set) is out of Browse, search, the landing
--    pages and the public profile RPC: tutor_directory and
--    tutor_visible_profiles gain one condition (patched in place from their
--    live definitions; only the WHERE grows).
-- 4. Google: listed_tutor_slugs() leaves out a tutor whose period has no
--    upload yet (and so every locked one) — the profile's robots tag reads the
--    same rule (lib/seo/indexable + lib/docPeriodCore periodBlocksIndex).
-- 5. The staff WhatsApp template fu_cnic_due (Team inbox → Templates →
--    Follow-ups) — exactly lib/docPeriodCore FU_CNIC_DUE_DEFAULT. A row that
--    already exists is left as it is.
-- Additive, idempotent, no begin/commit (the apply script wraps it).

-- 1 ---------------------------------------------------------------------------
create table if not exists public.tutor_document_periods (
  tutor_id        uuid primary key references public.profiles (id),
  paid_at         timestamptz not null,
  due_at          timestamptz not null,
  days            integer not null check (days between 1 and 365),
  uploaded_at     timestamptz,
  locked_at       timestamptz,
  unlocked_at     timestamptz,
  reminders_sent  integer[] not null default '{}',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists tutor_document_periods_locked_idx on public.tutor_document_periods (tutor_id) where locked_at is not null;
create index if not exists tutor_document_periods_open_idx on public.tutor_document_periods (due_at) where uploaded_at is null;
alter table public.tutor_document_periods enable row level security;
revoke all on public.tutor_document_periods from anon, authenticated;

create or replace function public.guard_tutor_document_period()
returns trigger
language plpgsql
as $fn$
begin
  if tg_op = 'DELETE' then
    raise exception 'A document period is never deleted (PR-42).';
  end if;
  if new.paid_at is distinct from old.paid_at
     or new.due_at is distinct from old.due_at
     or new.days is distinct from old.days
     or new.tutor_id is distinct from old.tutor_id then
    raise exception 'A document due date can never be changed, extended or reset (PR-42).';
  end if;
  new.updated_at := now();
  return new;
end
$fn$;

drop trigger if exists tutor_document_periods_guard on public.tutor_document_periods;
create trigger tutor_document_periods_guard
  before update or delete on public.tutor_document_periods
  for each row execute function public.guard_tutor_document_period();

-- 2 ---------------------------------------------------------------------------
drop policy if exists app_settings_docs_due_owner_insert on public.app_settings;
create policy app_settings_docs_due_owner_insert on public.app_settings
  as restrictive for insert to authenticated, anon
  with check (key <> 'onboarding.docs_due_days' or public.is_admin_with(array['owner']));

drop policy if exists app_settings_docs_due_owner_update on public.app_settings;
create policy app_settings_docs_due_owner_update on public.app_settings
  as restrictive for update to authenticated, anon
  using (key <> 'onboarding.docs_due_days' or public.is_admin_with(array['owner']))
  with check (key <> 'onboarding.docs_due_days' or public.is_admin_with(array['owner']));

drop policy if exists app_settings_docs_due_owner_delete on public.app_settings;
create policy app_settings_docs_due_owner_delete on public.app_settings
  as restrictive for delete to authenticated, anon
  using (key <> 'onboarding.docs_due_days' or public.is_admin_with(array['owner']));

-- 3 ---------------------------------------------------------------------------
do $do$
declare
  v text;
  def text;
begin
  foreach v in array array['public.tutor_directory', 'public.tutor_visible_profiles'] loop
    def := pg_get_viewdef(v::regclass, true);
    if position('tutor_document_periods' in def) > 0 then
      continue; -- already patched
    end if;
    def := rtrim(btrim(def), ';');
    if position('WHERE' in upper(def)) = 0 or position(' tp' in def) = 0 then
      raise exception 'PR-42: % — unexpected definition; nothing changed', v;
    end if;
    -- PR-42: a tutor locked for missing documents is not listed (the WHERE is
    -- the view's last clause, so one more AND is the only change).
    execute format(
      'create or replace view %s as %s AND NOT (EXISTS (SELECT 1 FROM tutor_document_periods dp WHERE dp.tutor_id = tp.id AND dp.locked_at IS NOT NULL))',
      v, def);
  end loop;
end
$do$;

-- 4 ---------------------------------------------------------------------------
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
    )
    -- PR-42: a tutor with a document period is indexed only once the CNIC
    -- number + front + back are uploaded, and never while locked
    -- (lib/docPeriodCore periodBlocksIndex).
    and not exists (
      select 1 from tutor_document_periods dp
      where dp.tutor_id = p.id and (dp.uploaded_at is null or dp.locked_at is not null)
    );
$function$;

-- 5 ---------------------------------------------------------------------------
insert into public.admin_message_templates (key, title, subject, body)
values
  ('fu_cnic_due', 'Follow-ups — CNIC due', 'Upload your CNIC',
   E'Assalam o Alaikum {first_name}, please upload your CNIC on TutorMint to keep your account active:\n{continue_link}\n\nNeed help? WhatsApp us on {support_whatsapp}.')
on conflict (key) do nothing;
