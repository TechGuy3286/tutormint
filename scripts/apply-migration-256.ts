/**
 * scripts/apply-migration-256.ts — applies supabase/migrations/256_pr33_ledger_close_year.sql.
 * One transaction; without --apply it rolls back. Writes NO audit line (PR-32's
 * probe line is not repeated): every probe runs in a savepoint that is rolled
 * back, and after a dry run the script re-reads production in a fresh,
 * read-only session and fails unless nothing changed — the entry count, the
 * closed-years table absent, the ledger audit-line count the same.
 *
 * Proves inside the transaction: re-runs cleanly (the 4 December rows once);
 * the 37 imported rows give the PR-33 figures (scripts/ledgerCheckCore); an
 * imported row can never be edited or voided; a 2025 insert is refused; a new
 * 2026 entry can be added, edited and voided while 2026 is open; after closing
 * 2026 a 2026 insert, edit or move is refused, the close cannot be undone
 * (update / delete refused) and years close in order; RLS: Owner-only read of
 * the closed years, no write privilege for anon / authenticated.
 *   npx tsx --env-file=.env.local scripts/apply-migration-256.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

import { checkLedger } from './ledgerCheckCore'
import type { LedgerEntry } from '../lib/ledgerCore'

const conn = () => new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 120000 })

async function snapshot() {
  const c = conn()
  await c.connect()
  try {
    await c.query('set default_transaction_read_only = on')
    const r = (
      await c.query(`select
        (select count(*) from partner_ledger_entries)::int entries,
        (select count(*) from partner_ledger_entries where seed_key is not null)::int imported,
        to_regclass('public.partner_ledger_closed_years') is not null has_closed,
        (select count(*) from admin_audit_log where action like 'ledger.%')::int ledger_audit,
        (select count(*) from information_schema.columns where table_name = 'partner_ledger_settings' and column_name = 'deduct_due')::int has_due_col`)
    ).rows[0]
    return r as { entries: number; imported: number; has_closed: boolean; ledger_audit: number; has_due_col: number }
  } finally {
    await c.end()
  }
}

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/256_pr33_ledger_close_year.sql', 'utf8')
  const before = await snapshot()
  console.log(`before: entries ${before.entries} (imported ${before.imported}), closed-years table ${before.has_closed ? 'present' : 'absent'}, ledger audit lines ${before.ledger_audit}`)

  const c = conn()
  await c.connect()
  await c.query('begin')
  try {
    await c.query(`set local lock_timeout = '10s'`)
    const one = async (q: string, p: unknown[] = []) => (await c.query(q, p)).rows[0]
    const refused = async (name: string, q: string, p: unknown[] = []) => {
      await c.query('savepoint t')
      let threw = false
      try {
        await c.query(q, p)
      } catch {
        threw = true
      }
      await c.query('rollback to savepoint t')
      assert.equal(threw, true, `${name} must be refused`)
      console.log(`refused: ${name}`)
    }

    await c.query(sql)
    await c.query(sql) // re-runnable: nothing doubles
    const n = await one(`select count(*)::int n, count(*) filter (where seed_key is not null)::int imported, count(*) filter (where seed_key between '2026-34' and '2026-37')::int dec from partner_ledger_entries`)
    console.log(`entries: ${n.n} (imported ${n.imported}, December rows ${n.dec})`)
    assert.equal(n.imported, 37)
    assert.equal(n.dec, 4)

    const rows = (await c.query(`select id, entry_date::text d, month_only, amount_pkr, kind, category, paid_by, for_party, detail, seed_key, voided_at, void_reason, created_at from partner_ledger_entries`)).rows
    const entries: LedgerEntry[] = rows.map((r: Record<string, unknown>) => ({
      id: String(r.id),
      date: String(r.d),
      monthOnly: !!r.month_only,
      amount: Number(r.amount_pkr),
      kind: r.kind as LedgerEntry['kind'],
      category: (r.category as string | null) ?? null,
      paidBy: r.paid_by as LedgerEntry['paidBy'],
      forParty: (r.for_party as LedgerEntry['forParty']) ?? null,
      detail: String(r.detail),
      note: null,
      hasReceipt: false,
      imported: !!r.seed_key,
      voidedAt: r.voided_at ? String(r.voided_at) : null,
      voidReason: (r.void_reason as string | null) ?? null,
      createdAt: new Date(r.created_at as string).toISOString(),
    }))
    const chk = checkLedger(entries, '2026-12-18')
    for (const l of chk.lines) console.log(l)
    assert.equal(chk.failed, 0, 'the PR-33 figures')

    const s = await one(`select deduct_due from partner_ledger_settings`)
    assert.equal(s.deduct_due, false)
    console.log('setting: deduct_due copied (off)')

    const imp = (await one(`select id from partner_ledger_entries where seed_key = '2026-37'`)).id
    const old = (await one(`select id from partner_ledger_entries where seed_key = '2026-01'`)).id
    await refused('an edit to an imported December entry', `update partner_ledger_entries set amount_pkr = amount_pkr + 1 where id = $1`, [imp])
    await refused('voiding an imported December entry', `update partner_ledger_entries set voided_at = now(), void_reason = 'test' where id = $1`, [imp])
    await refused('an edit to an imported PR-32 entry', `update partner_ledger_entries set detail = 'x' where id = $1`, [old])
    await refused('a 2025-dated insert', `insert into partner_ledger_entries (entry_date, amount_pkr, kind, category, paid_by, detail) values ('2025-12-31', 100, 'expense', 'Other', 'alee', 'x')`)
    await refused('deleting an entry', `delete from partner_ledger_entries where id = $1`, [imp])
    await refused('closing 2027 before 2026', `insert into partner_ledger_closed_years (year) values (2027)`)

    // While 2026 is open, then after closing it — all inside one savepoint, rolled back.
    await c.query('savepoint yearClose')
    const ins = await one(`insert into partner_ledger_entries (entry_date, amount_pkr, kind, category, paid_by, detail) values ('2026-12-20', 100, 'expense', 'Other', 'alee', 'dry-run row') returning id`)
    await c.query(`update partner_ledger_entries set amount_pkr = 150 where id = $1`, [ins.id])
    const ins2 = await one(`insert into partner_ledger_entries (entry_date, amount_pkr, kind, category, paid_by, detail) values ('2026-12-21', 100, 'expense', 'Other', 'alee', 'dry-run row 2') returning id`)
    await c.query(`update partner_ledger_entries set voided_at = now(), void_reason = 'dry run' where id = $1`, [ins2.id])
    console.log('accepted while 2026 is open: a December 2026 entry added, edited and voided')
    await c.query(`insert into partner_ledger_closed_years (year) values (2026)`)
    await refused('a 2026 insert after closing 2026', `insert into partner_ledger_entries (entry_date, amount_pkr, kind, category, paid_by, detail) values ('2026-12-22', 100, 'expense', 'Other', 'alee', 'x')`)
    await refused('an edit to a 2026 entry after closing 2026', `update partner_ledger_entries set amount_pkr = 200 where id = $1`, [ins.id])
    await refused('a void of a 2026 entry after closing 2026', `update partner_ledger_entries set voided_at = now(), void_reason = 'late' where id = $1`, [ins.id])
    const ins27 = await one(`insert into partner_ledger_entries (entry_date, amount_pkr, kind, category, paid_by, detail) values ('2027-01-02', 100, 'expense', 'Other', 'alee', 'dry-run row 2027') returning id`)
    await refused('moving a 2027 entry into closed 2026', `update partner_ledger_entries set entry_date = '2026-12-31' where id = $1`, [ins27.id])
    await refused('reopening 2026 (update)', `update partner_ledger_closed_years set year = 2026 where year = 2026`)
    await refused('reopening 2026 (delete)', `delete from partner_ledger_closed_years where year = 2026`)
    await refused('closing 2028 before 2027', `insert into partner_ledger_closed_years (year) values (2028)`)
    await c.query(`insert into partner_ledger_closed_years (year) values (2027)`)
    console.log('accepted: closing 2027 right after 2026 (in order)')
    await c.query('rollback to savepoint yearClose')
    const left = await one(`select (select count(*) from partner_ledger_closed_years)::int y, (select count(*) from partner_ledger_entries where detail like 'dry-run row%')::int e`)
    assert.deepEqual([left.y, left.e], [0, 0])
    console.log('year-close probe rolled back: 0 closed years, 0 probe entries')

    const t = 'partner_ledger_closed_years'
    const r = await one(`select relrowsecurity rls from pg_class where oid = $1::regclass`, [`public.${t}`])
    assert.equal(r.rls, true)
    for (const role of ['anon', 'authenticated']) {
      for (const priv of ['INSERT', 'UPDATE', 'DELETE']) {
        const p = await one(`select has_table_privilege($1, $2, $3) ok`, [role, `public.${t}`, priv])
        assert.equal(p.ok, false, `${role} ${priv}`)
      }
    }
    console.log('closed years: RLS on; anon / authenticated: no insert, update or delete')

    // As every other staff account: nothing; as the Owner: readable (a closed
    // row is written inside the savepoint so "0 rows" is a real test).
    await c.query('savepoint probe')
    await c.query(`insert into partner_ledger_closed_years (year) values (2026)`)
    const staff = (await c.query(`select id, admin_role from profiles where role = 'admin' and admin_role is not null and admin_role <> 'owner'`)).rows as { id: string; admin_role: string }[]
    for (const st of staff) {
      await c.query('savepoint asStaff')
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: st.id, role: 'authenticated' })])
      await c.query('set local role authenticated')
      const seen = await one(`select (select count(*) from partner_ledger_closed_years)::int y, (select count(*) from partner_ledger_entries)::int e`)
      await c.query('rollback to savepoint asStaff')
      assert.deepEqual([seen.y, seen.e], [0, 0], st.admin_role)
    }
    console.log(`as ${staff.length} other staff accounts: 0 closed years, 0 entries`)
    const owner = await one(`select id from profiles where admin_role = 'owner' limit 1`)
    await c.query('savepoint asOwner')
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: owner.id, role: 'authenticated' })])
    await c.query('set local role authenticated')
    const ownerSeen = await one(`select (select count(*) from partner_ledger_closed_years)::int y, (select count(*) from partner_ledger_entries where seed_key is not null)::int e`)
    await c.query('rollback to savepoint asOwner')
    await c.query('rollback to savepoint probe')
    assert.deepEqual([ownerSeen.y, ownerSeen.e], [1, 37])
    console.log('as the Owner: the closed year and 37 imported entries readable')

    if (apply) {
      await c.query('commit')
      console.log('APPLIED')
    } else {
      await c.query('rollback')
      console.log('dry run — rolled back')
    }
  } catch (e) {
    await c.query('rollback').catch(() => {})
    throw e
  } finally {
    await c.end()
  }

  const after = await snapshot()
  console.log(`after: entries ${after.entries} (imported ${after.imported}), closed-years table ${after.has_closed ? 'present' : 'absent'}, ledger audit lines ${after.ledger_audit}`)
  assert.equal(after.ledger_audit, before.ledger_audit, 'no ledger audit line written')
  if (apply) {
    assert.equal(after.imported, 37)
    assert.equal(after.has_closed, true)
    assert.equal(after.has_due_col, 1)
  } else {
    assert.deepEqual(after, before, 'the dry run left production untouched')
    console.log('dry run left production untouched (entries, tables, columns, ledger audit lines)')
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
