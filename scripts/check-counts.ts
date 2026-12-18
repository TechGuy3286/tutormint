/**
 * scripts/check-counts.ts — PR-14. READ-ONLY on production: computes, writes nothing.
 *
 * For Today, Yesterday, Last 7 days and This month, works out every shared
 * admin count (lib/countsCore COUNT_DEFS) from EACH screen's own data path —
 * lib/counts itself, the Overview card loaders and the Signup-to-payment
 * funnel, Insights (each day built fresh, then merged as the page merges them,
 * plus its drill-down lists), the daily sign-up funnel, and Paid sign-ups — and
 * fails when any two disagree. The stored copies (Insights days in
 * admin_summary) are compared too but only reported: they are caches the cron
 * refreshes (today every 10 minutes) and may lag by design.
 *
 * PR-19: the Applications page date chips (lib/counts applicationDateCounts)
 * are one more source of "Applications"; and the Older rule (tuitions posted
 * 30+ days ago, Applied 14+ days with no follow-up) is checked across the
 * Applications page, the Overview to-do / Applications badge loaders.
 *
 * PR-22: signed-out PAGE VISITS — Insights' "Page visits (signed out)" (each
 * day built fresh) against the Overview "Daily sign-up funnel" "Public page
 * visits" for Today, Yesterday and the Last 7 days: one counter, one number.
 * (Insights' "Unique visitors" is a different measure — reported only.)
 * PR-28: "Paid" split by conversion credit — Paid, credited to staff + Paid,
 * organic must equal Paid with no paid tutor left uncredited, and the target
 * tracker's per-staff numbers must add up to the credited count.
 * PR-29: each staff member's My day Performance table equals their Team
 * activity tracker card (Today / This week / This month, target, projection).
 * Prints counts only — never a name, phone, email or id.
 *
 *   npm run check:counts
 */
import { createAdminClient } from '@/lib/supabase/admin'
import { withRunMemo } from '@/lib/runMemo'
import { applicationDateCountsFresh, countsFor, creditedPaidByStaff, uncreditedPaidRows } from '@/lib/counts'
import { loadApplicationBoard, newApplicationsItems, overdueApplicationsItems } from '@/lib/applicationTracking'
import { withDue } from '@/lib/applicationsPagingCore'
import { isNewUnseenApplication } from '@/lib/applicationFollowUpCore'
import { COUNT_DEFS, COUNT_KEYS, COUNT_PERIODS, compareSources, countSpan, spanDays, type CountKey, type CountSource } from '@/lib/countsCore'
import { loadOverviewList } from '@/lib/overviewItems'
import { buildInsightsDay, insightMembers, loadInsightsPeriod } from '@/lib/insights'
import { mergePeriod, SHARED_ACTION_COUNT, type ActionKey, type InsightsDay } from '@/lib/insightsCore'
import { loadSignupFunnel } from '@/lib/siteVisits'
import { loadPaidSignupMembers } from '@/lib/paidSignups'
import { loadCreditTracker, loadStaffPerformance } from '@/lib/conversionCredit'
import { monthKeyOf } from '@/lib/staffTargetsCore'
import { loadTargetBoard } from '@/lib/staffTargets'
import { directoryCounts } from '@/lib/peopleDirectory'
import { revenueFor } from '@/lib/counts'
import { loadFinance } from '@/lib/finance'
import { pkDayKey } from '@/lib/datetime'
import { runLedgerCheck } from './check-ledger'

const num = (s: string | undefined) => Number(String(s ?? '').replace(/[^\d]/g, '')) || 0

