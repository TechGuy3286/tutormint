/**
 * scripts/apply-migration-255.ts — applies supabase/migrations/255_pr32_partners_ledger.sql.
 * One transaction; without --apply it rolls back. Proves: re-runs cleanly (the
 * 2026 rows are inserted once); the 33 rows give the Owner's 2026 closing
 * figures (scripts/ledgerCheckCore, recomputed from the raw rows); a 2026
 * insert, an edit or void of a 2026 row and any delete are refused by the
 * database; a 2027 row is accepted (inside a savepoint, rolled back); RLS is on
 * with Owner-only reads — the Project Manager's token reads 0 rows and 0
 * ledger audit lines; anon / authenticated hold no write privilege; the
 * receipts bucket is private. Counts / yes-no only.
 *   npx tsx --env-file=.env.local scripts/apply-migration-255.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

import { checkLedger } from './ledgerCheckCore'
import type { LedgerEntry } from '../lib/ledgerCore'

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/255_pr32_partners_ledger.sql', 'utf8')
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 120000 })
  await c.connect()
  await c.query('begin')
  try {
    await c.query(`set local lock_timeout = '10s'`)
    const one = async (q: string, p: unknown[] = []) => (await c.query(q, p)).rows[0]
    const refused = async (name: string, q: string) => {
      await c.query('savepoint t')
      let threw = false
      try {
        await c.query(q)
      } catch {
        threw = true
      }
      await c.query('rollback to savepoint t')
      assert.equal(threw, true, `${name} must be refused`)
      console.log(`refused: ${name}`)
    }

    await c.query(sql)
    await c.query(sql) // re-runnable: nothing doubles
    const n = await one(`select count(*)::int n, count(*) filter (where seed_key is not null)::int seeded from partner_ledger_entries`)
    console.log(`entries: ${n.n} (2026 history rows: ${n.seeded})`)
    assert.equal(n.seeded, 33)

    const rows = (await c.query(`select id, entry_date::text d, month_only, amount_pkr, kind, category, paid_by, for_party, detail, voided_at, void_reason, created_at from partner_ledger_entries`)).rows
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
      voidedAt: r.voided_at ? String(r.voided_at) : null,
      voidReason: (r.void_reason as string | null) ?? null,
      createdAt: new Date(r.created_at as string).toISOString(),
    }))
    const chk = checkLedger(entries, '2026-12-18')
    for (const l of chk.lines) console.log(l)
    assert.equal(chk.failed, 0, 'the 2026 figures')

    const cats = await one(`select count(*)::int n from partner_ledger_categories`)
    assert.ok(cats.n >= 12)
    console.log(`categories: ${cats.n}`)

    const anyId = rows[0].id
    await refused('a 2026-dated insert', `insert into partner_ledger_entries (entry_date, amount_pkr, kind, category, paid_by, detail) values ('2026-12-31', 100, 'expense', 'Other', 'alee', 'x')`)
    await refused('an edit to a 2026 entry', `update partner_ledger_entries set amount_pkr = amount_pkr + 1 where id = '${anyId}'`)
    await refused('voiding a 2026 entry', `update partner_ledger_entries set voided_at = now(), void_reason = 'test' where id = '${anyId}'`)
    await refused('deleting an entry', `delete from partner_ledger_entries where id = '${anyId}'`)
    await refused('deleting a category', `delete from partner_ledger_categories where name = 'Other'`)
    await refused('deleting the setting', `delete from partner_ledger_settings`)
    await refused('a split that does not total 100', `update partner_ledger_settings set alee_pct = 60`)
    await refused('an expense with no category', `insert into partner_ledger_entries (entry_date, amount_pkr, kind, paid_by, detail) values ('2027-01-02', 100, 'expense', 'alee', 'x')`)

    await c.query('savepoint ok2027')
    const ins = await one(`insert into partner_ledger_entries (entry_date, amount_pkr, kind, category, paid_by, detail) values ('2027-01-01', 100, 'expense', 'Other', 'alee', 'dry-run row') returning id`)
    await refused('moving a 2027 entry into 2026', `update partner_ledger_entries set entry_date = '2026-12-31' where id = '${ins.id}'`)
    await c.query(`update partner_ledger_entries set voided_at = now(), void_reason = 'dry run' where id = $1`, [ins.id])
    await refused('changing a voided entry', `update partner_ledger_entries set amount_pkr = 5 where id = '${ins.id}'`)
    await c.query('rollback to savepoint ok2027')
    console.log('accepted: a 2027 entry and its void (rolled back)')

    const s = await one(`select split_on, alee_pct, mohsin_pct, deduct_owed from partner_ledger_settings`)
    assert.deepEqual([s.split_on, s.alee_pct, s.mohsin_pct, s.deduct_owed], [false, 50, 50, false])
    console.log('setting: split off, 50 / 50, deduct-owed off')

    for (const t of ['partner_ledger_entries', 'partner_ledger_categories', 'partner_ledger_settings']) {
      const r = await one(`select relrowsecurity rls from pg_class where oid = $1::regclass`, [`public.${t}`])
      assert.equal(r.rls, true, `${t} RLS`)
      for (const role of ['anon', 'authenticated']) {
        for (const priv of ['INSERT', 'UPDATE', 'DELETE']) {
          const p = await one(`select has_table_privilege($1, $2, $3) ok`, [role, `public.${t}`, priv])
          assert.equal(p.ok, false, `${role} ${priv} ${t}`)
        }
      }
    }
    console.log('RLS on; anon / authenticated: no insert, update or delete')

    const bucket = await one(`select public from storage.buckets where id = 'ledger-receipts'`)
    assert.equal(bucket.public, false)
    console.log('bucket ledger-receipts: private')

    // As EVERY other staff account (Project Manager, Backend Support, Manager,
    // Tuitions staff…): the database shows them nothing. A ledger audit line is
    // written inside the transaction first, so "0 audit lines" is a real test.
    // (inside a savepoint that is always rolled back — never committed).
    await c.query('savepoint auditProbe')
    await c.query(`insert into admin_audit_log (actor_role, action, target_type, target_id, detail) values ('owner', 'ledger.dry_run', 'ledger_entry', 'dry-run', '{}'::jsonb)`)
    const staff = (await c.query(`select id, admin_role from profiles where role = 'admin' and admin_role is not null and admin_role <> 'owner'`)).rows as { id: string; admin_role: string }[]
    for (const st of staff) {
      await c.query('savepoint asStaff')
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: st.id, role: 'authenticated' })])
      await c.query('set local role authenticated')
      const seen = await one(`select (select count(*) from partner_ledger_entries)::int e, (select count(*) from partner_ledger_settings)::int s, (select count(*) from partner_ledger_categories)::int k, (select count(*) from admin_audit_log where action like 'ledger.%')::int a, (select count(*) from admin_audit_log where action not like 'ledger.%' and created_at > now() - interval '1 day')::int other`)
      await c.query('rollback to savepoint asStaff')
      assert.deepEqual([seen.e, seen.s, seen.k, seen.a], [0, 0, 0, 0], st.admin_role)
      console.log(`as a ${st.admin_role} account: 0 entries, 0 settings, 0 categories, 0 ledger audit lines (other audit lines still readable: ${seen.other > 0 ? 'yes' : 'none today'})`)
    }
    const owner = await one(`select id from profiles where admin_role = 'owner' limit 1`)
    await c.query('savepoint asOwner')
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: owner.id, role: 'authenticated' })])
    await c.query('set local role authenticated')
    const ownerSeen = await one(`select (select count(*) from partner_ledger_entries)::int e, (select count(*) from admin_audit_log where action like 'ledger.%')::int a`)
    await c.query('rollback to savepoint asOwner')
    assert.equal(ownerSeen.e, 33)
    assert.ok(ownerSeen.a >= 1)
    await c.query('rollback to savepoint auditProbe')
    console.log(`as the Owner: ${ownerSeen.e} entries, ledger audit lines readable`)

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
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
