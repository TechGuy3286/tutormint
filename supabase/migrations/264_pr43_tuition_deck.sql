-- 264_pr43_tuition_deck.sql — PR-43 (owner, 30 Dec 2026).
--
-- 1. tuition_deck_days: the daily tuition swipe deck's one showing per tutor
--    per Pakistan day (shown / closed times, how many cards and matches).
--    Service role only (RLS on, no policy).
-- 2. tuition_deck_skips: a tuition the tutor skipped in the deck never comes
--    back in their deck (it stays in Browse). Service role only.
-- 3. The staff WhatsApp template fu_mobile_verify (Team inbox → Templates →
--    Follow-ups) — exactly lib/mobileVerifyCore MOBILE_VERIFY_DEFAULT. A row
--    that already exists is left as it is.
-- No member row and no setting is written. Additive, idempotent, no
-- begin/commit (the apply script wraps it).

-- 1 ---------------------------------------------------------------------------
create table if not exists public.tuition_deck_days (
  tutor_id   uuid not null references public.profiles (id),
  day        date not null,
  shown_at   timestamptz not null default now(),
  closed_at  timestamptz,
  cards      integer not null default 0 check (cards >= 0),
  matching   integer not null default 0 check (matching >= 0),
  primary key (tutor_id, day)
);
create index if not exists tuition_deck_days_day_idx on public.tuition_deck_days (day);
alter table public.tuition_deck_days enable row level security;
revoke all on public.tuition_deck_days from anon, authenticated;

-- 2 ---------------------------------------------------------------------------
create table if not exists public.tuition_deck_skips (
  tutor_id    uuid not null references public.profiles (id),
  job_id      uuid not null references public.jobs (id),
  skipped_at  timestamptz not null default now(),
  primary key (tutor_id, job_id)
);
alter table public.tuition_deck_skips enable row level security;
revoke all on public.tuition_deck_skips from anon, authenticated;

-- 3 ---------------------------------------------------------------------------
insert into public.admin_message_templates (key, title, subject, body)
values
  ('fu_mobile_verify', 'Follow-ups — Verify mobile', 'Verify your mobile',
   E'Assalam o Alaikum {first_name}, we can verify your TutorMint mobile for you. Please reply to this message to confirm this is your number.')
on conflict (key) do nothing;
