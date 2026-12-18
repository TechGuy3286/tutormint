import 'server-only'

// lib/ledger.ts — Partners' ledger (PR-32), the I/O half. STRICTLY the Owner's:
// every caller has passed requireOwnerOnly (pages) or refuseUnlessOwner
// (routes) first. Service role; the tables are Owner-read-only in the database
// and nobody but this file writes them.
//
// Every add, edit, void, new category and setting change is audited
// (admin_audit_log 'ledger.*', readable by the Owner alone — migration 255):
// who, what changed (old → new), when. Never a receipt's contents, a card,
// account or IBAN number — only "receipt attached" yes/no.

import { pageAll } from '@/lib/pageAll'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAdminAction } from '@/lib/auditLog'
import type { AdminActor } from '@/lib/adminAuth'
import { RECEIPT_TYPES, receiptFileProblem } from '@/lib/payments/receiptCore'
import {
  DEFAULT_SETTINGS,
  LOCK_TEXT,
  closeYearProblem,
  countsAsInfra,
  entryChanges,
  entryLock,
  entryProblem,
  settingsProblem,
  type EntryInput,
  type LedgerEntry,
  type LedgerKind,
  type LedgerSettings,
  type Party,
} from '@/lib/ledgerCore'

export const LEDGER_BUCKET = 'ledger-receipts'

type Row = {
  id: string
  entry_date: string
  month_only: boolean
  amount_pkr: number
  kind: LedgerKind
  category: string | null
  paid_by: Party
  for_party: Party | null
  detail: string
  note: string | null
  receipt_path: string | null
  seed_key: string | null
  voided_at: string | null
  void_reason: string | null
  created_at: string
}

const COLS = 'id, entry_date, month_only, amount_pkr, kind, category, paid_by, for_party, detail, note, receipt_path, seed_key, voided_at, void_reason, created_at'

const toEntry = (r: Row): LedgerEntry => ({
  id: r.id,
  date: r.entry_date,
  monthOnly: r.month_only,
  amount: Number(r.amount_pkr),
  kind: r.kind,
  category: r.category,
  paidBy: r.paid_by,
  forParty: r.for_party,
  detail: r.detail,
  note: r.note,
  hasReceipt: !!r.receipt_path,
  imported: !!r.seed_key,
  voidedAt: r.voided_at,
  voidReason: r.void_reason,
  createdAt: r.created_at,
})

const toInput = (e: LedgerEntry): EntryInput => ({
  date: e.date,
  amount: e.amount,
  kind: e.kind,
  category: e.category,
  paidBy: e.paidBy,
  forParty: e.forParty,
  detail: e.detail,
  note: e.note,
})

/** A category and its "Counts as infrastructure" tick (PR-34). */
export type LedgerCategory = { name: string; infrastructure: boolean }

export type LedgerData = {
  entries: LedgerEntry[]
  categories: string[]
  /** Every category with its tick: the Owner's stored choice, else the code default (PR-34). */
  categoryRows: LedgerCategory[]
  /** The ticked ones — what "Monthly infrastructure" counts. */
  infraCategories: string[]
  settings: LedgerSettings
  closedYears: number[]
}

/** Every entry (voided ones too — they stay on record), the categories with
 *  their infrastructure tick, the setting and the years the Owner has closed
 *  (PR-33). */
export async function loadLedger(): Promise<LedgerData> {
  const admin = createAdminClient()
  if (!admin) return { entries: [], categories: [], categoryRows: [], infraCategories: [], settings: DEFAULT_SETTINGS, closedYears: [] }
  const [rows, { data: cats }, { data: s }, { data: closed, error: closedErr }] = await Promise.all([
    pageAll<Row>((f, t) => admin.from('partner_ledger_entries').select(COLS).order('entry_date').order('created_at').order('seed_key', { nullsFirst: false }).order('id').range(f, t)),
    admin.from('partner_ledger_categories').select('name, sort, infrastructure').order('sort').order('name'),
    admin.from('partner_ledger_settings').select('split_on, alee_pct, mohsin_pct, deduct_due').eq('id', true).maybeSingle(),
    admin.from('partner_ledger_closed_years').select('year').order('year'),
  ])
  // A closed-years read that fails must never open a year: refuse every write.
  if (closedErr) throw new Error('ledger closed years unreadable')
  const categoryRows: LedgerCategory[] = (cats ?? []).map((c) => ({
    name: c.name as string,
    infrastructure: countsAsInfra(c.name as string, (c as { infrastructure?: boolean | null }).infrastructure),
  }))
  return {
    entries: rows.map(toEntry),
    categories: categoryRows.map((c) => c.name),
    categoryRows,
    infraCategories: categoryRows.filter((c) => c.infrastructure).map((c) => c.name),
    settings: s
      ? { splitOn: !!s.split_on, aleePct: Number(s.alee_pct), mohsinPct: Number(s.mohsin_pct), deductDue: !!s.deduct_due }
      : DEFAULT_SETTINGS,
    closedYears: (closed ?? []).map((c) => Number(c.year)),
  }
}

