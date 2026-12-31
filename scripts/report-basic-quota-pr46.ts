/**
 * scripts/report-basic-quota-pr46.ts — READ-ONLY. PR-46 Part A: how the old
 * monthly reset touched Basic tutors. Counts only — no name, phone, email or
 * amount is printed.
 *   npx tsx --env-file=.env.local scripts/report-basic-quota-pr46.ts
 */
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

async function main() {
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } })
  await c.connect()
  await c.query('set default_transaction_read_only = on')
  const q = async (label: string, sql: string) => {
    const { rows } = await c.query(sql)
    console.log(label, JSON.stringify(rows))
  }
  await q('period keys:', `select period, count(*)::int n, sum(jobs_applied)::int used from usage_counters group by 1 order by 1`)
  await q('paid tutor subs ever:', `select plan_code, status, source, count(*)::int n from subscriptions where plan_code in ('premium','featured') group by 1,2,3 order by 1,2,3`)
  await q('tutors with an active paid plan now:', `select count(distinct user_id)::int n from subscriptions where plan_code in ('premium','featured') and status='active' and expires_at > now()`)
  // Basic tutors now = fee paid, no active premium/featured.
  const basic = `
    with basic as (
      select tp.id from tutor_profiles tp join profiles p on p.id = tp.id
      where tp.verified_fee_paid_at is not null and p.role = 'tutor'
        and not exists (select 1 from subscriptions s where s.user_id = tp.id and s.plan_code in ('premium','featured') and s.status='active' and s.expires_at > now())
    ),
    ever_paid as (select distinct user_id from subscriptions where plan_code in ('premium','featured')),
    use as (
      select b.id, count(*) filter (where uc.jobs_applied > 0)::int months_used,
        coalesce(sum(uc.jobs_applied) filter (where uc.period ~ '^\\d{4}-\\d{2}$'), 0)::int total,
        bool_or(uc.jobs_applied > 0 and uc.period < to_char(now() at time zone 'utc','YYYY-MM')) used_past_month,
        bool_or(uc.jobs_applied >= 10 and uc.period < to_char(now() at time zone 'utc','YYYY-MM')) hit_cap_past_month
      from basic b left join usage_counters uc on uc.user_id = b.id
      group by b.id
    )
    select count(*)::int basic_tutors,
      count(*) filter (where used_past_month)::int reset_at_least_once,
      count(*) filter (where months_used >= 2)::int used_in_2plus_months,
      count(*) filter (where hit_cap_past_month)::int hit_cap_then_reset,
      count(*) filter (where total > 10)::int over_10_total,
      count(*) filter (where total >= 10)::int at_limit_corrected,
      count(*) filter (where id in (select user_id from ever_paid))::int had_paid_plan_before
    from use`
  await q('basic:', basic)
  await q('spend rows:', `select (select count(*) from tuition_access)::int tuition_access, (select min(created_at) from tuition_access) first_access, (select count(*) from contact_reveals where parent_id is not null)::int parent_reveals`)
  await c.end()
}

main().catch((e) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
