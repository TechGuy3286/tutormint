-- 255_pr32_partners_ledger.sql (PR-32, owner 18 Dec 2026)
--
-- Admin → Marketplace → Finance → Partners' ledger. STRICTLY the single Owner.
--
-- 1. partner_ledger_categories — expense categories (the Owner adds more).
-- 2. partner_ledger_entries — one row per entry. Never deleted (trigger): a
--    wrong entry is VOIDED with a reason and leaves every total. Every entry
--    dated before 1 Jan 2027 is LOCKED: no insert, update or void (trigger) —
--    the 2026 history below is the only data in that range.
-- 3. partner_ledger_settings — the profit-split setting (one row; split OFF,
--    50 / 50, deduct-owed OFF).
-- 4. Owner only in the database: RLS on, one SELECT policy for the Owner
--    (is_admin_with('{owner}') — the Owner and nobody else), no write policy
--    (writes go through the Owner-only API with the service role), anon and
--    authenticated lose every write privilege.
-- 5. Audit rows of the ledger (action 'ledger.%') are readable by the Owner
--    alone: a RESTRICTIVE select policy on admin_audit_log.
-- 6. The private 'ledger-receipts' bucket (no storage policy: service role only,
--    served by the Owner-only route).
-- 7. The 2026 history, supplied by the Owner (real business data). The lock
--    trigger is dropped and re-created around the insert, inside the apply
--    script's one transaction, so a re-run is a no-op (seed_key is unique).
--
-- Additive, idempotent, no begin/commit (the apply script wraps it).

-- 1 ---------------------------------------------------------------------------
create table if not exists public.partner_ledger_categories (
  name text primary key check (char_length(btrim(name)) between 1 and 40),
  sort integer not null default 100,
  created_at timestamptz not null default now(),
  created_by uuid
);

insert into public.partner_ledger_categories (name, sort) values
  ('Claude', 10), ('Staff salaries', 20), ('Vercel', 30), ('Supabase', 40), ('Company setup', 50),
  ('Development', 60), ('SMS & phone', 70), ('Domain', 80), ('Equipment', 90), ('CapCut', 100),
  ('Email (Resend)', 110), ('Other', 999)
on conflict (name) do nothing;

-- 2 ---------------------------------------------------------------------------
create table if not exists public.partner_ledger_entries (
  id uuid primary key default gen_random_uuid(),
  entry_date date not null,
  month_only boolean not null default false,
  amount_pkr integer not null check (amount_pkr > 0),
  kind text not null check (kind in ('expense', 'contribution', 'contribution_returned', 'personal', 'repayment', 'transfer')),
  category text references public.partner_ledger_categories (name),
  paid_by text not null check (paid_by in ('alee', 'mohsin', 'company')),
  -- The partner the amount is for (contribution returned to / personal amount
  -- for / repaid to), or the receiving side of a transfer.
  for_party text check (for_party in ('alee', 'mohsin', 'company')),
  detail text not null check (char_length(btrim(detail)) between 1 and 200),
  note text check (note is null or char_length(note) <= 600),
  receipt_path text,
  receipt_type text,
  voided_at timestamptz,
  voided_by uuid,
  void_reason text,
  seed_key text unique,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint partner_ledger_kind_shape check (
    case kind
      when 'expense' then category is not null and for_party is null
      when 'contribution' then category is null and paid_by in ('alee', 'mohsin') and for_party is null
      when 'contribution_returned' then category is null and paid_by = 'company' and for_party in ('alee', 'mohsin')
      when 'personal' then category is null and paid_by in ('alee', 'mohsin') and for_party in ('alee', 'mohsin') and for_party <> paid_by
      when 'repayment' then category is null and paid_by in ('alee', 'mohsin') and for_party in ('alee', 'mohsin') and for_party <> paid_by
      when 'transfer' then category is null and for_party is not null and for_party <> paid_by and 'company' in (paid_by, for_party)
    end
  ),
  constraint partner_ledger_void_shape check (
    (voided_at is null and void_reason is null)
    or (voided_at is not null and char_length(btrim(coalesce(void_reason, ''))) between 3 and 600)
  )
);

create index if not exists partner_ledger_entries_date_idx on public.partner_ledger_entries (entry_date, created_at);

-- 3 ---------------------------------------------------------------------------
create table if not exists public.partner_ledger_settings (
  id boolean primary key default true check (id),
  split_on boolean not null default false,
  alee_pct integer not null default 50 check (alee_pct between 0 and 100),
  mohsin_pct integer not null default 50 check (mohsin_pct between 0 and 100),
  deduct_owed boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint partner_ledger_split_total check (alee_pct + mohsin_pct = 100)
);
insert into public.partner_ledger_settings (id) values (true) on conflict (id) do nothing;

