import 'server-only'

// lib/conversionCredit.ts — staff conversion credit and the target tracker
// (PR-28 Part C), the I/O half. Rules: lib/conversionCreditCore.ts.
//
//   creditPayment(paymentId)     decide and store the credit for one approved
//                                Verification Fee (once — a stored credit,
//                                incl. an Owner reassignment, is never redone).
//                                Called right after activation and by the
//                                5-minute cron's sweep (creditMissingPayments).
//   reassignCredit(...)          the Owner's change, with a reason; audited.
//   loadCreditTracker(...)       Team activity's tracker, cut on the SERVER to
//                                what the viewer may see (lib/staffTargetsCore
//                                targetScope); the realistic target goes to the
//                                Owner only.
//
// Service role throughout. Ids, times and counts only — never a phone, email
// or rupees.

import { createAdminClient } from '@/lib/supabase/admin'
import { isActiveStaff } from '@/lib/activeStaff'
import { pageAll, pageAllIn } from '@/lib/pageAll'
import { logAdminAction } from '@/lib/auditLog'
import { formatName } from '@/lib/formatName'
import { formerStaffName } from '@/lib/formerStaffCore'
import type { AdminRole } from '@/lib/adminAccessCore'
import { creditedPaidByStaff, staffFollowUpRows } from '@/lib/counts'
import { loadCreditedAccounts } from '@/lib/staffSignups'
import { allUnpaid } from '@/lib/staffSignupsCore'
import {
  CREDIT_FROM,
  contactFromCallLog,
  contactFromFollowUp,
  contactFromNote,
  foldFollowUps,
  perfSpan,
  pickCredit,
  seesRealisticTarget,
  trackerFigures,
  trackerListParts,
  trackerWideSpan,
  type CreditContact,
  type StoredRule,
  type TrackerFigures,
  type TrackerList,
} from '@/lib/conversionCreditCore'
import {
  countedDays,
  countingStartDay,
  monthKeyOf,
  monthRange,
  monthTense,
  paceFor,
  targetListFor,
  targetScope,
  type MonthKey,
  type Pace,
  type TargetScope,
} from '@/lib/staffTargetsCore'
import { loadCountingStart } from '@/lib/staffTargets'

type R = Record<string, unknown>
type Admin = NonNullable<ReturnType<typeof createAdminClient>>

// ------------------------------------------------------------- crediting ---

/** Every contact with these tutors, as the credit rule reads it. */
async function loadContacts(admin: Admin, ids: string[]): Promise<Map<string, CreditContact[]>> {
  const out = new Map<string, CreditContact[]>()
  if (ids.length === 0) return out
  const push = (id: string, c: CreditContact | null) => c && out.set(id, [...(out.get(id) ?? []), c])
  const [fus, calls, notes] = await Promise.all([
    pageAllIn<R, string>(ids, (part, f, t) =>
      admin.from('member_follow_ups').select('id, member_id, staff_id, created_at, channel, template_key, source, undone_at').in('member_id', part).order('id').range(f, t),
    ),
    pageAllIn<R, string>(ids, (part, f, t) => admin.from('tutor_contact_logs').select('id, tutor_id, staff_id, created_at, outcome').in('tutor_id', part).order('id').range(f, t)),
    pageAllIn<R, string>(ids, (part, f, t) =>
      admin.from('member_notes').select('id, member_id, staff_id, created_at, kind, withdrawn_at').in('member_id', part).in('kind', ['call', 'whatsapp']).order('id').range(f, t),
    ),
  ])
  for (const r of fus) push(r.member_id as string, contactFromFollowUp(r as Parameters<typeof contactFromFollowUp>[0]))
  for (const r of calls) push(r.tutor_id as string, contactFromCallLog(r as Parameters<typeof contactFromCallLog>[0]))
  for (const r of notes) push(r.member_id as string, contactFromNote(r as Parameters<typeof contactFromNote>[0]))
  return out
}

type PayRow = { id: string; user_id: string; created_at: string }

/** Decide and store credits for these approved fee payments (skips any that
 *  already have one). Returns how many were stored, by rule. */
