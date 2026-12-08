-- 251_pr29_speed.sql — PR-29 Part A (owner, 8 Dec 2026). Speed fixes that
-- change no answer anywhere. Additive and re-runnable; no begin/commit here
-- (scripts/apply-migration-251.ts wraps it in one transaction).
--
-- 1. admin_audit_log had no index on `action`: every "who posted / who did X"
--    read (Team activity's posting board — action = 'job.post' and actor_id in
--    (...); the Duplicates / repeats reads — action = 'job.post' and target_id
--    in (...); Staff activity — action = any(...)) scanned the whole table
--    (22,000 sequential scans, 200 million rows read since September).
-- 2. The tutor ranking cache (refresh_tutor_rank_cache, PR-17/PR-18) is
--    refreshed every 2 minutes instead of every minute. It was ~36% of all
--    database time (0.44 s a run, 1,440 runs a day). Ranking inputs (profile
--    edits, document decisions, plans) change slowly; the listing itself is
--    still gated LIVE on tutor_directory, so a suspended / hidden / banned
--    tutor leaves Browse at once exactly as before, and a rating change still
--    refreshes that tutor's row at once. The Vercel safety net steps in after
--    4 minutes (lib/rankCache refreshRankCacheIfStale); rank_tutors() still
--    falls back to its live body after 10 minutes.

-- 1 ---------------------------------------------------------------------------
create index if not exists admin_audit_log_action_actor_idx on public.admin_audit_log (action, actor_id);
create index if not exists admin_audit_log_action_target_idx on public.admin_audit_log (action, target_id);

-- 2 ---------------------------------------------------------------------------
do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'tm-rank-cache-refresh';
  perform cron.schedule('tm-rank-cache-refresh', '*/2 * * * *', 'select public.refresh_tutor_rank_cache(null)');
end $$;
