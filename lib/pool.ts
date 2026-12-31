// lib/pool.ts
//
// The shared pool (PR91 Part B). A tutor's ONE allowance — Basic 10 (one time,
// PR-46), Premium 100, Featured 300 (shown "Unlimited") per paid plan — is drawn
// down by BOTH applying to a tuition and viewing a tuition's / parent's contact
// number. The cap is the plan's monthly_quota column (ent.quota); the counter is
// usage_counters.jobs_applied on the pool key (ent.quotaPeriod, lib/poolKeyCore),
// so ent.quotaLeft already reports the pool remaining.
//
// ONCE PER TUITION / PER PARENT. Viewing then applying (or the reverse) uses 1 in
// total; a second view is free. The dedup and the atomic cap check live in the
// SQL functions spend_tuition_pool / spend_parent_pool (migration 123, the PR56
// lock pattern), so two taps or a concurrent apply+view can never overspend.
//
// PRE-MIGRATION SAFETY. The functions are additive and applied after this code
// deploys. Until they exist, the RPC errors and this returns 'unavailable'; the
// caller then falls back to the old per-counter path (apply: checkQuota/
// consumeQuota; reveal: the old reveal RPCs) so nothing breaks in the window.

import { createAdminClient } from '@/lib/supabase/admin'
import { currentPeriod, type Entitlements } from '@/lib/entitlements'
import { tutorApplyOffer, upgradeHref } from '@/lib/upgradePath'
import { buildGate, type Gate } from '@/lib/gate'
import { quotaUsedUpLine } from '@/lib/quota'

export type PoolSpend =
  /** Allowed. `already` = a prior spend on this tuition/parent covered it (free). */
  | { ok: true; already: boolean; used: number }
  /** Over the cap — the pool is empty. */
  | { ok: false; reason: 'exhausted'; used: number }
  /** The pool function is not available yet (pre-migration) or errored. The
   *  caller decides whether to fall back (apply) or fail open (reveal). */
  | { ok: false; reason: 'unavailable' }

async function spend(
  fn: 'spend_tuition_pool' | 'spend_parent_pool',
  args: Record<string, unknown>,
  cap: number,
  period: string | null | undefined,
): Promise<PoolSpend> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, reason: 'unavailable' }
  try {
    const { data, error } = await admin.rpc(fn, { ...args, p_cap: cap, p_period: period || currentPeriod() })
    if (error) throw error
    const row = Array.isArray(data) ? data[0] : data
    const used = (row?.used as number | null) ?? 0
    if (row?.allowed) return { ok: true, already: !!row?.already, used }
    return { ok: false, reason: 'exhausted', used }
  } catch {
    return { ok: false, reason: 'unavailable' }
  }
}

/** Spend one pool unit on a TUITION (apply or contact view). `period` is the
 *  tutor's pool key (ent.quotaPeriod — PR-46: 'basic' once, or the paid
 *  subscription's), never a month for a tutor. */
export function spendTuitionPool(tutorId: string, jobId: string, cap: number, period: string | null | undefined): Promise<PoolSpend> {
  return spend('spend_tuition_pool', { p_tutor: tutorId, p_job: jobId }, cap, period)
}

/** Spend one pool unit on a PARENT account reveal. */
export function spendParentPool(tutorId: string, parentId: string, cap: number, period: string | null | undefined): Promise<PoolSpend> {
  return spend('spend_parent_pool', { p_tutor: tutorId, p_parent: parentId }, cap, period)
}

/**
 * The refusal when the shared pool is empty (PR91 Part B.4), used by BOTH apply
 * and contact-view so the wording and the offer are identical. PR-46: the gate
 * is the "limit" sheet — Basic → Premium, Premium → Featured, Featured waits
 * for its plan to renew (no offer). No amount anywhere in it.
 */
export async function poolExhaustedFail(
  ent: Entitlements,
  tutorId: string,
): Promise<{ status: number; error: string; upgrade: string; gate: Gate }> {
  void tutorId
  const offered = tutorApplyOffer(ent.plan)
  return {
    status: 403,
    error: quotaUsedUpLine(ent),
    upgrade: upgradeHref('tutor', ent.plan),
    gate: await buildGate('tutor_apply_quota', ent, offered),
  }
}