-- 4 ---------------------------------------------------------------------------
alter table public.partner_ledger_categories enable row level security;
alter table public.partner_ledger_entries enable row level security;
alter table public.partner_ledger_settings enable row level security;

revoke insert, update, delete, truncate on public.partner_ledger_categories from anon, authenticated;
revoke insert, update, delete, truncate on public.partner_ledger_entries from anon, authenticated;
revoke insert, update, delete, truncate on public.partner_ledger_settings from anon, authenticated;
revoke select on public.partner_ledger_categories from anon;
revoke select on public.partner_ledger_entries from anon;
revoke select on public.partner_ledger_settings from anon;

drop policy if exists partner_ledger_categories_owner_read on public.partner_ledger_categories;
create policy partner_ledger_categories_owner_read on public.partner_ledger_categories
  for select to authenticated using (public.is_admin_with(array['owner']));
drop policy if exists partner_ledger_entries_owner_read on public.partner_ledger_entries;
create policy partner_ledger_entries_owner_read on public.partner_ledger_entries
  for select to authenticated using (public.is_admin_with(array['owner']));
drop policy if exists partner_ledger_settings_owner_read on public.partner_ledger_settings;
create policy partner_ledger_settings_owner_read on public.partner_ledger_settings
  for select to authenticated using (public.is_admin_with(array['owner']));

-- Nothing is ever deleted; the settings row and categories are never removed.
create or replace function public.guard_partner_ledger_no_delete()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'Partners'' ledger rows are never deleted. Void the entry with a reason instead.';
end $$;

drop trigger if exists partner_ledger_categories_no_delete on public.partner_ledger_categories;
create trigger partner_ledger_categories_no_delete before delete on public.partner_ledger_categories
  for each row execute function public.guard_partner_ledger_no_delete();
drop trigger if exists partner_ledger_settings_no_delete on public.partner_ledger_settings;
create trigger partner_ledger_settings_no_delete before delete on public.partner_ledger_settings
  for each row execute function public.guard_partner_ledger_no_delete();
drop trigger if exists partner_ledger_entries_no_delete on public.partner_ledger_entries;
create trigger partner_ledger_entries_no_delete before delete on public.partner_ledger_entries
  for each row execute function public.guard_partner_ledger_no_delete();

-- The 2026 lock (lib/ledgerCore LEDGER_OPEN_FROM = '2027-01-01'): no new entry
-- dated before it, no change or void to one dated before it, and no entry moved
-- into it. created_* and seed_key never change.
create or replace function public.guard_partner_ledger_lock()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.entry_date < date '2027-01-01' then
      raise exception 'Entries before 1 January 2027 are locked. New entries start on 1 January 2027.';
    end if;
    return new;
  end if;
  if old.entry_date < date '2027-01-01' or new.entry_date < date '2027-01-01' then
    raise exception 'Entries before 1 January 2027 are locked. They can be viewed and downloaded, never changed or voided.';
  end if;
  if old.voided_at is not null then
    raise exception 'A voided entry cannot be changed.';
  end if;
  new.created_at := old.created_at;
  new.created_by := old.created_by;
  new.seed_key := old.seed_key;
  new.updated_at := now();
  return new;
end $$;

-- 5 ---------------------------------------------------------------------------
drop policy if exists admin_audit_log_ledger_owner_only on public.admin_audit_log;
create policy admin_audit_log_ledger_owner_only on public.admin_audit_log
  as restrictive for select to authenticated, anon
  using (action not like 'ledger.%' or public.is_admin_with(array['owner']));

-- 6 ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ledger-receipts', 'ledger-receipts', false, 4194304, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

-- 7 ---------------------------------------------------------------------------
drop trigger if exists partner_ledger_entries_lock on public.partner_ledger_entries;

