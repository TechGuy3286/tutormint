/**
 * scripts/report-plans-pr45.ts — READ-ONLY. The Admin → Plans tab counts
 * (PR-45 Part A) worked out from production with the screen's own rules
 * (lib/plansScreenCore memberPlans / tabCounts). Counts only — no name, phone,
 * email or amount is printed.
 *   npx tsx --env-file=.env.local scripts/report-plans-pr45.ts
 */
// @ts-expect-error pg ships no bundled types
import pg from 'pg'
import { memberPlans, PAID_PLAN_CODES, tabCounts, type SubRow } from '../lib/plansScreenCore'

async function main() {
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } })
  await c.connect()
  await c.query('set default_transaction_read_only = on')
  const { rows } = await c.query(
    `select id, user_id, plan_code, status, starts_at, expires_at, source, created_at from subscriptions where plan_code = any($1)`,
    [[...PAID_PLAN_CODES]],
  )
  await c.end()
  const subs: SubRow[] = rows.map((r: Record<string, unknown>) => ({
    id: String(r.id),
    userId: String(r.user_id),
    planCode: String(r.plan_code),
    status: String(r.status),
    startsAt: r.starts_at ? new Date(r.starts_at as string).toISOString() : null,
    expiresAt: r.expires_at ? new Date(r.expires_at as string).toISOString() : null,
    source: (r.source as string | null) ?? null,
    createdAt: r.created_at ? new Date(r.created_at as string).toISOString() : null,
  }))
  const plans = memberPlans(subs, Date.now())
  const counts = tabCounts(plans)
  console.log(`paid-plan subscriptions: ${subs.length}; members: ${plans.length}`)
  console.log(`Active ${counts.active} · Expiring in 7 days ${counts.expiring} · Expired ${counts.expired}`)
  const bySource = plans.reduce<Record<string, number>>((m, p) => ((m[`${p.plan} / ${p.source}`] = (m[`${p.plan} / ${p.source}`] ?? 0) + 1), m), {})
  console.log('by plan / source:', bySource)
}

main().catch((e) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