async function creditRows(admin: Admin, pays: PayRow[]): Promise<Record<string, number>> {
  const tally: Record<string, number> = { referral: 0, last_follow_up: 0, organic: 0 }
  if (pays.length === 0) return tally
  const existing = new Set(
    (await pageAllIn<R, string>(pays.map((p) => p.id), (part, f, t) => admin.from('payment_credits').select('payment_id').in('payment_id', part).order('payment_id').range(f, t))).map(
      (r) => r.payment_id as string,
    ),
  )
  const todo = pays.filter((p) => !existing.has(p.id))
  if (todo.length === 0) return tally
  const tutorIds = [...new Set(todo.map((p) => p.user_id))]
  const [refs, contacts] = await Promise.all([
    pageAllIn<R, string>(tutorIds, (part, f, t) => admin.from('staff_signup_credits').select('member_id, staff_id, source').in('member_id', part).order('member_id').range(f, t)),
    loadContacts(admin, tutorIds),
  ])
  const refBy = new Map<string, string>()
  for (const r of refs) if (r.staff_id && r.source !== 'direct') refBy.set(r.member_id as string, r.staff_id as string)
  const rows = todo.map((p) => {
    const a = pickCredit({ referralStaffId: refBy.get(p.user_id) ?? null, contacts: contacts.get(p.user_id) ?? [], paidAt: p.created_at })
    tally[a.rule]++
    return { payment_id: p.id, tutor_id: p.user_id, staff_id: a.staffId, rule: a.rule, auto_staff_id: a.staffId, auto_rule: a.rule, follow_up_at: a.followUpAt, paid_at: p.created_at }
  })
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await admin.from('payment_credits').upsert(rows.slice(i, i + 200), { onConflict: 'payment_id', ignoreDuplicates: true })
    if (error) throw new Error('payment_credits write failed')
  }
  return tally
}

/** The credit for one payment, right after it is approved. Never throws. */
export async function creditPayment(paymentId: string): Promise<void> {
  try {
    const admin = createAdminClient()
    if (!admin) return
    const { data } = await admin.from('payments').select('id, user_id, created_at, plan_code, status').eq('id', paymentId).maybeSingle()
    if (!data || data.plan_code !== 'verified' || data.status !== 'approved' || !data.user_id) return
    await creditRows(admin, [{ id: data.id as string, user_id: data.user_id as string, created_at: data.created_at as string }])
  } catch (e) {
    console.error('[credit] payment credit failed', e instanceof Error ? e.message : 'failed')
  }
}

/** Every approved fee payment since `since` with no credit yet (the cron's
 *  safety net, and the November–December backfill). */
export async function creditMissingPayments(opts: { since?: string; dryRun?: boolean } = {}): Promise<{ checked: number; stored: Record<string, number>; missing: number }> {
  const admin = createAdminClient()
  if (!admin) return { checked: 0, stored: {}, missing: 0 }
  const since = opts.since ?? CREDIT_FROM
  const pays = (
    await pageAll<R>((f, t) =>
      admin.from('payments').select('id, user_id, created_at').eq('plan_code', 'verified').eq('status', 'approved').not('user_id', 'is', null).gte('reviewed_at', since).order('id').range(f, t),
    )
  ).map((p) => ({ id: p.id as string, user_id: p.user_id as string, created_at: p.created_at as string }))
  const have = new Set(
    (await pageAllIn<R, string>(pays.map((p) => p.id), (part, f, t) => admin.from('payment_credits').select('payment_id').in('payment_id', part).order('payment_id').range(f, t))).map(
      (r) => r.payment_id as string,
    ),
  )
  const missing = pays.filter((p) => !have.has(p.id))
  if (opts.dryRun) return { checked: pays.length, stored: {}, missing: missing.length }
  return { checked: pays.length, stored: await creditRows(admin, missing), missing: missing.length }
}

/** What the backfill WOULD store, without writing (counts per rule and staff). */
export async function previewCredits(since = CREDIT_FROM): Promise<{ byRule: Record<string, number>; byStaff: Record<string, number> }> {
  const admin = createAdminClient()
  if (!admin) return { byRule: {}, byStaff: {} }
  const pays = (
    await pageAll<R>((f, t) =>
      admin.from('payments').select('id, user_id, created_at').eq('plan_code', 'verified').eq('status', 'approved').not('user_id', 'is', null).gte('reviewed_at', since).order('id').range(f, t),
    )
  ).map((p) => ({ id: p.id as string, user_id: p.user_id as string, created_at: p.created_at as string }))
  const tutorIds = [...new Set(pays.map((p) => p.user_id))]
  const [refs, contacts] = await Promise.all([
    pageAllIn<R, string>(tutorIds, (part, f, t) => admin.from('staff_signup_credits').select('member_id, staff_id, source').in('member_id', part).order('member_id').range(f, t)),
    loadContacts(admin, tutorIds),
  ])
  const refBy = new Map<string, string>()
  for (const r of refs) if (r.staff_id && r.source !== 'direct') refBy.set(r.member_id as string, r.staff_id as string)
  const byRule: Record<string, number> = {}
  const byStaff: Record<string, number> = {}
  for (const p of pays) {
    const a = pickCredit({ referralStaffId: refBy.get(p.user_id) ?? null, contacts: contacts.get(p.user_id) ?? [], paidAt: p.created_at })
    byRule[a.rule] = (byRule[a.rule] ?? 0) + 1
    const k = `${a.staffId ?? 'organic'}|${a.rule}`
    byStaff[k] = (byStaff[k] ?? 0) + 1
  }
  return { byRule, byStaff }
}

