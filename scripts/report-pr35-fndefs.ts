/**
 * scripts/report-pr35-fndefs.ts — READ-ONLY. Prints the lines of the ranking /
 * listing functions that carry the Verified rule, so migration 258 patches the
 * live bodies exactly (PR-35).
 *   npx tsx --env-file=.env.local scripts/report-pr35-fndefs.ts [--full=<fn>]
 */
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

const FNS = [
  'public.refresh_tutor_rank_cache(uuid[])',
  'public.rank_tutors_live(integer,text,text,text,text,integer,integer,text,integer,integer,date,integer,integer,numeric,text,integer,integer[])',
  'public.listed_tutor_slugs()',
]

async function main() {
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 60000 })
  await c.connect()
  try {
    await c.query('set default_transaction_read_only = on')
    const full = process.argv.find((a) => a.startsWith('--full='))?.slice(7)
    for (const fn of FNS) {
      const def = (await c.query('select pg_get_functiondef($1::regprocedure) d', [fn])).rows[0].d as string
      if (full && fn.includes(full)) {
        console.log(def)
        continue
      }
      console.log(`== ${fn} (${def.length} chars)`)
      def.split('\n').forEach((l, i) => {
        if (/verified|cnic|photo_|fee_paid|PR-23/i.test(l)) console.log(`${i + 1}: ${l}`)
      })
    }
  } finally {
    await c.end()
  }
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
