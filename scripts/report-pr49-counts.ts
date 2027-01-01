/**
 * scripts/report-pr49-counts.ts — READ-ONLY. PR-49 counts from production.
 *
 * A refused call save was never logged (the route answered 409 with no audit
 * line), so the failures themselves cannot be counted. This reports what can:
 *   • tutors who signed up from 1 Jan 2027 00:00 PKT (the document-period
 *     group) and were hit by the bug: unpaid, no CNIC number on file — the
 *     card's stage and the server's disagreed, so every Call "Yes, talked",
 *     WhatsApp, voice note and email follow-up save was refused;
 *   • saves that DID go through since PR-48 went live (calls that reached
 *     them, call attempts — attempts never had the stage check), and how many
 *     of them were on the affected tutors.
 * Counts only — no name, phone, email or CNIC is read or printed.
 *   npx tsx --env-file=.env.local scripts/report-pr49-counts.ts
 */
// @ts-expect-error pg ships no bundled types
import pg from 'pg'
import { DOC_PERIOD_COHORT_START } from '../lib/docPeriodCore'

/** PR-48 (cbe8abc6) committed 31 Dec 2026 23:03 PKT and pushed straight after. */
const PR48_LIVE = '2026-12-31T18:03:00.000Z'

async function main() {
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } })
  await c.connect()
  await c.query('set default_transaction_read_only = on')
  const q = async (sql: string, params: unknown[] = []) => Number((await c.query(sql, params)).rows[0]?.n ?? 0)

  const affected = `select p.id from profiles p left join tutor_profiles tp on tp.id = p.id
     where p.role = 'tutor' and p.created_at >= $1 and tp.verified_fee_paid_at is null
       and coalesce(btrim(p.cnic_number), '') = '' and p.erased_at is null`
  const cohort = await q(`select count(*) n from profiles where role = 'tutor' and created_at >= $1`, [DOC_PERIOD_COHORT_START])
  const hit = await q(`select count(*) n from (${affected}) a`, [DOC_PERIOD_COHORT_START])
  const callsSaved = await q(`select count(*) n from member_follow_ups where channel = 'call' and created_at >= $1`, [PR48_LIVE])
  const followUpsSaved = await q(`select count(*) n from member_follow_ups where source = 'unpaid' and created_at >= $1`, [PR48_LIVE])
  const onAffected = await q(
    `select count(*) n from member_follow_ups where source = 'unpaid' and created_at >= $2 and member_id in (${affected})`,
    [DOC_PERIOD_COHORT_START, PR48_LIVE],
  )
  const attempts = await q(`select count(*) n from tutor_contact_logs where created_at >= $1`, [PR48_LIVE])
  const attemptsOnAffected = await q(`select count(*) n from tutor_contact_logs where created_at >= $2 and tutor_id in (${affected})`, [
    DOC_PERIOD_COHORT_START,
    PR48_LIVE,
  ])
  await c.end()

  console.log('PR-49 read-only counts (production)')
  console.log(`  Failed call saves since PR-48: not logged (the refusal wrote nothing) — cannot be counted.`)
  console.log(`  Tutors signed up since 1 Jan 2027 00:00 PKT: ${cohort}`)
  console.log(`    of them hit by the bug (unpaid, no CNIC number): ${hit}`)
  console.log(`  Saved since PR-48 went live: ${followUpsSaved} People follow-ups (${callsSaved} calls that reached them), ${attempts} call attempts`)
  console.log(`    on the affected tutors: ${onAffected} follow-ups, ${attemptsOnAffected} call attempts (attempts were never blocked)`)
}

main().catch((e) => {
  console.error('report failed:', e instanceof Error ? e.message : 'unknown error')
  process.exit(1)
})