// ------------------------------------------------------------- reassign ---

type Actor = { id: string; adminRole: AdminRole; email: string | null }

/** The Owner moves a credit to another staff member (or to Organic). */
export async function reassignCredit(actor: Actor, paymentId: string, staffId: string | null, reason: string): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now. Please try again in a few minutes.' }
  const { data: row } = await admin.from('payment_credits').select('payment_id, staff_id, rule, auto_rule').eq('payment_id', paymentId).maybeSingle()
  if (!row) return { ok: false, status: 404, error: 'That payment has no credit yet.' }
  if (staffId) {
    // PR-30: working staff only (never former, suspended or paused staff).
    if (!(await isActiveStaff(staffId, admin))) return { ok: false, status: 400, error: 'Choose a staff member.' }
  }
  if ((row.staff_id ?? null) === staffId) return { ok: true }
  const { error } = await admin
    .from('payment_credits')
    .update({ staff_id: staffId, rule: 'owner', reassigned_by: actor.id, reassigned_at: new Date().toISOString(), reassign_reason: reason })
    .eq('payment_id', paymentId)
  if (error) return { ok: false, status: 500, error: 'That did not save. Please try again.' }
  await logAdminAction({
    actorId: actor.id,
    actorRole: actor.adminRole,
    actorEmail: actor.email,
    action: 'staff_credit.reassign',
    targetType: 'payment',
    targetId: paymentId,
    detail: { from: row.staff_id ?? null, to: staffId, autoRule: row.auto_rule, reason },
  })
  return { ok: true }
}

// -------------------------------------------------------------- tracker ---

export type TrackerCard = {
  staffId: string
  name: string
  pace: Pace
  figures: TrackerFigures
  /** Unpaid sign-ups through their link (tutors and parents, any time — the
   *  "All unpaid" list) — information only, never counted. */
  unpaidViaLink: number
  /** The Owner's private realistic target; null for everyone else. */
  realistic: number | null
  /** The viewer is the Owner (sets the realistic target). */
  ownerView: boolean
}

export type CreditTracker = { scope: TargetScope; month: MonthKey; cards: TrackerCard[]; ownerView: boolean }

async function staffNames(admin: Admin, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (ids.length === 0) return out
  const { data } = await admin.from('profiles').select('id, full_name, role, admin_role, former_staff_at').in('id', ids)
  for (const p of data ?? []) {
    const name = formatName((p.full_name as string | null) ?? '') || 'Staff'
    out.set(p.id as string, p.role === 'admin' && p.admin_role ? name : formerStaffName(name, 'former'))
  }
  return out
}

/** Counted days of the month that have started (today included). */
function countedStarted(m: MonthKey, nowMs: number, start: string): number {
  const { start: ms } = monthRange(m)
  if (monthTense(m, nowMs) === 'past') return countedDays(m, start)
  if (monthTense(m, nowMs) === 'future') return 0
  const today = Math.floor((nowMs - ms) / 86_400_000) + 1
  return Math.max(0, today - countingStartDay(m, start) + 1)
}

/** Everything the tracker cards are built from, read once (PR-29: shared by
 *  Team activity and My day so the two show the same numbers). */
type TrackerContext = {
  month: MonthKey
  nowMs: number
  span: { start: number; end: number }
  start: string
  credited: Map<string, { at: string }[]>
  follows: Awaited<ReturnType<typeof staffFollowUpRows>>
  list: Set<string>
  targets: Map<string, number>
  realistic: Map<string, number>
  unpaidBy: Map<string, number>
  ownerView: boolean
}

