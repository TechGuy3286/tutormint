// scripts/dataop-pr28-credit-backfill.ts (owner, 7 Dec 2026 — PR-28 Part C).
// Stores the staff conversion credit (lib/conversionCreditCore: referral link →
// last real follow-up within 14 days → organic) for every approved
// Verification Fee approved since 1 November 2026 that has none — the same
// code the activation and the 5-minute cron run. A stored credit is never
// redone. Without --apply it prints what it WOULD store: counts per rule and
// per staff member (staff names only — no tutor, phone, email or rupees).
//   npx tsx --conditions=react-server --env-file=.env.local scripts/dataop-pr28-credit-backfill.ts [--apply]
import { guardWrites } from './target'
import { createAdminClient } from '../lib/supabase/admin'
import { formatName } from '../lib/formatName'
import { creditMissingPayments, previewCredits } from '../lib/conversionCredit'
import { CREDIT_FROM } from '../lib/conversionCreditCore'

async function main() {
  const apply = process.argv.includes('--apply')
  await guardWrites({ scriptName: 'dataop-pr28-credit-backfill', env: process.env as Record<string, string>, action: 'store a conversion credit for each approved Verification Fee since 1 Nov 2026 (payment_credits)', dryRun: !apply })
  const admin = createAdminClient()
  if (!admin) throw new Error('no service role')

  const preview = await previewCredits(CREDIT_FROM)
  const ids = [...new Set(Object.keys(preview.byStaff).map((k) => k.split('|')[0]).filter((x) => x !== 'organic'))]
  const { data: staff } = ids.length ? await admin.from('profiles').select('id, full_name').in('id', ids) : { data: [] }
  const name = new Map((staff ?? []).map((s) => [s.id as string, formatName((s.full_name as string | null) ?? '') || 'Staff']))
  console.log(`Approved Verification Fees since 1 Nov 2026 (PKT), by rule: ${JSON.stringify(preview.byRule)}`)
  for (const [k, n] of Object.entries(preview.byStaff).sort((a, b) => b[1] - a[1])) {
    const [id, rule] = k.split('|')
    console.log(`  ${id === 'organic' ? 'Organic' : (name.get(id) ?? 'Former staff')} · ${rule}: ${n}`)
  }
  const before = await creditMissingPayments({ dryRun: true })
  console.log(`payments checked ${before.checked} · without a credit ${before.missing}`)
  if (!apply) {
    console.log('Dry run — nothing written. Re-run with --apply.')
    return
  }
  const r = await creditMissingPayments()
  console.log(`stored: ${JSON.stringify(r.stored)}`)
  const after = await creditMissingPayments({ dryRun: true })
  console.log(`after: ${after.checked} checked · ${after.missing} without a credit`)
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
