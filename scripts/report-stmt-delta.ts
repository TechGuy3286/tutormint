/**
 * scripts/report-stmt-delta.ts — READ ONLY (PR-29 speed check).
 * pg_stat_statements is cumulative since its last reset (months), so the
 * current load is measured as a difference between two snapshots:
 *
 *   npx tsx --env-file=.env.local scripts/report-stmt-delta.ts --save=snap.json
 *   … wait (e.g. 30–60 minutes of normal traffic) …
 *   npx tsx --env-file=.env.local scripts/report-stmt-delta.ts --diff=snap.json [--top=15]
 *
 * The diff prints, for the window: total DB time per hour, the top statements
 * by time used and by mean time (calls in the window), and time per role.
 * Query text is cut to 150 chars (values are already $n placeholders). Never writes to the database.
 */
// @ts-expect-error pg ships no bundled types
import pg from 'pg'
import { readFileSync, writeFileSync } from 'node:fs'

type Row = { k: string; role: string; calls: number; total: number; q: string }
const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3)
const top = Number(arg('top') ?? 15)

async function snapshot(): Promise<Row[]> {
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 30000 })
  await c.connect()
  try {
    const r = await c.query(`select s.queryid::text || ':' || s.userid::text k, r.rolname role, s.calls::float8 calls, s.total_exec_time total,
      left(regexp_replace(s.query, '\\s+', ' ', 'g'), 150) q from pg_stat_statements s join pg_roles r on r.oid = s.userid`)
    return r.rows
  } finally {
    await c.end()
  }
}

async function main() {
  const save = arg('save')
  const diff = arg('diff')
  const now = await snapshot()
  if (save) {
    writeFileSync(save, JSON.stringify({ at: Date.now(), rows: now }))
    console.log(`saved ${now.length} statements`)
    return
  }
  if (!diff) throw new Error('--save= or --diff=')
  const before = JSON.parse(readFileSync(diff, 'utf8')) as { at: number; rows: Row[] }
  const old = new Map(before.rows.map((r) => [r.k, r]))
  const hours = (Date.now() - before.at) / 3600000
  const d = now
    .map((r) => {
      const o = old.get(r.k)
      return { ...r, calls: r.calls - (o?.calls ?? 0), total: r.total - (o?.total ?? 0) }
    })
    .filter((r) => r.calls > 0 && r.total > 0)
  const sum = d.reduce((s, r) => s + r.total, 0)
  console.log(`window ${(hours * 60).toFixed(0)} min · DB time ${(sum / 1000).toFixed(1)} s · ${(sum / 1000 / hours).toFixed(0)} s per hour (${((sum / 1000 / hours / 3600) * 100).toFixed(1)}% of one core)`)
  const byRole = new Map<string, number>()
  for (const r of d) byRole.set(r.role, (byRole.get(r.role) ?? 0) + r.total)
  console.log('\nby role:', [...byRole].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${(v / 1000).toFixed(1)}s`).join(' · '))
  console.log(`\ntop ${top} by time used in the window:`)
  for (const r of [...d].sort((a, b) => b.total - a.total).slice(0, top))
    console.log(`${(r.total / 1000).toFixed(1).padStart(8)} s ${String(r.calls).padStart(6)} calls ${(r.total / r.calls).toFixed(1).padStart(8)} ms  ${r.role.padEnd(13)} ${r.q}`)
  console.log(`\ntop ${top} by mean (>= 3 calls in the window):`)
  for (const r of [...d].filter((r) => r.calls >= 3).sort((a, b) => b.total / b.calls - a.total / a.calls).slice(0, top))
    console.log(`${(r.total / r.calls).toFixed(1).padStart(8)} ms ${String(r.calls).padStart(6)} calls ${(r.total / 1000).toFixed(1).padStart(8)} s  ${r.role.padEnd(13)} ${r.q}`)
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