async function loadEntry(id: string): Promise<(LedgerEntry & { receiptPath: string | null }) | null> {
  const admin = createAdminClient()
  if (!admin) return null
  const { data } = await admin.from('partner_ledger_entries').select(COLS).eq('id', id).maybeSingle()
  return data ? { ...toEntry(data as Row), receiptPath: (data as Row).receipt_path } : null
}

type Result<T = object> = ({ ok: true } & T) | { ok: false; status: number; error: string }
const NOT_WORKING = 'That did not save. Please try again.'
const CLOSED_TEXT = LOCK_TEXT.closed
/** The database's own refusal (migration 256), in the same plain words. */
const dbLockText = (msg: string | undefined) => (msg?.includes('Imported') ? LOCK_TEXT.imported : msg?.includes('locked') || msg?.includes('closed') ? CLOSED_TEXT : NOT_WORKING)

const audit = (actor: AdminActor, action: string, targetId: string, detail: Record<string, unknown>) =>
  logAdminAction({ actorId: actor.id, actorRole: actor.adminRole, actorEmail: actor.email, action, targetType: 'ledger_entry', targetId, detail })

/** Plain fields for the Audit line — amounts and words, never a receipt. */
const auditFields = (e: EntryInput) => ({ date: e.date, amount: e.amount, kind: e.kind, category: e.category, paidBy: e.paidBy, forParty: e.forParty, detail: e.detail, note: e.note })

function cleanInput(e: EntryInput): EntryInput {
  return { ...e, detail: e.detail.trim(), note: e.note?.trim() ? e.note.trim() : null, category: e.kind === 'expense' ? e.category : null }
}

export async function createEntry(actor: AdminActor, raw: EntryInput): Promise<Result<{ id: string }>> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: NOT_WORKING }
  const input = cleanInput(raw)
  const { categories, closedYears } = await loadLedger()
  const problem = entryProblem(input, new Set(categories), closedYears)
  if (problem) return { ok: false, status: 400, error: problem }
  const { data, error } = await admin
    .from('partner_ledger_entries')
    .insert({
      entry_date: input.date,
      amount_pkr: input.amount,
      kind: input.kind,
      category: input.category,
      paid_by: input.paidBy,
      for_party: input.forParty,
      detail: input.detail,
      note: input.note,
      created_by: actor.id,
      updated_by: actor.id,
    })
    .select('id')
    .single()
  if (error || !data) return { ok: false, status: 400, error: dbLockText(error?.message) }
  await audit(actor, 'ledger.add', data.id as string, { entry: auditFields(input) })
  return { ok: true, id: data.id as string }
}

export async function updateEntry(actor: AdminActor, id: string, raw: EntryInput): Promise<Result> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: NOT_WORKING }
  const before = await loadEntry(id)
  if (!before) return { ok: false, status: 404, error: 'That entry was not found.' }
  const { categories, closedYears } = await loadLedger()
  const lock = entryLock(before, closedYears)
  if (lock) return { ok: false, status: 403, error: LOCK_TEXT[lock] }
  if (before.voidedAt) return { ok: false, status: 409, error: 'A voided entry cannot be changed.' }
  const input = cleanInput(raw)
  const problem = entryProblem(input, new Set(categories), closedYears)
  if (problem) return { ok: false, status: 400, error: problem }
  const changes = entryChanges(toInput(before), input)
  if (Object.keys(changes).length === 0) return { ok: true }
  const { error } = await admin
    .from('partner_ledger_entries')
    .update({
      entry_date: input.date,
      month_only: false,
      amount_pkr: input.amount,
      kind: input.kind,
      category: input.category,
      paid_by: input.paidBy,
      for_party: input.forParty,
      detail: input.detail,
      note: input.note,
      updated_by: actor.id,
    })
    .eq('id', id)
  if (error) return { ok: false, status: 400, error: dbLockText(error.message) }
  await audit(actor, 'ledger.edit', id, { changes })
  return { ok: true }
}