async function loadTrackerContext(admin: Admin, viewerRole: string | null, month: MonthKey, nowMs: number): Promise<TrackerContext> {
  const span = monthRange(month)
  // PR-30: the month before too — Yesterday and the comparisons (last week,
  // last month over the same days so far) read it.
  const wide = trackerWideSpan(span, nowMs)
  const ownerView = seesRealisticTarget(viewerRole)
  const [credited, follows, start, listRows, targetRows, realRows, referral] = await Promise.all([
    creditedPaidByStaff(wide),
    staffFollowUpRows(wide),
    loadCountingStart(month),
    admin.from('staff_target_list').select('staff_id, on_list'),
    admin.from('staff_monthly_targets').select('staff_id, target').eq('month', month),
    ownerView ? admin.from('staff_realistic_targets').select('staff_id, target').eq('month', month) : Promise.resolve({ data: [] as R[] }),
    loadCreditedAccounts(),
  ])
  const stored = new Set((listRows.data ?? []).filter((r) => r.on_list).map((r) => r.staff_id as string))
  const targets = new Map((targetRows.data ?? []).map((r) => [r.staff_id as string, Number(r.target)]))
  const realistic = new Map((realRows.data ?? []).map((r) => [r.staff_id as string, Number(r.target)]))
  const unpaidBy = new Map<string, number>()
  for (const a of allUnpaid(referral)) unpaidBy.set(a.staffId, (unpaidBy.get(a.staffId) ?? 0) + 1)
  return { month, nowMs, span, start, credited, follows, list: targetListFor(month, nowMs, stored, targets), targets, realistic, unpaidBy, ownerView }
}

/** One staff member's tracker card from the shared context. */
function trackerCardFor(ctx: TrackerContext, id: string, name: string): TrackerCard {
  const figures = trackerFigures({
    paid: ctx.credited.get(id) ?? [],
    followUps: ctx.follows.filter((f) => f.staffId === id),
    month: ctx.span,
    nowMs: ctx.nowMs,
    countedDays: countedDays(ctx.month, ctx.start),
    countedStarted: countedStarted(ctx.month, ctx.nowMs, ctx.start),
  })
  return {
    staffId: id,
    name,
    pace: paceFor(ctx.list.has(id) ? (ctx.targets.get(id) ?? null) : null, figures.month, ctx.month, ctx.nowMs, ctx.start),
    figures,
    unpaidViaLink: ctx.unpaidBy.get(id) ?? 0,
    realistic: ctx.ownerView ? (ctx.realistic.get(id) ?? null) : null,
    ownerView: ctx.ownerView,
  }
}

export async function loadCreditTracker(viewer: { id: string; adminRole: string | null }, month: MonthKey, nowMs = Date.now()): Promise<CreditTracker> {
  const admin = createAdminClient()
  const empty: CreditTracker = { scope: 'self', month, cards: [], ownerView: false }
  if (!admin) return empty
  const ctx = await loadTrackerContext(admin, viewer.adminRole, month, nowMs)
  const { list } = ctx
  const scope = targetScope(viewer.adminRole, list.has(viewer.id))

  const ids = new Set<string>([...list, ...ctx.credited.keys()])
  if (scope !== 'everyone') for (const id of [...ids]) if (id !== viewer.id) ids.delete(id)
  if (scope !== 'everyone') ids.add(viewer.id)
  const names = await staffNames(admin, [...ids])

  const cards: TrackerCard[] = [...ids]
    .filter((id) => names.has(id))
    .map((id) => trackerCardFor(ctx, id, names.get(id) as string))
    .filter((c) => scope !== 'everyone' || list.has(c.staffId) || c.figures.month > 0 || c.figures.followUps > 0)
    .sort((a, b) => (b.pace.pct ?? -1) - (a.pace.pct ?? -1) || b.figures.month - a.figures.month || a.name.localeCompare(b.name))
  return { scope, month, cards, ownerView: ctx.ownerView }
}

/** PR-29 — My day's Performance: ONE staff member's card for the current
 *  month (the same builder as Team activity, so the numbers are identical).
 *  The caller has already checked the viewer may see this staff member. The
 *  realistic target goes to the Owner only. */
export async function loadStaffPerformance(viewerRole: string | null, staffId: string, nowMs = Date.now()): Promise<TrackerCard | null> {
  const admin = createAdminClient()
  if (!admin) return null
  const month = monthKeyOf(nowMs)
  const [ctx, names] = await Promise.all([loadTrackerContext(admin, viewerRole, month, nowMs), staffNames(admin, [staffId])])
  const name = names.get(staffId)
  return name ? trackerCardFor(ctx, staffId, name) : null
}

