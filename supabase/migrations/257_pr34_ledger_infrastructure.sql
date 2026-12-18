-- 257_pr34_ledger_infrastructure.sql — PR-34 (owner, 18 Dec 2026).
--
-- Partners' ledger: "Counts as infrastructure", a tick per expense category,
-- read by the "Monthly infrastructure" card (page, PDF, CSV).
--
-- SCHEMA ONLY — no row is written. The column is nullable: NULL means "the
-- default", which lives in code (lib/ledgerCore DEFAULT_INFRA_CATEGORIES:
-- Claude, Vercel, Supabase, SMS & phone, Domain, CapCut, Email (Resend)
-- ticked; Staff salaries, Equipment, Company setup, Development, Other and any
-- category the Owner adds not ticked). Once the Owner ticks or unticks a
-- category in the ledger settings the stored true/false wins (service role
-- only, audited ledger.category_infrastructure).
--
-- The table keeps migration 255's protection unchanged: RLS on, Owner-only
-- SELECT, no insert/update/delete privilege for anon or authenticated, no
-- delete trigger.
--
-- Additive, idempotent, no begin/commit (the apply script wraps it).

alter table public.partner_ledger_categories
  add column if not exists infrastructure boolean;

comment on column public.partner_ledger_categories.infrastructure is
  'PR-34: counts as infrastructure (Monthly infrastructure card). NULL = the code default (lib/ledgerCore DEFAULT_INFRA_CATEGORIES); the Owner''s tick stores true/false.';

alter table public.partner_ledger_categories
  add column if not exists infrastructure_updated_at timestamptz;

alter table public.partner_ledger_categories
  add column if not exists infrastructure_updated_by uuid;
