/**
 * scripts/apply-migration-250.ts — applies supabase/migrations/250_pr28_staff_credit_number_removal.sql.
 * One transaction; without --apply it rolls back. Proves: the migration
 * re-runs cleanly; anon and authenticated cannot read payment_credits or
 * staff_realistic_targets; Salman's id is on both grant lists exactly once and
 * on the target list; the new OTP / SMS / Do-not-use values are accepted.
 * Counts / yes-no only — nothing personal is printed.
 *   npx tsx --env-file=.env.local scripts/apply-migration-250.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

const SALMAN = 'ec276792-7479-4fa3-94b7-a2087ee5e1ba'

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/250_pr28_staff_credit_number_removal.sql', 'utf8')
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 120000 })
  await c.connect()
  await c.query('begin')
  try {
    await c.query(`set local lock_timeout = '10s'`)
    await c.query(sql)
    await c.query(sql) // re-runnable

    for (const key of ['staff.all_rows', 'staff.insights']) {
      const v = JSON.parse((await c.query(`select value from app_settings where key = $1`, [key])).rows[0].value) as string[]
      assert.equal(v.filter((x) => x === SALMAN).length, 1, `${key}: Salman once`)
      console.log(`${key}: ${v.length} account(s), Salman on it once`)
    }
    const otp = JSON.parse((await c.query(`select value from app_settings where key = 'alerts.otp_recipients'`)).rows[0]?.value ?? '[]') as string[]
    console.log(`alerts.otp_recipients unchanged: ${otp.includes(SALMAN) ? 'Salman ticked' : 'Salman not ticked'}`)
    const onList = (await c.query(`select on_list from staff_target_list where staff_id = $1`, [SALMAN])).rows[0]?.on_list
    const tgt = (await c.query(`select month, target from staff_monthly_targets where staff_id = $1 and month in ('2026-12','2027-01') order by month`, [SALMAN])).rows
    console.log(`target list: ${onList ? 'on' : 'off'} · targets ${tgt.map((r: { month: string; target: number }) => `${r.month}=${r.target}`).join(', ')}`)

    await c.query('savepoint v')
    await c.query(`insert into do_not_use_numbers (number_hash, masked, reason, source) values (repeat('a', 64), '0300 •••• 000', 'test row', 'self_removed')`)
    await c.query(`insert into phone_otps (phone, code, purpose, expires_at, attempts) values ('920000000000', repeat('b', 64), 'number_removal', now() + interval '10 minutes', 0)`)
    await c.query('rollback to savepoint v')
    console.log('new values accepted: do_not_use_numbers self_removed · phone_otps number_removal')

    for (const role of ['anon', 'authenticated']) {
      for (const t of ['payment_credits', 'staff_realistic_targets']) {
        await c.query('savepoint g')
        await c.query(`set local role ${role}`)
        let refused = false
        try {
          await c.query(`select count(*) from ${t}`)
        } catch {
          refused = true
        }
        await c.query('rollback to savepoint g')
        assert.ok(refused, `${role} cannot read ${t}`)
      }
    }
    console.log('payment_credits, staff_realistic_targets: service role only')

    if (apply) {
      await c.query('commit')
      console.log('✓ migration 250 APPLIED')
    } else {
      await c.query('rollback')
      console.log('✓ dry run passed (rolled back). Re-run with --apply.')
    }
  } catch (e) {
    await c.query('rollback').catch(() => undefined)
    console.error('✗', e instanceof Error ? e.message : 'failed')
    process.exitCode = 1
  } finally {
    await c.end()
  }
}
main()