insert into public.partner_ledger_entries (seed_key, entry_date, month_only, kind, category, paid_by, for_party, amount_pkr, detail, note) values
  -- Business expenses
  ('2026-01', date '2026-08-01', true,  'expense', 'Domain',         'mohsin', null,  5000, 'Domain + hosting', null),
  ('2026-02', date '2026-08-01', true,  'expense', 'Company setup',  'mohsin', null, 13000, 'Company registration', null),
  ('2026-03', date '2026-08-01', true,  'expense', 'Development',    'mohsin', null, 20000, 'Development charges', null),
  ('2026-04', date '2026-08-01', true,  'expense', 'Company setup',  'mohsin', null,  7000, 'SIM', null),
  ('2026-05', date '2026-08-01', true,  'expense', 'Company setup',  'mohsin', null,  1500, 'Travel for SIM', null),
  ('2026-06', date '2026-08-01', true,  'expense', 'Claude',         'alee',   null, 70000, 'Claude subscription (Aug–Sep)', null),
  ('2026-07', date '2026-08-01', true,  'expense', 'Vercel',         'alee',   null,  6000, 'Vercel charges (Sep month)', null),
  ('2026-08', date '2026-08-01', true,  'expense', 'Equipment',      'mohsin', null,  2500, 'Keyboard', null),
  ('2026-09', date '2026-09-01', true,  'expense', 'Supabase',       'mohsin', null,  7000, 'Database hosting', null),
  ('2026-10', date '2026-09-08', false, 'expense', 'Vercel',         'mohsin', null,  5550, 'Vercel fee', null),
  ('2026-11', date '2026-09-08', false, 'expense', 'Company setup',  'mohsin', null,   700, 'Stamp and letterhead printing', null),
  ('2026-12', date '2026-09-11', false, 'expense', 'SMS & phone',    'mohsin', null, 10000, 'OTP SMS purchase (SendPK)', null),
  ('2026-13', date '2026-09-23', false, 'expense', 'Equipment',      'alee',   null,  2000, 'Laptop keyboard', null),
  ('2026-14', date '2026-10-22', false, 'expense', 'SMS & phone',    'mohsin', null,  1225, 'Business number (Mobilink) bill', null),
  ('2026-15', date '2026-11-02', false, 'expense', 'Staff salaries', 'mohsin', null, 25000, 'Khizra salary', null),
  ('2026-16', date '2026-11-13', false, 'expense', 'CapCut',         'alee',   null,  1000, 'CapCut subscription', null),
  ('2026-17', date '2026-11-17', false, 'expense', 'Claude',         'mohsin', null,  5610, 'Claude subscription', null),
  ('2026-18', date '2026-11-17', false, 'expense', 'Supabase',       'mohsin', null,  9800, 'Supabase bill', null),
  ('2026-19', date '2026-11-17', false, 'expense', 'Vercel',         'mohsin', null, 13087, 'Vercel', null),
  ('2026-20', date '2026-11-17', false, 'expense', 'Claude',         'mohsin', null,  2800, 'Claude API recharge', null),
  ('2026-21', date '2026-11-18', false, 'expense', 'Claude',         'mohsin', null,  2800, 'Claude top-up', null),
  ('2026-22', date '2026-11-29', false, 'expense', 'Claude',         'mohsin', null,  2800, 'Claude top-up', null),
  ('2026-23', date '2026-12-02', false, 'expense', 'Claude',         'mohsin', null,  5590, 'Claude subscription', null),
  ('2026-24', date '2026-12-06', false, 'expense', 'Supabase',       'mohsin', null,  9597, 'Supabase bill', null),
  ('2026-25', date '2026-12-08', false, 'expense', 'Staff salaries', 'mohsin', null, 20000, 'Zubia salary', null),
  ('2026-26', date '2026-12-10', false, 'expense', 'Vercel',         'mohsin', null,  8700, 'Vercel Pro plan + usage ($29.71)', null),
  ('2026-27', date '2026-12-01', true,  'expense', 'Equipment',      'mohsin', null, 22000, 'New mobile phone', null),
  -- Contribution returned (7 Oct): Mohsin paid Alee back from his own pocket via the company account.
  ('2026-28', date '2026-10-07', false, 'contribution_returned', null, 'company', 'alee', 50000, 'Contribution returned to Alee', 'Paid by Mohsin from his own pocket via the company account.'),
  ('2026-29', date '2026-10-07', false, 'contribution',          null, 'mohsin',  null,  50000, 'Contribution by Mohsin', 'Mohsin''s own money, used to return Alee''s contribution via the company account.'),
  -- Personal amounts (Alee paid for Mohsin)
  ('2026-30', date '2026-10-26', false, 'personal', null, 'alee', 'mohsin',  7000, 'Cash for electricity bill', null),
  ('2026-31', date '2026-10-31', false, 'personal', null, 'alee', 'mohsin', 25000, 'Easypaisa loan taken on Mohsin''s request', null),
  -- Transfers (net zero)
  ('2026-32', date '2026-09-17', false, 'transfer', null, 'alee',    'company', 15000, 'Faysal Bank initial deposit', null),
  ('2026-33', date '2026-10-22', false, 'transfer', null, 'company', 'alee',    15000, 'Cash withdrawal', null)
on conflict (seed_key) do nothing;

create trigger partner_ledger_entries_lock before insert or update on public.partner_ledger_entries
  for each row execute function public.guard_partner_ledger_lock();
