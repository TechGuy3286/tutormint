/**
 * scripts/time-admin-loaders.ts — READ ONLY (PR-29 speed check).
 * Times the server data loaders behind each admin screen against production,
 * as the page calls them (sign-in checks skipped). For each screen: wall time,
 * the number of database requests and the time spent waiting on them (from
 * this machine — every request also carries the network trip to Mumbai, which
 * Vercel bom1 does not have). Prints timings and counts only — never a name,
 * phone, email or id.
 *
 *   npx tsx --conditions=react-server --env-file=.env.local scripts/time-admin-loaders.ts [runs=2] [--json=out.json]
 */
import { writeFileSync } from 'node:fs'

type Stat = { n: number; ms: number }
const stat: Stat = { n: 0, ms: 0 }
const base = globalThis.fetch
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (!url.includes('supabase.co')) return base(input, init)
  const t0 = performance.now()
  try {
    return await base(input, init)
  } finally {
    stat.n++
    stat.ms += performance.now() - t0
  }
}) as typeof fetch

const runs = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 2)
const jsonOut = process.argv.find((a) => a.startsWith('--json='))?.slice(7)

async function main() {
  const { createAdminClient } = await import('../lib/supabase/admin')
  const { readSummary, listPage } = await import('../lib/adminSummary')
  const { loadApplicationBoard } = await import('../lib/applicationTracking')
  const { loadForwardBoard } = await import('../lib/applicantForwards')
  const { applicationDateCountsFresh } = await import('../lib/counts')
  const { loadInsightsPeriod } = await import('../lib/insights')
  const { resolvePeriod, requestNowMs } = await import('../lib/insightsCore')
  const { loadFinance } = await import('../lib/finance')
  const { loadDepositView } = await import('../lib/depositView')
  const { loadDailyReport } = await import('../lib/dailyReport')
  const { loadTuitionPosting } = await import('../lib/tuitionPosting')
  const { loadTargetBoard } = await import('../lib/staffTargets')
  const { loadCreditTracker } = await import('../lib/conversionCredit')
  const { peopleListQuery } = await import('../lib/peopleListQuery')
  const { loadMemberCards } = await import('../lib/overviewCards')
  const { parseMonth } = await import('../lib/staffTargetsCore')

  const admin = createAdminClient()
  if (!admin) throw new Error('service role unavailable')
  const { data: owner } = await admin.from('profiles').select('id').eq('admin_role', 'owner').maybeSingle()
  if (!owner) throw new Error('no owner')
  const actor = { id: owner.id as string, adminRole: 'owner' as const, email: null }
  const month = parseMonth(undefined, Date.now())

  const screens: Record<string, () => Promise<unknown>> = {
    'Overview (stored summary)': () => readSummary(['overview:7', 'sections', 'state']),
    'People → Tutors (default list)': async () => {
      await readSummary(['people', 'state'])
      const lq = peopleListQuery('tutors', {}, { showAll: false, showDeleted: false })
      const res = await listPage<{ id: string }>(lq.list, { fixed: lq.fixed, since: lq.since, until: lq.until, q: lq.q, rows: lq.rowQuery, order: lq.order, limit: 50 })
      await loadMemberCards(res.rows.slice(0, 50).map((r) => (r as unknown as { id: string }).id))
    },
    Applications: () => Promise.all([loadApplicationBoard(), loadForwardBoard(), applicationDateCountsFresh(Date.now())]),
    'Insights (Today)': () => {
      const p = resolvePeriod({}, requestNowMs())
      return loadInsightsPeriod(p.from, p.to, { nowMs: Date.now(), buildMissing: 2 })
    },
    'Insights (Last 7 days)': () => {
      const p = resolvePeriod({ period: '7d' }, requestNowMs())
      return loadInsightsPeriod(p.from, p.to, { nowMs: Date.now(), buildMissing: 2 })
    },
    Finance: () => Promise.all([loadFinance(), loadDepositView()]),
    'Team activity (posting)': () => Promise.all([loadDailyReport(actor), loadTuitionPosting()]),
    'Team activity (paid sign-ups)': () => Promise.all([loadTargetBoard(actor, month), loadCreditTracker(actor, month)]),
  }

  const out: Record<string, { wall: number[]; dbN: number[]; dbMs: number[] }> = {}
  for (const [name, fn] of Object.entries(screens)) {
    out[name] = { wall: [], dbN: [], dbMs: [] }
    for (let i = 0; i < runs; i++) {
      stat.n = 0
      stat.ms = 0
      const t0 = performance.now()
      try {
        await fn()
      } catch (e) {
        console.log(`${name}: failed — ${String((e as Error).message).slice(0, 120)}`)
      }
      out[name].wall.push(Math.round(performance.now() - t0))
      out[name].dbN.push(stat.n)
      out[name].dbMs.push(Math.round(stat.ms))
    }
    const o = out[name]
    console.log(`${name.padEnd(32)} wall ${o.wall.join(' / ').padEnd(14)} ms · DB requests ${o.dbN.join(' / ').padEnd(10)} · summed DB wait ${o.dbMs.join(' / ')} ms`)
  }
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ at: new Date().toISOString(), runs, out }, null, 2))
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(String((e as Error).message ?? e))
    process.exit(1)
  },
)
