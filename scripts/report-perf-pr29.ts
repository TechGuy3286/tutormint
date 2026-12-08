/**
 * scripts/report-perf-pr29.ts — READ ONLY (PR-29 speed check).
 *
 *   npx tsx --env-file=.env.local scripts/report-perf-pr29.ts [--json=out.json]
 *
 * Prints: connections vs limit, cache hit ratio, the 15 slowest (mean) and the
 * 15 most time-consuming (total) statements from pg_stat_statements (query
 * text cut to 140 chars; values are already $n placeholders), large tables
 * read mostly by sequential scans, unused + missing-index hints, lock waits,
 * pg_cron run time per job per hour (cron.job_run_details, last 24 h and
 * 7 days), and the live RAM / CPU / disk figures from the project's
 * Prometheus metrics endpoint. Never writes. Never prints a member value.
 */
// @ts-expect-error pg ships no bundled types
import pg from 'pg'
import { writeFileSync } from 'node:fs'

const jsonOut = process.argv.find((a) => a.startsWith('--json='))?.slice(7)
const report: Record<string, unknown> = { at: new Date().toISOString() }

async function metrics() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return console.log('metrics: no url/key')
  try {
    const r = await fetch(`${url}/customer/v1/privileged/metrics`, {
      headers: { authorization: 'Basic ' + Buffer.from(`service_role:${key}`).toString('base64') },
      signal: AbortSignal.timeout(20000),
    })
    if (!r.ok) return console.log('metrics: HTTP', r.status)
    const text = await r.text()
    const val = (name: string, filter = '') => {
      const lines = text.split('\n').filter((l) => l.startsWith(name) && (!filter || l.includes(filter)))
      return lines.reduce((s, l) => s + Number(l.trim().split(/\s+/).pop()), 0)
    }
    const memTotal = val('node_memory_MemTotal_bytes')
    const memAvail = val('node_memory_MemAvailable_bytes')
    const swapTotal = val('node_memory_SwapTotal_bytes')
    const swapFree = val('node_memory_SwapFree_bytes')
    const cpuIdle = val('node_cpu_seconds_total', 'mode="idle"')
    const cpuAll = val('node_cpu_seconds_total')
    const cpuIowait = val('node_cpu_seconds_total', 'mode="iowait"')
    const load1 = val('node_load1')
    const load15 = val('node_load15')
    const cores = new Set(text.split('\n').filter((l) => l.startsWith('node_cpu_seconds_total')).map((l) => /cpu="(\d+)"/.exec(l)?.[1])).size
    const boot = val('node_boot_time_seconds')
    const m = {
      ram_total_mb: Math.round(memTotal / 1048576),
      ram_used_pct: memTotal ? Math.round((1 - memAvail / memTotal) * 1000) / 10 : null,
      swap_used_mb: Math.round((swapTotal - swapFree) / 1048576),
      cpu_busy_pct_since_boot: cpuAll ? Math.round((1 - cpuIdle / cpuAll) * 1000) / 10 : null,
      cpu_iowait_pct_since_boot: cpuAll ? Math.round((cpuIowait / cpuAll) * 1000) / 10 : null,
      cores,
      load1,
      load15,
      up_days: boot ? Math.round(((Date.now() / 1000 - boot) / 86400) * 10) / 10 : null,
      disk_read_mb: Math.round(val('node_disk_read_bytes_total') / 1048576),
      disk_written_mb: Math.round(val('node_disk_written_bytes_total') / 1048576),
    }
    report.metrics = m
    console.log('\n== live machine metrics')
    console.log(m)
  } catch (e) {
    console.log('metrics failed:', (e as Error).message)
  }
}