async function main() {
  const admin = createAdminClient()
  if (!admin) throw new Error('no service client')
  const nowMs = Date.now()
  const now = new Date(nowMs)
  console.log(`check:counts — ${now.toISOString()} (read-only)`)

  let failed = 0
  await withRunMemo(async () => {
    const [tutorsCard, parentsCard, tuitionsCard, paidCard, funnel7, daily, paidMembers, dirCounts, appDates] = await Promise.all([
      loadOverviewList('tutors', { now }),
      loadOverviewList('parents', { now }),
      loadOverviewList('open-tuitions', { now }),
      loadOverviewList('paid-today', { now }),
      loadOverviewList('funnel-signed-up', { now, days: 7 }),
      loadSignupFunnel(nowMs),
      loadPaidSignupMembers(),
      directoryCounts(),
      applicationDateCountsFresh(nowMs),
    ])
    const builtDays = new Map<string, InsightsDay>()
    const dayOf = async (d: string) => {
      if (!builtDays.has(d)) builtDays.set(d, await buildInsightsDay(admin, d, nowMs))
      return builtDays.get(d)!
    }

    // All time: the cards' "Total" bottom line = the People tabs.
    const allTime: CountSource[] = [
      { screen: 'People tabs (all time)', values: { tutor_signups: dirCounts.tutors, parent_signups: dirCounts.parents } },
      { screen: 'Overview card Total', values: { tutor_signups: num(tutorsCard.card?.bottom?.value), parent_signups: num(parentsCard.card?.bottom?.value) } },
    ]
    const allBad = compareSources(allTime)
    console.log(`\nAll time  People tutors ${dirCounts.tutors} / card ${num(tutorsCard.card?.bottom?.value)} · parents ${dirCounts.parents} / card ${num(parentsCard.card?.bottom?.value)}  ${allBad.length ? 'MISMATCH' : 'MATCH'}`)
    failed += allBad.length

    for (const period of COUNT_PERIODS) {
      const span = countSpan(period.key, nowMs)
      const days = spanDays(span)
      const ref = await countsFor(span)
      const fresh = mergePeriod(days[0], days[days.length - 1], await Promise.all(days.map(dayOf)))
      const stored = await loadInsightsPeriod(days[0], days[days.length - 1], { nowMs, buildMissing: 0 })

      const card = (k: 'today' | 'yesterday' | 'last7') => ({
        tutor_signups: num(tutorsCard.card?.[k]),
        parent_signups: num(parentsCard.card?.[k]),
        tuitions_posted: num(tuitionsCard.card?.[k]),
        paid_fee: num(paidCard.card?.[k]),
      })
      const sources: CountSource[] = [{ screen: 'lib/counts', values: ref }]
      if (period.key !== 'month') sources.push({ screen: 'Overview cards', values: card(period.key) })
      else sources.push({ screen: 'Overview Paid "This month"', values: { paid_fee: num(paidCard.card?.bottom?.value) } })
      if (period.key === 'last7') sources.push({ screen: 'Overview Signup to payment (7 days)', values: { tutor_signups: funnel7.rows.length } })

      const insightValues = (p: typeof fresh): Partial<Record<CountKey, number>> => {
        const v: Partial<Record<CountKey, number>> = {}
        for (const [action, key] of Object.entries(SHARED_ACTION_COUNT)) v[key as CountKey] = p.actions[action as ActionKey]
        return v
      }
      sources.push({ screen: 'Insights actions', values: insightValues(fresh) })
      sources.push({ screen: 'Insights Active users', values: { signups: fresh.totals.newSignups, tutor_signups: fresh.totals.newTutors, parent_signups: fresh.totals.newParents } })
      sources.push({ screen: 'Insights funnels', values: { tutor_signups: fresh.funnelTutor[0]?.count ?? 0, parent_signups: fresh.funnelParent[0]?.count ?? 0 } })

      if (period.key === 'last7') {
        const drill: Partial<Record<CountKey, number>> = {}
        for (const [action, key] of Object.entries(SHARED_ACTION_COUNT)) {
          const m = await insightMembers(action as ActionKey, days[0], days[days.length - 1])
          drill[key as CountKey] = m.reduce((n, x) => n + x.count, 0)
        }
        sources.push({ screen: 'Insights drill-down lists', values: drill })
      }

      const fw = daily.find((w) => w.key === period.key)
      if (fw) {
        const step = (k: string) => fw.steps.find((s) => s.key === k)?.count ?? 0
        sources.push({ screen: 'Daily sign-up funnel', values: { tutor_mobile_verified: step('mobile'), tutor_onboarded: step('onboarded'), paid_fee: step('paid') } })
      }
      sources.push({ screen: 'Applications date chips', values: { applications: appDates[period.key] } })
      sources.push({ screen: 'Paid sign-ups', values: { paid_fee: paidMembers.rows.filter((r) => { const t = Date.parse(r.at); return t >= span.start && t < span.end }).length } })

      const bad = compareSources(sources)
      failed += bad.length
      console.log(`\n=== ${period.label} (${days[0]} → ${days[days.length - 1]}, Pakistan time) — ${bad.length ? `${bad.length} MISMATCH` : 'MATCH'}`)
      for (const key of COUNT_KEYS) {
        const vals = sources.filter((s) => s.values[key] !== undefined).map((s) => `${s.screen} ${s.values[key]}`)
        const flag = bad.some((b) => b.key === key) ? '  ✗' : ''
        console.log(`  ${COUNT_DEFS[key].label.padEnd(28)} ${vals.join(' · ')}${flag}`)
      }
      // The stored Insights days (cache) — reported, never a failure.
      const storedDiff = compareSources([{ screen: 'fresh', values: insightValues(fresh) }, { screen: 'stored', values: insightValues(stored) }])
      console.log(`  stored Insights days: ${stored.builtDays}/${stored.totalDays} at the current version · ${storedDiff.length === 0 ? 'same as fresh' : `${storedDiff.length} count(s) still being rebuilt: ${storedDiff.map((d) => `${COUNT_DEFS[d.key].label} stored ${d.values[1]?.value} vs ${d.values[0]?.value}`).join('; ')}`}`)
      // PR-28: the conversion credit — every paid tutor is credited once
      // (to a staff member or Organic), and the tracker's per-staff numbers
      // add up to "Paid, credited to staff".
      {
        const [byStaff, uncredited] = await Promise.all([creditedPaidByStaff(span), uncreditedPaidRows(span)])
        const trackerSum = [...byStaff.values()].reduce((n, rows) => n + rows.length, 0)
        const splitOk = ref.paid_credited + ref.paid_organic + uncredited.length === ref.paid_fee
        const ok = splitOk && uncredited.length === 0 && trackerSum === ref.paid_credited
        if (!ok) failed++
        console.log(
          `  Paid split (PR-28)           credited ${ref.paid_credited} + organic ${ref.paid_organic} + no credit yet ${uncredited.length} = Paid ${ref.paid_fee} · tracker staff total ${trackerSum} ${ok ? 'MATCH' : '✗ MISMATCH'}`,
        )
      }
      // PR-22: page visits — the same counter on both pages.
      if (fw) {
        const overviewVisits = fw.steps.find((s) => s.key === 'visits')?.count ?? 0
        const same = overviewVisits === fresh.totals.pageVisits
        if (!same) failed++
        console.log(`  Page visits (signed out)     Overview funnel ${overviewVisits} · Insights ${fresh.totals.pageVisits} ${same ? 'MATCH' : '✗ MISMATCH'} (unique visitors, a different measure: ${fresh.totals.visitorDays})`)
      }
    }

    // PR-19: the Older rule, one answer on every screen — the Applications page
    // (its own board load) against the Overview to-do / sidebar badge loaders.
    const board = await loadApplicationBoard()
    const rows = withDue(board.rows, nowMs)
    const pageOverdue = rows.filter((r) => r.section === 'todo' && !!r.due.overdue).length
    const pageNew = board.rows.filter((r) => isNewUnseenApplication(r, r.followUps, nowMs)).length
    const pageOlder = rows.filter((r) => r.section === 'older').length
    const [overdueItems, newItems] = await Promise.all([overdueApplicationsItems(), newApplicationsItems()])
    // The board under each date chip against the chip's shared number. The
    // board leaves out withdrawn applications, which the shared count keeps, so
    // this is reported, never a failure.
    for (const period of COUNT_PERIODS) {
      const span = countSpan(period.key, nowMs)
      const listed = board.rows.filter((r) => { const t = Date.parse(r.createdAt); return t >= span.start && t < span.end }).length
      console.log(`Applications board ${period.label}: ${listed} listed / ${appDates[period.key]} shared${listed === appDates[period.key] ? '' : ' (withdrawn applications are not on the board)'}`)
    }
    const olderBad = (pageOverdue !== overdueItems.length ? 1 : 0) + (pageNew !== newItems.length ? 1 : 0)
    failed += olderBad
    console.log(
      `\nApplications (Older rule)  page overdue To do ${pageOverdue} / Overview to-do ${overdueItems.length} · page new unseen ${pageNew} / badge ${newItems.length} · Older ${pageOlder}  ${olderBad ? 'MISMATCH' : 'MATCH'}`,
    )

    // PR-29: My day's Performance table against Team activity's tracker card,
    // per staff member — Follow-ups done, Tutors followed up, Converted to paid
    // and Conversion rate for Today / Yesterday / This week / This month and
    // the PR-30 comparisons, plus the target
    // and projection. Read as the Owner (who sees every card).
    {
      const admin = createAdminClient()
      const { data: owner } = admin ? await admin.from('profiles').select('id').eq('admin_role', 'owner').maybeSingle() : { data: null }
      if (owner) {
        const viewer = { id: owner.id as string, adminRole: 'owner' as const }
        const tracker = await loadCreditTracker(viewer, monthKeyOf(nowMs), nowMs)
        let bad = 0
        const sumTracker = { followUps: 0, paid: 0 }
        const sumMyDay = { followUps: 0, paid: 0 }
        for (const card of tracker.cards) {
          const mine = await loadStaffPerformance('owner', card.staffId, nowMs)
          // PR-30: the Yesterday column and the differences (yesterday, last week,
          // last month over the same days so far) are compared too.
          const a = JSON.stringify({ p: card.figures.periods, c: card.figures.previous, t: card.pace.target, pr: card.figures.projected })
          const b = JSON.stringify({ p: mine?.figures.periods, c: mine?.figures.previous, t: mine?.pace.target, pr: mine?.figures.projected })
          if (a !== b) bad++
          sumTracker.followUps += card.figures.periods.month.followUps
          sumTracker.paid += card.figures.periods.month.paid
          sumMyDay.followUps += mine?.figures.periods.month.followUps ?? 0
          sumMyDay.paid += mine?.figures.periods.month.paid ?? 0
        }
        if (bad) failed++
        console.log(
          `My day vs Team activity (PR-29)  ${tracker.cards.length} staff · this month follow-ups ${sumMyDay.followUps}/${sumTracker.followUps} · paid ${sumMyDay.paid}/${sumTracker.paid} · ${bad ? `✗ ${bad} staff MISMATCH` : 'MATCH'}`,
        )

        // PR-31 Part C: Team activity's team "Paid this month" counts EVERYONE
        // credited this month — Active, Paused and Former — and equals the shared
        // "Paid, credited to staff" for This month; the Active cards, the Paused
        // and Former groups and No target add up to it (nobody dropped, nobody
        // twice).
        const board = await loadTargetBoard(viewer, monthKeyOf(nowMs), nowMs)
        const monthRef = (await countsFor(countSpan('month', nowMs))).paid_credited
        const parts =
          board.cards.reduce((s, c) => s + c.pace.paid, 0) +
          board.paused.reduce((s, r) => s + r.paid, 0) +
          board.former.reduce((s, r) => s + r.paid, 0) +
          board.noTarget.reduce((s, r) => s + r.paid, 0)
        const teamOk = board.teamPaid === monthRef && parts === monthRef
        if (!teamOk) failed++
        console.log(
          `Team activity team total (PR-31)  team paid ${board.teamPaid} · cards+paused+former+no target ${parts} · Paid, credited to staff (This month) ${monthRef}  ${teamOk ? 'MATCH' : '✗ MISMATCH'}`,
        )
      }
    }
  })
  // PR-32: the Partners' ledger "Money earned" (lib/counts revenueFor) IS the
  // Finance counted revenue — This month and This year must be the same number.
  {
    const fin = await loadFinance(now)
    const today = pkDayKey(now)
    const month = await revenueFor(`${today.slice(0, 7)}-01`, today)
    const year = await revenueFor(`${today.slice(0, 4)}-01-01`, today)
    const ok = Math.round(month) === Math.round(fin.totals.thisMonth.amount) && Math.round(year) === Math.round(fin.totals.thisYear.amount)
    if (!ok) failed++
    console.log(`Ledger money earned vs Finance (PR-32)  This month ${ok ? 'MATCH' : '✗ MISMATCH'} · This year ${ok ? 'MATCH' : '✗ MISMATCH'}`)
  }
  // PR-32: the Partners' ledger totals, recomputed from the raw entries (check:ledger).
  {
    const led = await runLedgerCheck()
    for (const l of led.lines) console.log(`Ledger  ${l}`)
    failed += led.failed
  }
  console.log(failed ? `\nFAIL — ${failed} count(s) disagree between screens.` : '\nPASS — every shared count is the same on every screen.')
  process.exit(failed ? 1 : 0)
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
