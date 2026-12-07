-- 250_pr28_staff_credit_number_removal.sql  (owner, 7 Dec 2026 — PR-28)
--
-- Additive and idempotent; nothing is deleted. No begin/commit (the apply
-- script wraps it in one transaction).
--
-- 1. payment_credits — the conversion credit for each paid tutor (Part C): one
--    row per Verification Fee payment, naming the staff member credited (or
--    none = "Organic") and the rule used: 'referral' (the tutor signed up
--    through the staff member's link), 'last_follow_up' (the staff member whose
--    last real follow-up — a WhatsApp message, voice note or a call that reached
--    them — was within 14 days before the payment), 'organic', or 'owner' (the
--    Owner reassigned it, with a reason; the automatic answer is kept in
--    auto_staff_id / auto_rule). Service role only (RLS on, no policies): ids,
--    times and the rule — no phone, email or rupees.
-- 2. staff_realistic_targets — the Owner's private "realistic" monthly target
--    per staff member (Part C.3). Service role only, so staff never read it
--    (staff_monthly_targets keeps its staff-read policy for the official one).
-- 3. Salman Haider (Backend Support) is added to the two per-account grants
--    Mohsin has (Part B): 'staff.all_rows' and 'staff.insights' (JSON arrays of
--    profile ids, lib/staffAllRowsCore). He is put on the target list with an
--    official target of 1,000 paid tutors for December 2026 and January 2027.
--    The OTP-alert recipients list is NOT changed (the Owner ticks it).
-- 4. Self-service "This is my number — please remove it" (Part E): phone_otps
--    and sms_sends accept the purpose 'number_removal'; do_not_use_numbers
--    accepts the source 'self_removed'.

-- 1 ---------------------------------------------------------------------------
create table if not exists public.payment_credits (
  payment_id       uuid primary key references public.payments(id),
  tutor_id         uuid not null,
  staff_id         uuid,
  rule             text not null check (rule in ('referral', 'last_follow_up', 'organic', 'owner')),
  auto_staff_id    uuid,
  auto_rule        text not null check (auto_rule in ('referral', 'last_follow_up', 'organic')),
  follow_up_at     timestamptz,
  paid_at          timestamptz not null,
  credited_at      timestamptz not null default now(),
  reassigned_by    uuid,
  reassigned_at    timestamptz,
  reassign_reason  text check (reassign_reason is null or char_length(reassign_reason) between 3 and 600),
  check ((rule = 'organic') = (staff_id is null) or rule = 'owner')
);
create index if not exists payment_credits_staff_idx on public.payment_credits (staff_id, paid_at);
create index if not exists payment_credits_tutor_idx on public.payment_credits (tutor_id);
alter table public.payment_credits enable row level security;
revoke all on public.payment_credits from anon, authenticated;

-- 2 ---------------------------------------------------------------------------
create table if not exists public.staff_realistic_targets (
  staff_id    uuid not null,
  month       text not null check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  target      integer not null check (target between 0 and 10000),
  set_by      uuid,
  updated_at  timestamptz not null default now(),
  primary key (staff_id, month)
);
alter table public.staff_realistic_targets enable row level security;
revoke all on public.staff_realistic_targets from anon, authenticated;

-- 3 ---------------------------------------------------------------------------
-- Append Salman's profile id to each grant list once (only while the account
-- is a staff account).
do $$
declare
  sid constant text := 'ec276792-7479-4fa3-94b7-a2087ee5e1ba';
  k text;
begin
  if exists (select 1 from public.profiles where id = sid::uuid and role = 'admin' and admin_role is not null) then
    foreach k in array array['staff.all_rows', 'staff.insights'] loop
      insert into public.app_settings (key, value) values (k, '[]') on conflict (key) do nothing;
      update public.app_settings
         set value = (
           select coalesce(jsonb_agg(distinct x), '[]'::jsonb)::text
             from (select jsonb_array_elements_text(coalesce(nullif(value, ''), '[]')::jsonb) x union select sid) s
         )
       where key = k
         and not (coalesce(nullif(value, ''), '[]')::jsonb ? sid);
    end loop;
    insert into public.staff_target_list (staff_id, on_list, updated_at) values (sid::uuid, true, now())
    on conflict (staff_id) do nothing;
    insert into public.staff_monthly_targets (staff_id, month, target, updated_at)
    values (sid::uuid, '2026-12', 1000, now()), (sid::uuid, '2027-01', 1000, now())
    on conflict (staff_id, month) do nothing;
  end if;
end $$;

-- 4 ---------------------------------------------------------------------------
alter table public.phone_otps drop constraint if exists phone_otps_purpose_check;
alter table public.phone_otps add constraint phone_otps_purpose_check
  check (purpose = any (array['verify'::text, 'reset'::text, 'erase'::text, 'number_removal'::text]));

do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'public.sms_sends'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%purpose%'
  loop
    execute format('alter table public.sms_sends drop constraint %I', c);
  end loop;
end $$;
alter table public.sms_sends add constraint sms_sends_purpose_check
  check (purpose in ('signup', 'verify', 'reset', 'test', 'alert', 'number_removal'));

do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'public.do_not_use_numbers'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%source%'
  loop
    execute format('alter table public.do_not_use_numbers drop constraint %I', c);
  end loop;
end $$;
alter table public.do_not_use_numbers add constraint do_not_use_numbers_source_check
  check (source in ('withdraw', 'manual', 'self_removed'));