/** May this viewer open the tracker list for `staffId`? Everyone-scope roles:
 *  anyone; other staff: only themselves. */
export function mayViewTracker(viewer: { id: string; adminRole: string | null }, staffId: string): boolean {
  if (targetScope(viewer.adminRole, false) === 'everyone') return true
  return viewer.id === staffId
}

export type TrackerListRow = { tutorId: string; name: string; at: string; rule: StoredRule | null; paymentId: string | null; detail: string | null }

/** The rows behind one tracker number. */
export async function loadTrackerList(staffId: string, list: TrackerList, month: MonthKey, nowMs = Date.now()): Promise<TrackerListRow[]> {
  const admin = createAdminClient()
  if (!admin) return []
  const span = monthRange(month)
  // PR-29: one span rule for the table and its lists (lib/conversionCreditCore perfSpan).
  const { what, period } = trackerListParts(list)
  const s = perfSpan(period, span, nowMs)
  if (!s) return []
  let rows: { tutorId: string; at: string }[] = []
  if (what !== 'paid') {
    const f = foldFollowUps((await staffFollowUpRows(s)).filter((x) => x.staffId === staffId && Date.parse(x.at) >= s.start && Date.parse(x.at) < s.end))
    rows = what === 'followups' ? f.map((x) => ({ tutorId: x.tutorId, at: x.at })) : [...new Map(f.map((x) => [x.tutorId, { tutorId: x.tutorId, at: x.at }])).values()]
  } else {
    rows = ((await creditedPaidByStaff(s)).get(staffId) ?? []).map((r) => ({ tutorId: r.memberId as string, at: r.at }))
  }
  const ids = [...new Set(rows.map((r) => r.tutorId))]
  if (ids.length === 0) return []
  const [profiles, credits] = await Promise.all([
    pageAllIn<R, string>(ids, (part, f, t) => admin.from('profiles').select('id, full_name').in('id', part).order('id').range(f, t)),
    what !== 'paid'
      ? Promise.resolve([] as R[])
      : pageAllIn<R, string>(ids, (part, f, t) => admin.from('payment_credits').select('payment_id, tutor_id, staff_id, rule, follow_up_at').in('tutor_id', part).order('payment_id').range(f, t)),
  ])
  const nameBy = new Map(profiles.map((p) => [p.id as string, formatName((p.full_name as string | null) ?? '') || 'Tutor']))
  const creditBy = new Map(credits.filter((c) => c.staff_id === staffId).map((c) => [c.tutor_id as string, c]))
  return rows
    .map((r) => {
      const c = creditBy.get(r.tutorId)
      return {
        tutorId: r.tutorId,
        name: nameBy.get(r.tutorId) ?? 'Tutor',
        at: r.at,
        rule: (c?.rule as StoredRule | undefined) ?? null,
        paymentId: (c?.payment_id as string | undefined) ?? null,
        detail: c?.follow_up_at ? (c.follow_up_at as string) : null,
      }
    })
    .sort((a, b) => b.at.localeCompare(a.at))
}

/** Owner only: set the private realistic target for a staff member and month. */
export async function saveRealisticTarget(actor: Actor, staffId: string, month: MonthKey, target: number | null): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now. Please try again in a few minutes.' }
  const { data: p } = await admin.from('profiles').select('role').eq('id', staffId).maybeSingle()
  if (!p || p.role !== 'admin') return { ok: false, status: 404, error: 'That staff member was not found.' }
  const { data: before } = await admin.from('staff_realistic_targets').select('target').eq('staff_id', staffId).eq('month', month).maybeSingle()
  if (target == null) return { ok: true }
  const { error } = await admin
    .from('staff_realistic_targets')
    .upsert({ staff_id: staffId, month, target, set_by: actor.id, updated_at: new Date().toISOString() }, { onConflict: 'staff_id,month' })
  if (error) return { ok: false, status: 500, error: 'That did not save. Please try again.' }
  await logAdminAction({
    actorId: actor.id,
    actorRole: actor.adminRole,
    actorEmail: actor.email,
    action: 'staff.realistic_target_set',
    targetType: 'profile',
    targetId: staffId,
    detail: { month, before: (before?.target as number | undefined) ?? null, after: target },
  })
  return { ok: true }
}

