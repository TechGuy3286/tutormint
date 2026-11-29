/**
 * scripts/apply-migration-249.ts — applies supabase/migrations/249_pr24_main_subject.sql.
 * One transaction; without --apply it rolls back. Proves (inside a savepoint,
 * always rolled back): anon reads tutor_main_subjects but cannot write it; the
 * service role writes it; tutor_main_subject_label() prefers the stored main
 * subject and falls back to the old rule; the migration re-runs cleanly.
 * Counts / yes-no only — nothing personal is printed.
 *   npx tsx --env-file=.env.local scripts/apply-migration-249.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/249_pr24_main_subject.sql', 'utf8')
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 120000 })
  await c.connect()
  await c.query('begin')
  try {
    await c.query(`set local lock_timeout = '10s'`)
    await c.query(sql)
    await c.query(sql) // re-runnable

    // A real tutor with 2+ subjects (no personal field read).
    const t = (await c.query(`select tutor_id, min(master_id) a, max(master_id) b from tutor_subjects group by tutor_id having count(distinct master_id) >= 2 limit 1`)).rows[0]
    assert.ok(t, 'a tutor with two subjects')
    await c.query('savepoint p')
    const before = (await c.query(`select public.tutor_main_subject_label($1) l`, [t.tutor_id])).rows[0].l
    await c.query(`insert into tutor_main_subjects (tutor_id, master_id, source) values ($1, $2, 'about')`, [t.tutor_id, t.b])
    const want = (await c.query(`select coalesce(s.name, l.name) n from taxonomy_master m left join taxonomy_subjects s on s.slug = m.subject_slug left join taxonomy_levels l on l.slug = m.level_slug where m.id = $1`, [t.b])).rows[0].n
    const after = (await c.query(`select public.tutor_main_subject_label($1) l`, [t.tutor_id])).rows[0].l
    assert.equal(after, want, 'label = the stored main subject')
    assert.ok(before, 'old rule still answers without a stored row')

    for (const role of ['anon', 'authenticated']) {
      await c.query('savepoint g')
      await c.query(`set local role ${role}`)
      const n = (await c.query(`select count(*) n from tutor_main_subjects`)).rows[0].n
      assert.ok(Number(n) >= 1, `${role} reads`)
      let refused = false
      try {
        await c.query(`update tutor_main_subjects set source = 'hand' where tutor_id = $1`, [t.tutor_id])
        refused = false
        const changed = (await c.query(`select count(*) n from tutor_main_subjects where tutor_id = $1 and source = 'hand'`, [t.tutor_id])).rows[0].n
        refused = Number(changed) === 0
      } catch {
        refused = true
      }
      await c.query('rollback to savepoint g')
      assert.ok(refused, `${role} cannot write`)
    }
    await c.query('rollback to savepoint p')
    console.log('tutor_main_subjects: public read, service-role write · tutor_main_subject_label prefers the stored main subject')

    if (apply) {
      await c.query('commit')
      console.log('✓ migration 249 APPLIED')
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
