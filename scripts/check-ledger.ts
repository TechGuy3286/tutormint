/**
 * scripts/check-ledger.ts — PR-32, PR-33, PR-34. READ-ONLY on production: computes, writes nothing.
 *
 * The Partners' ledger: recomputes every total from the raw entries
 * (scripts/ledgerCheckCore — plain arithmetic, not lib/ledgerCore) for every
 * month, year, day and the whole span, and fails on any difference from
 * lib/ledgerCore; each partner's total = due + investment; asserts the Owner's
 * 2026 figures over the imported entries (PR-33) and the Monthly
 * infrastructure / Monthly salaries figures with their 3-month averages
 * (PR-34, default ticks; every period is also recomputed with the Owner's
 * stored ticks); checks the lock (no imported
 * entry voided; closed years in order from 2026). check:counts runs the same
 * check. Prints totals only — never a receipt or a note.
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
  const { entries, closedYears, infraCategories } = await loadLedger()
  const r = checkLedger(entries, pkDayKey(new Date()), { infraCategories })
  const voidedImported = entries.filter((e) => e.imported && e.voidedAt).length
  if (voidedImported) r.failed++
  r.lines.push(`${voidedImported ? '✗' : '✓'} imported entries voided: ${voidedImported}`)
  const inOrder = closedYears.every((y, i) => y === 2026 + i)
  if (!inOrder) r.failed++
  r.lines.push(`${inOrder ? '✓' : '✗'} closed years: ${closedYears.length ? closedYears.join(', ') : 'none (2026 open)'} (every year before 2026 closed by rule)`)
  return r
}

async function main() {
  console.log(`check:ledger — ${new Date().toISOString()} (read-only)`)
  const r = await runLedgerCheck()
  for (const l of r.lines) console.log(l)
  console.log(r.failed ? `\nFAIL — ${r.failed} ledger problem(s).` : '\nPASS — every ledger total matches the raw entries and the 2026 figures.')
  process.exit(r.failed ? 1 : 0)
}

if (process.argv[1] && /check-ledger/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(String(e))
    process.exit(1)
  })
}
