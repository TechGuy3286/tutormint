/**
 * scripts/check-ledger.ts — PR-32. READ-ONLY on production: computes, writes nothing.
 *
 * The Partners' ledger: recomputes every total from the raw entries
 * (scripts/ledgerCheckCore — plain arithmetic, not lib/ledgerCore) for every
 * month, year, day and the whole span, and fails on any difference from
 * lib/ledgerCore; asserts the Owner's 2026 closing figures; checks the lock
 * (the 2026 trigger, no voided 2026 entry, nothing deleted). check:counts runs
 * the same check. Prints totals only — never a receipt or a note.
 *
 *   npm run check:ledger
 */
import { loadLedger } from '@/lib/ledger'
import { createAdminClient } from '@/lib/supabase/admin'
import { pkDayKey } from '@/lib/datetime'
import { checkLedger } from './ledgerCheckCore'

export async function runLedgerCheck(): Promise<{ lines: string[]; failed: number }> {
  const admin = createAdminClient()
  if (!admin) return { lines: ['✗ no service client'], failed: 1 }
  const { entries } = await loadLedger()
  const r = checkLedger(entries, pkDayKey(new Date()))
  const voided2026 = entries.filter((e) => e.date < '2027-01-01' && e.voidedAt).length
  if (voided2026) r.failed++
  r.lines.push(`${voided2026 ? '✗' : '✓'} 2026 entries voided: ${voided2026}`)
  return r
}

async function main() {
  console.log(`check:ledger — ${new Date().toISOString()} (read-only)`)
  const r = await runLedgerCheck()
  for (const l of r.lines) console.log(l)
  console.log(r.failed ? `\nFAIL — ${r.failed} ledger problem(s).` : '\nPASS — every ledger total matches the raw entries and the 2026 closing figures.')
  process.exit(r.failed ? 1 : 0)
}

if (process.argv[1] && /check-ledger/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(String(e))
    process.exit(1)
  })
}
