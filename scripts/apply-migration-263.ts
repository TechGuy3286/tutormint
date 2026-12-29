/**
 * scripts/apply-migration-263.ts — applies supabase/migrations/263_pr42_tidy_level_names.sql.
 * One transaction; without --apply it rolls back. Changes ONLY taxonomy_levels.name
 * for names with stray spacing (one row today: "FA ( Part I & Part II)").
 * Proves: re-runs cleanly; only the expected names changed; slugs, row count,
 * legacy flags and taxonomy_master are unchanged.
 *   npx tsx --env-file=.env.local scripts/apply-migration-263.ts [--apply]
 */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'
import { tidyTitleSpacing } from '../lib/cleanTitle'

const conn = () => new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 120000 })

type Row = { slug: string; name: string; legacy: boolean | null; category_slug: string }

async function main() {
  const apply = process.argv.includes('--apply')
  const sql = readFileSync('supabase/migrations/263_pr42_tidy_level_names.sql', 'utf8')
  const c = conn()
  await c.connect()
  await c.query('begin')
  try {
    const before = (await c.query('select slug, name, legacy, category_slug from taxonomy_levels order by slug')).rows as Row[]
    const masterBefore = (await c.query(`select md5(string_agg(id::text || category_slug || level_slug || coalesce(subject_slug, ''), ',' order by id)) h from taxonomy_master`)).rows[0].h
    await c.query(sql)
    await c.query(sql)
    console.log('✓ re-runs cleanly')
    const after = (await c.query('select slug, name, legacy, category_slug from taxonomy_levels order by slug')).rows as Row[]
    assert.equal(after.length, before.length, 'row count unchanged')
    const changed: string[] = []
    for (let i = 0; i < before.length; i++) {
      assert.equal(after[i].slug, before[i].slug)
      assert.equal(after[i].legacy, before[i].legacy)
      assert.equal(after[i].category_slug, before[i].category_slug)
      if (after[i].name !== before[i].name) {
        changed.push(`${before[i].slug}: "${before[i].name}" → "${after[i].name}"`)
        assert.equal(after[i].name, tidyTitleSpacing(before[i].name), 'the same tidy form as the display normaliser')
      }
    }
    for (const r of after) assert.equal(tidyTitleSpacing(r.name), r.name, `tidy now: ${r.slug}`)
    const masterAfter = (await c.query(`select md5(string_agg(id::text || category_slug || level_slug || coalesce(subject_slug, ''), ',' order by id)) h from taxonomy_master`)).rows[0].h
    assert.equal(masterAfter, masterBefore, 'taxonomy_master unchanged')
    console.log(`✓ ${changed.length} level name(s) tidied:\n  ${changed.join('\n  ') || '(none)'}`)
    console.log('✓ slugs, legacy flags, categories and taxonomy_master unchanged')
    if (apply) {
      await c.query('commit')
      console.log('APPLIED')
    } else {
      await c.query('rollback')
      console.log('DRY RUN — rolled back (pass --apply to commit)')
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