export async function voidEntry(actor: AdminActor, id: string, reason: string): Promise<Result> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: NOT_WORKING }
  const r = reason.trim()
  if (r.length < 3 || r.length > 600) return { ok: false, status: 400, error: 'Write why this entry is voided (3 to 600 characters).' }
  const before = await loadEntry(id)
  if (!before) return { ok: false, status: 404, error: 'That entry was not found.' }
  const lock = entryLock(before, (await loadLedger()).closedYears)
  if (lock) return { ok: false, status: 403, error: LOCK_TEXT[lock] }
  if (before.voidedAt) return { ok: false, status: 409, error: 'This entry is already voided.' }
  const { error } = await admin
    .from('partner_ledger_entries')
    .update({ voided_at: new Date().toISOString(), voided_by: actor.id, void_reason: r, updated_by: actor.id })
    .eq('id', id)
  if (error) return { ok: false, status: 400, error: dbLockText(error.message) }
  await audit(actor, 'ledger.void', id, { entry: auditFields(toInput(before)), reason: r })
  return { ok: true }
}

export async function addCategory(actor: AdminActor, name: string): Promise<Result> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: NOT_WORKING }
  const n = name.trim().replace(/\s+/g, ' ')
  if (n.length < 1 || n.length > 40) return { ok: false, status: 400, error: 'A category name is 1 to 40 characters.' }
  const { categories } = await loadLedger()
  if (categories.some((c) => c.toLowerCase() === n.toLowerCase())) return { ok: false, status: 409, error: 'That category is already on the list.' }
  const { error } = await admin.from('partner_ledger_categories').insert({ name: n, sort: 500, created_by: actor.id })
  if (error) return { ok: false, status: 400, error: NOT_WORKING }
  await logAdminAction({ actorId: actor.id, actorRole: actor.adminRole, actorEmail: actor.email, action: 'ledger.category_add', targetType: 'ledger_category', targetId: n, detail: { name: n } })
  return { ok: true }
}

/** "Counts as infrastructure" (PR-34): the Owner ticks or unticks one
 *  category. Stored true/false (NULL was the code default); audited
 *  ledger.category_infrastructure, from → to. No entry is touched. */
export async function setCategoryInfra(actor: AdminActor, name: string, on: boolean): Promise<Result> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: NOT_WORKING }
  const { categoryRows } = await loadLedger()
  const row = categoryRows.find((c) => c.name === name)
  if (!row) return { ok: false, status: 404, error: 'That category was not found.' }
  if (row.infrastructure === on) return { ok: true }
  const { error } = await admin
    .from('partner_ledger_categories')
    .update({ infrastructure: on, infrastructure_updated_at: new Date().toISOString(), infrastructure_updated_by: actor.id })
    .eq('name', name)
  if (error) return { ok: false, status: 400, error: NOT_WORKING }
  await logAdminAction({
    actorId: actor.id,
    actorRole: actor.adminRole,
    actorEmail: actor.email,
    action: 'ledger.category_infrastructure',
    targetType: 'ledger_category',
    targetId: name,
    detail: { category: name, changes: { infrastructure: { from: row.infrastructure, to: on } } },
  })
  return { ok: true }
}

