import 'server-only'

import { NextResponse } from 'next/server'

import type { checkAdminRole, AdminActor } from '@/lib/adminAuth'
import { refuseUnlessOwner } from '@/lib/ownerGuard'
import { revenueFor } from '@/lib/counts'
import { loadLedger, type LedgerCategory } from '@/lib/ledger'
import { ledgerTotals, profitSplit, type LedgerPeriod, type LedgerSettings, type LedgerTotals, type ProfitSplit } from '@/lib/ledgerCore'

// Partners' ledger (PR-32): the Owner gate every ledger route calls, and the
// one report the page, the PDF and the CSV all read.

/** STRICTLY the single Owner. Every route calls
 *    gateLedger(await checkAdminRole(...SCREEN_ACCESS.partnersLedger), what)
 *  (the call stays visible in the route for the route guards): a signed-out
 *  visitor gets 401, every other staff role — the Project Managers included —
 *  403, and the Owner is told of the attempt. */
export async function gateLedger(gate: Awaited<ReturnType<typeof checkAdminRole>>, what: string): Promise<{ actor: AdminActor; refused?: undefined } | { refused: NextResponse }> {
  if (!gate.ok) return { refused: NextResponse.json({ error: gate.error }, { status: gate.status, headers: { 'Cache-Control': 'no-store' } }) }
  const refused = await refuseUnlessOwner(gate.actor, what)
  if (refused) return { refused }
  return { actor: gate.actor }
}

export type LedgerReport = {
  totals: LedgerTotals
  settings: LedgerSettings
  categories: string[]
  /** Only when the Owner's "Split profit after expenses" switch is on. */
  split: ProfitSplit | null
  /** Every entry's date range on record (for the period picker). */
  firstDay: string | null
  /** The years the Owner has closed (PR-33); every year before 2026 is closed by rule. */
  closedYears: number[]
  /** Every category with its "Counts as infrastructure" tick (PR-34). */
  categoryRows: LedgerCategory[]
}

export async function buildLedgerReport(period: LedgerPeriod): Promise<LedgerReport> {
  const { entries, categories, categoryRows, infraCategories, settings, closedYears } = await loadLedger()
  const totals = ledgerTotals(entries, period, { infraCategories })
  const split = settings.splitOn
    ? profitSplit({ earned: Math.round(await revenueFor(period.from, period.to)), expenses: totals.spending, settings, due: totals.due })
    : null
  const firstDay = entries.length ? entries.map((e) => e.date).sort()[0] : null
  return { totals, settings, categories, split, firstDay, closedYears, categoryRows }
}
