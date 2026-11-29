/**
 * scripts/report-pr23-money.ts — READ-ONLY (PR-23 E.2 / F / G). Counts only:
 * the Payments Paid breakdown (does it add up?), the Unpaid chips, and the
 * Finance deposit view (statement date, this month and all time: deposited /
 * not in bank / waiting, unmatched bank credits). No names, no rupees.
 *   npx tsx --require <stub for server-only> --env-file=.env.local scripts/report-pr23-money.ts
 */
import { loadPaymentQueue } from '../lib/adminQueues'
import { loadDepositView } from '../lib/depositView'

async function main() {
  const q = await loadPaymentQueue({ filter: 'paid', withBreakdown: true })
  const b = q.breakdown!
  console.log(`Paid: ${b.total} payments = ${b.tutorFees} tutor fees + ${b.tutorPlans} tutor plans + ${b.parentPlans} parent plans + ${b.excluded} staff/test/erased (adds up: ${b.tutorFees + b.tutorPlans + b.parentPlans + b.excluded === b.total}); tutor fees from tutors Verified now: ${b.tutorFeesVerified}`)
  console.log(`Paid chip (hidden rule on): ${(await loadPaymentQueue({ filter: 'paid' })).counts.paid}`)
  const u = await loadPaymentQueue({ filter: 'unpaid' })
  console.log('Unpaid chips:', JSON.stringify((u.counts as { unpaidChips?: unknown }).unpaidChips), `· Unpaid total ${u.counts.unpaid}`)
  const v = await loadDepositView()
  if (!v) return console.log('deposit view: unavailable')
  const all = { deposited: 0, missing: 0, waiting: 0 }
  for (const r of v.rows) all[r.state]++
  console.log(`statement imported up to: ${v.statementTo}`)
  console.log(`this month (${v.month}): ${v.summary.payments} payments · ${v.summary.deposited} deposited · ${v.summary.missing} not in bank · ${v.summary.waiting} waiting`)
  console.log(`all time: ${v.rows.length} payments · ${all.deposited} deposited · ${all.missing} not in bank · ${all.waiting} waiting`)
  console.log(`bank money with no matching payment: ${v.unmatched.length}`)
}
main().then(() => process.exit(0), (e) => { console.error(e instanceof Error ? e.message : 'failed'); process.exit(1) })