export async function saveSettings(actor: AdminActor, next: LedgerSettings): Promise<Result> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: NOT_WORKING }
  const problem = settingsProblem(next)
  if (problem) return { ok: false, status: 400, error: problem }
  const { settings: before } = await loadLedger()
  const { error } = await admin
    .from('partner_ledger_settings')
    .upsert({ id: true, split_on: next.splitOn, alee_pct: next.aleePct, mohsin_pct: next.mohsinPct, deduct_due: next.deductDue, updated_at: new Date().toISOString(), updated_by: actor.id })
  if (error) return { ok: false, status: 400, error: NOT_WORKING }
  const changes: Record<string, { from: unknown; to: unknown }> = {}
  for (const k of ['splitOn', 'aleePct', 'mohsinPct', 'deductDue'] as const) if (before[k] !== next[k]) changes[k] = { from: before[k], to: next[k] }
  if (Object.keys(changes).length) {
    await logAdminAction({ actorId: actor.id, actorRole: actor.adminRole, actorEmail: actor.email, action: 'ledger.settings', targetType: 'ledger_settings', targetId: 'partner_ledger_settings', detail: { changes } })
  }
  return { ok: true }
}

/** Attach (or replace) an entry's receipt. A new object name every time, the
 *  old file stays in the bucket (nothing is deleted). Image or PDF, ≤ 4 MB. */
export async function attachReceipt(actor: AdminActor, id: string, file: File): Promise<Result> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: NOT_WORKING }
  const problem = receiptFileProblem({ type: file.type, size: file.size })
  if (problem) return { ok: false, status: 400, error: 'The receipt must be a JPG, PNG or WebP image, or a PDF, up to 4 MB.' }
  const before = await loadEntry(id)
  if (!before) return { ok: false, status: 404, error: 'That entry was not found.' }
  const lock = entryLock(before, (await loadLedger()).closedYears)
  if (lock) return { ok: false, status: 403, error: LOCK_TEXT[lock] }
  if (before.voidedAt) return { ok: false, status: 409, error: 'A voided entry cannot be changed.' }
  const path = `${id}/${Date.now()}-${crypto.randomUUID()}.${RECEIPT_TYPES[file.type]}`
  const { error: upErr } = await admin.storage.from(LEDGER_BUCKET).upload(path, new Uint8Array(await file.arrayBuffer()), { contentType: file.type, upsert: false })
  if (upErr) return { ok: false, status: 500, error: NOT_WORKING }
  const { error } = await admin.from('partner_ledger_entries').update({ receipt_path: path, receipt_type: file.type, updated_by: actor.id }).eq('id', id)
  if (error) return { ok: false, status: 400, error: NOT_WORKING }
  await audit(actor, 'ledger.receipt', id, { receipt: before.receiptPath ? 'replaced' : 'attached' })
  return { ok: true }
}

/** The receipt's bytes for the Owner-only route; null when there is none. */
export async function readReceipt(id: string): Promise<{ body: Blob; type: string } | null> {
  const admin = createAdminClient()
  if (!admin) return null
  const { data } = await admin.from('partner_ledger_entries').select('receipt_path, receipt_type').eq('id', id).maybeSingle()
  if (!data?.receipt_path) return null
  const { data: blob } = await admin.storage.from(LEDGER_BUCKET).download(data.receipt_path as string)
  return blob ? { body: blob, type: (data.receipt_type as string | null) ?? 'application/octet-stream' } : null
}

/** "Close <year>" (PR-33): locks the whole year — form, API and database
 *  (migration 256 refuses any later insert, change or void dated in it). Only
 *  the next year in order, once it has begun; never reopened. Audited
 *  ledger.close_year. */
export async function closeYear(actor: AdminActor, year: number, todayDay: string): Promise<Result> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: NOT_WORKING }
  const { closedYears, entries } = await loadLedger()
  const problem = closeYearProblem(year, closedYears, todayDay)
  if (problem) return { ok: false, status: 409, error: problem }
  const { error } = await admin.from('partner_ledger_closed_years').insert({ year, closed_by: actor.id })
  if (error) return { ok: false, status: 409, error: error.message.includes('order') ? `Years close in order. Reload the page and try again.` : NOT_WORKING }
  const inYear = entries.filter((e) => e.date.startsWith(`${year}-`))
  await logAdminAction({
    actorId: actor.id,
    actorRole: actor.adminRole,
    actorEmail: actor.email,
    action: 'ledger.close_year',
    targetType: 'ledger_year',
    targetId: String(year),
    detail: { year, entries: inYear.length, voided: inYear.filter((e) => e.voidedAt).length },
  })
  return { ok: true }
}
