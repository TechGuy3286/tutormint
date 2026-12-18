/**
 * scripts/apply-migration-257.ts — applies supabase/migrations/257_pr34_ledger_infrastructure.sql.
 * One transaction; without --apply it rolls back. Writes NO audit line and NO
 * row: the migration only adds nullable columns (NULL = the code default
 * ticks). After a dry run it re-reads production in a fresh, read-only session
 * and fails unless nothing changed.
 *
 * Proves inside the transaction: re-runs cleanly; every category's new column
 * is NULL (no data written), so the default ticks apply; the 37 imported
 * entries give the PR-34 figures (Monthly infrastructure Dec 26,687 / Nov
 * 37,897 / Oct 1,225, avg 21,936; salaries 20,000 / 25,000 / 0, avg 15,000)
 * and every PR-33 figure (scripts/ledgerCheckCore); a tick can be stored by
 * the service role (in a savepoint, rolled back); the table keeps migration
 * 255's protection — RLS on, no write privilege for anon / authenticated, no
 * row for any other staff account, readable by the Owner.
 *   npx tsx --env-file=.env.local scripts/apply-migration-257.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

import { checkLedger } from './ledgerCheckCore'
import { countsAsInfra, type LedgerEntry } from '../lib/ledgerCore'

const conn = () => new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 120000 })

async function snapshot() {
  const c = conn()
  await c.connect()
  try {
    await c.query('set default_transaction_read_only = on')
    const r = (
      await c.query(`select
        (select count(*) from partner_ledger_entries)::int entries,
        (select count(*) from partner_ledger_categories)::int categories,
        (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'partner_ledger_categories' and column_name like 'infrastructure%')::int infra_cols,
        (select count(*) from admin_audit_log where action like 'ledger.%')::int ledger_audit,
        (select md5(string_agg(name || ':' || sort, ',' order by name)) from partner_ledger_categories) cats_md5`)
    ).rows[0]
    return r as { entries: number; categories: number; infra_cols: number; ledger_audit: number; cats_md5: string }
  } finally {
    await c.end()
  }
}

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/257_pr34_ledger_infrastructure.sql', 'utf8')
  const before = await snapshot()
  console.log(`before: entries ${before.entries}, categories ${before.categories}, infrastructure columns ${before.infra_cols}, ledger audit lines ${before.ledger_audit}`)

  const c = conn()
  await c.connect()
  await c.query('begin')
  try {
    await c.query(`set local lock_timeout = '10s'`)
    const one = async (q: string, p: unknown[] = []) => (await c.query(q, p)).rows[0]

    await c.query(sql)
    await c.query(sql) // re-runnable
    const cols = (await c.query(`select column_name, is_nullable, column_default from information_schema.columns where table_schema = 'public' and table_name = 'partner_ledger_categories' and column_name like 'infrastructure%' order by column_name`)).rows
    assert.equal(cols.length, 3)
    for (const col of cols) {
      assert.equal(col.is_nullable, 'YES', col.column_name)
      assert.equal(col.column_default, null, col.column_name)
    }
    const cats = (await c.query(`select name, infrastructure from partner_ledger_categories order by sort, name`)).rows as { name: string; infrastructure: boolean | null }[]
    assert.ok(cats.every((x) => x.infrastructure === null), 'no row written')
    const ticked = cats.filter((x) => countsAsInfra(x.name, x.infrastructure)).map((x) => x.name)
    console.log(`columns: infrastructure, infrastructure_updated_at, infrastructure_updated_by — nullable, no default; all ${cats.length} categories NULL`)
    console.log(`ticked by default: ${ticked.join(', ')}`)
    console.log(`not ticked: ${cats.filter((x) => !ticked.includes(x.name)).map((x) => x.name).join(', ')}`)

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
    const chk = checkLedger(entries, '2026-12-18', { infraCategories: ticked })
    for (const l of chk.lines) console.log(l)
    assert.equal(chk.failed, 0, 'the PR-33 and PR-34 figures')

    // A tick can be stored by the service role (rolled back).
    await c.query('savepoint tick')
    await c.query(`update partner_ledger_categories set infrastructure = true, infrastructure_updated_at = now() where name = 'Equipment'`)
    const t = await one(`select infrastructure from partner_ledger_categories where name = 'Equipment'`)
    assert.equal(t.infrastructure, true)
    await c.query('rollback to savepoint tick')
    assert.equal((await one(`select infrastructure from partner_ledger_categories where name = 'Equipment'`)).infrastructure, null)
    console.log('a tick can be stored (probe rolled back)')

    const tbl = 'public.partner_ledger_categories'
    assert.equal((await one(`select relrowsecurity rls from pg_class where oid = $1::regclass`, [tbl])).rls, true)
    for (const role of ['anon', 'authenticated']) {
      for (const priv of ['INSERT', 'UPDATE', 'DELETE']) {
        assert.equal((await one(`select has_table_privilege($1, $2, $3) ok`, [role, tbl, priv])).ok, false, `${role} ${priv}`)
      }
      assert.equal((await one(`select has_column_privilege($1, $2, 'infrastructure', 'UPDATE') ok`, [role, tbl])).ok, false, `${role} column update`)
    }
    console.log('categories: RLS on; anon / authenticated: no insert, update or delete (the new column too)')

    const staff = (await c.query(`select id, admin_role from profiles where role = 'admin' and admin_role is not null and admin_role <> 'owner'`)).rows as { id: string; admin_role: string }[]
    for (const st of staff) {
      await c.query('savepoint asStaff')
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: st.id, role: 'authenticated' })])
      await c.query('set local role authenticated')
      const seen = await one(`select count(*)::int n from partner_ledger_categories`)
      await c.query('rollback to savepoint asStaff')
      assert.equal(seen.n, 0, st.admin_role)
    }
    console.log(`as ${staff.length} other staff accounts: 0 categories`)
    const owner = await one(`select id from profiles where admin_role = 'owner' limit 1`)
    await c.query('savepoint asOwner')
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: owner.id, role: 'authenticated' })])
    await c.query('set local role authenticated')
    const ownerSeen = await one(`select count(*)::int n, count(*) filter (where infrastructure is null)::int nulls from partner_ledger_categories`)
    await c.query('rollback to savepoint asOwner')
    assert.equal(ownerSeen.n, cats.length)
    console.log(`as the Owner: ${ownerSeen.n} categories readable (infrastructure NULL on ${ownerSeen.nulls})`)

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
  console.log(`after: entries ${after.entries}, categories ${after.categories}, infrastructure columns ${after.infra_cols}, ledger audit lines ${after.ledger_audit}`)
  assert.equal(after.ledger_audit, before.ledger_audit, 'no ledger audit line written')
  assert.equal(after.entries, before.entries, 'no entry written')
  assert.equal(after.cats_md5, before.cats_md5, 'categories unchanged')
  if (apply) assert.equal(after.infra_cols, 3)
  else {
    assert.deepEqual(after, before, 'the dry run left production untouched')
    console.log('dry run left production untouched (entries, categories, columns, ledger audit lines)')
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