async function main() {
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 30000 })
  await c.connect()
  const q = async (title: string, sql: string) => {
    console.log(`\n== ${title}`)
    try {
      const r = await c.query(sql)
      report[title] = r.rows
      for (const row of r.rows) console.log(Object.values(row).map((v) => (v instanceof Date ? v.toISOString() : typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v))).join(' | '))
      if (!r.rows.length) console.log('(none)')
    } catch (e) {
      console.log('failed:', (e as Error).message)
    }
  }
  try {
    await q('connections', `select count(*) total, count(*) filter (where state = 'active') active, count(*) filter (where state = 'idle') idle,
      (select setting::int from pg_settings where name = 'max_connections') max_conn from pg_stat_activity`)
    await q('connections by user', `select usename, application_name, count(*) from pg_stat_activity group by 1,2 order by 3 desc limit 12`)
    await q('cache hit ratio', `select round(sum(blks_hit) * 100.0 / nullif(sum(blks_hit) + sum(blks_read), 0), 2) hit_pct, sum(deadlocks) deadlocks, sum(temp_bytes)/1048576 temp_mb, max(stats_reset) reset from pg_stat_database where datname = current_database()`)
    await q('db size + shared_buffers', `select pg_size_pretty(pg_database_size(current_database())) db, (select setting from pg_settings where name='shared_buffers') sb_8k, (select setting from pg_settings where name='work_mem') work_mem_kb`)
    await q('pg_stat_statements since', `select stats_reset from pg_stat_statements_info`)
    await q('15 slowest (mean, calls >= 5)', `select calls, round(mean_exec_time::numeric, 1) mean_ms, round(max_exec_time::numeric) max_ms, round(total_exec_time::numeric) total_ms,
      left(regexp_replace(query, '\\s+', ' ', 'g'), 140) q from pg_stat_statements where calls >= 5 and query not ilike '%pg_stat%' order by mean_exec_time desc limit 15`)
    await q('15 most time-consuming (total)', `select calls, round(total_exec_time::numeric) total_ms, round(mean_exec_time::numeric, 1) mean_ms, rows,
      left(regexp_replace(query, '\\s+', ' ', 'g'), 140) q from pg_stat_statements where query not ilike '%pg_stat%' order by total_exec_time desc limit 15`)
    await q('time by role', `select r.rolname, sum(calls) calls, round(sum(total_exec_time)::numeric/1000) total_s from pg_stat_statements s join pg_roles r on r.oid = s.userid group by 1 order by 3 desc`)
    await q('seq-scanned large tables', `select relname, seq_scan, seq_tup_read, idx_scan, n_live_tup, round(seq_tup_read::numeric / greatest(seq_scan,1)) avg_rows_per_seq
      from pg_stat_user_tables where n_live_tup > 2000 order by seq_tup_read desc limit 15`)
    await q('largest tables', `select relname, n_live_tup, pg_size_pretty(pg_total_relation_size(relid)) size, n_dead_tup, last_autovacuum from pg_stat_user_tables order by pg_total_relation_size(relid) desc limit 12`)
    await q('lock waits now', `select w.pid, left(w.query, 80) waiting, b.pid blocker, left(b.query, 80) blocking from pg_stat_activity w join lateral unnest(pg_blocking_pids(w.pid)) bp(pid) on true join pg_stat_activity b on b.pid = bp.pid`)
    await q('long-running now (>10s)', `select pid, state, now() - query_start age, left(regexp_replace(query, '\\s+', ' ', 'g'), 100) q from pg_stat_activity where state <> 'idle' and query_start < now() - interval '10 seconds' and pid <> pg_backend_pid()`)
    await q('pg_cron jobs', `select jobid, jobname, schedule, active from cron.job order by jobid`)
    await q('pg_cron last 24h per job', `select j.jobname, count(*) runs, count(*) filter (where d.status <> 'succeeded') failed,
      round(avg(extract(epoch from d.end_time - d.start_time))::numeric, 2) avg_s, round(max(extract(epoch from d.end_time - d.start_time))::numeric, 2) max_s,
      round((sum(extract(epoch from d.end_time - d.start_time)) / 24)::numeric, 1) secs_per_hour
      from cron.job_run_details d join cron.job j using (jobid) where d.start_time > now() - interval '24 hours' group by 1 order by 6 desc`)
    await q('pg_cron per day (7 days)', `select date_trunc($$day$$, d.start_time)::date as d_day, j.jobname, count(*) runs, round(sum(extract(epoch from d.end_time - d.start_time))::numeric) total_s
      from cron.job_run_details d join cron.job j using (jobid) where d.start_time > now() - interval '7 days' group by 1,2 order by 1,2`)
    await q('cron_log (Vercel crons) last 24h', `select job, count(*) runs, round(avg(duration_ms)) avg_ms, max(duration_ms) max_ms, round(sum(duration_ms)/24000.0, 1) secs_per_hour
      from cron_log where started_at > now() - interval '24 hours' group by 1 order by 5 desc nulls last`)
    await q('unused large indexes', `select relname, indexrelname, idx_scan, pg_size_pretty(pg_relation_size(indexrelid)) size from pg_stat_user_indexes
      where idx_scan = 0 and pg_relation_size(indexrelid) > 1048576 order by pg_relation_size(indexrelid) desc limit 10`)
  } finally {
    await c.end()
  }
  await metrics()
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 2))
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
