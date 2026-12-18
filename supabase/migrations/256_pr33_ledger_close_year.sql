-- 256_pr33_ledger_close_year.sql (PR-33, owner 18 Dec 2026)
--
-- Partners' ledger: closed years instead of the fixed 1 January 2027 lock.
--
-- 1. partner_ledger_closed_years — one row per year the Owner has closed
--    ("Close 2026", Owner-only route, audited ledger.close_year). A year is
--    open until the Owner closes it; every year before 2026 is closed by rule
--    (lib/ledgerCore LEDGER_FIRST_OPEN_YEAR). Years close in order (the next
--    one after the last closed), a closed year never reopens: no update, no
--    delete (trigger). Owner-only read, service-role writes — like the other
--    ledger tables (migration 255).
-- 2. partner_ledger_year_closed(y) — the rule in one place for the trigger.
-- 3. guard_partner_ledger_lock() is replaced: an entry dated in a closed year
--    cannot be added, changed, voided or moved there; an IMPORTED entry
--    (seed_key set — the 33 of PR-32 and the 4 below) can never be changed or
--    voided, whatever its year. A voided entry never changes.
-- 4. The December 2026 entries supplied by the Owner (4 rows, seed keys
--    2026-34 … 2026-37). Inserted only when missing, so a re-run is a no-op
--    even after 2026 is closed (the trigger is never reached).
-- 5. The profit-split setting's "deduct" switch gets the PR-33 wording as its
--    column: deduct_due (copied once from the PR-32 column, which stays and is
--    no longer read).
--
-- Additive, idempotent, no begin/commit (the apply script wraps it).

-- 1 ---------------------------------------------------------------------------
create table if not exists public.partner_ledger_closed_years (
  year integer primary key check (year between 2026 and 2999),
  closed_at timestamptz not null default now(),
  closed_by uuid
);

alter table public.partner_ledger_closed_years enable row level security;
revoke insert, update, delete, truncate on public.partner_ledger_closed_years from anon, authenticated;
revoke select on public.partner_ledger_closed_years from anon;

drop policy if exists partner_ledger_closed_years_owner_read on public.partner_ledger_closed_years;
create policy partner_ledger_closed_years_owner_read on public.partner_ledger_closed_years
  for select to authenticated using (public.is_admin_with(array['owner']));

drop trigger if exists partner_ledger_closed_years_no_delete on public.partner_ledger_closed_years;
create trigger partner_ledger_closed_years_no_delete before delete on public.partner_ledger_closed_years
  for each row execute function public.guard_partner_ledger_no_delete();

create or replace function public.guard_partner_ledger_close_year()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  next_year integer;
begin
  if tg_op = 'UPDATE' then
    raise exception 'A closed year cannot be reopened or changed.';
  end if;
  select coalesce(max(year), 2025) + 1 into next_year from public.partner_ledger_closed_years;
  if new.year <> next_year then
    raise exception 'Years close in order: the next year to close is %.', next_year;
  end if;
  new.closed_at := now();
  return new;
end $$;

drop trigger if exists partner_ledger_closed_years_guard on public.partner_ledger_closed_years;
create trigger partner_ledger_closed_years_guard before insert or update on public.partner_ledger_closed_years
  for each row execute function public.guard_partner_ledger_close_year();

-- 2 ---------------------------------------------------------------------------
create or replace function public.partner_ledger_year_closed(y integer)
returns boolean
language sql
stable
set search_path = public
as $$
  select y < 2026 or exists (select 1 from public.partner_ledger_closed_years c where c.year = y)
$$;

revoke execute on function public.partner_ledger_year_closed(integer) from anon, authenticated, public;

-- 3 ---------------------------------------------------------------------------
create or replace function public.guard_partner_ledger_lock()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if public.partner_ledger_year_closed(extract(year from new.entry_date)::integer) then
      raise exception 'Entries dated in a closed year are locked. % is closed.', extract(year from new.entry_date)::integer;
    end if;
    return new;
  end if;
  if old.seed_key is not null then
    raise exception 'Imported entries are locked. They can be viewed and downloaded, never changed or voided.';
  end if;
  if public.partner_ledger_year_closed(extract(year from old.entry_date)::integer)
     or public.partner_ledger_year_closed(extract(year from new.entry_date)::integer) then
    raise exception 'Entries dated in a closed year are locked. They can be viewed and downloaded, never changed or voided.';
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

drop trigger if exists partner_ledger_entries_lock on public.partner_ledger_entries;
create trigger partner_ledger_entries_lock before insert or update on public.partner_ledger_entries
  for each row execute function public.guard_partner_ledger_lock();

-- 4 ---------------------------------------------------------------------------
insert into public.partner_ledger_entries (seed_key, entry_date, month_only, kind, category, paid_by, for_party, amount_pkr, detail, note)
select v.seed_key, v.entry_date, v.month_only, v.kind, v.category, v.paid_by, v.for_party, v.amount_pkr, v.detail, v.note
from (values
  ('2026-34', date '2026-12-01', true,  'expense',               'Claude', 'mohsin',  null,       2800,  'Claude API payment', null),
  -- 14 Dec: part of Alee's investment returned by Mohsin from his own pocket (two rows, as on 7 Oct).
  ('2026-35', date '2026-12-14', false, 'contribution_returned', null,     'company', 'alee',     20000, 'Contribution returned to Alee', 'Part of Alee''s investment, paid by Mohsin from his own pocket.'),
  ('2026-36', date '2026-12-14', false, 'contribution',          null,     'mohsin',  null,       20000, 'Contribution by Mohsin', 'Mohsin''s own money, used to return part of Alee''s investment.'),
  -- 16 Dec: the Easypaisa loan charges (the Rs 25,000 itself is the 31 Oct personal amount).
  ('2026-37', date '2026-12-16', false, 'personal',              null,     'alee',    'mohsin',   8750,  'Easypaisa loan charges', 'Rs 25,000 Easypaisa loan of 31 Oct paid off in full by Alee: Rs 33,750 including Rs 8,750 charges.')
) as v (seed_key, entry_date, month_only, kind, category, paid_by, for_party, amount_pkr, detail, note)
where not exists (select 1 from public.partner_ledger_entries e where e.seed_key = v.seed_key)
on conflict (seed_key) do nothing;

-- 5 ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'partner_ledger_settings' and column_name = 'deduct_due'
  ) then
    alter table public.partner_ledger_settings add column deduct_due boolean not null default false;
    update public.partner_ledger_settings set deduct_due = deduct_owed;
  end if;
end $$;
