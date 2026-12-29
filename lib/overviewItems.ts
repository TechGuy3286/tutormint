// lib/overviewItems.ts
//
// Admin → Overview, counts that match their lists (owner, 8 Oct 2026, item 5)
// — the I/O half. ONE loader per item returns the item's rows; the Overview
// shows that list's length (revenue: its sum) and /admin/overview/<key> shows
// the same rows. The rules and titles live in lib/overviewItemsCore.ts.
//
// Every caller checks the item's SCREEN_ACCESS key first (OVERVIEW_ITEMS[key]
// .screen) — the same key the Overview filters its cards and rows by.

import { loadCountFacts } from '@/lib/counts'
import { countRows, countSpan, actorCounts, memberCounts } from '@/lib/countsCore'
import { planEndsLine, upgradeEndingSoon } from '@/lib/upgradePlanCore'
import { signedUpIn, signupCounts } from '@/lib/staffOutreachCore'
import { SIGNUPS_TODAY_HREF, payproFileNote, waitingOrderLine, type FileNote } from '@/lib/overviewItemsCore'
import { pkr } from '@/lib/reconciliationCore'
import { loadUnmetBoard } from '@/lib/unmetSearches'
import { loadEmailFailures } from '@/lib/emailHealth'
import { pageAll } from '@/lib/pageAll'
import 'server-only'

import { cache } from 'react'

import { createAdminClient } from '@/lib/supabase/admin'
import { inTab, loadDirectory, loadDirectoryDocs } from '@/lib/peopleDirectory'
import { OVERVIEW_KEY_PEOPLE } from '@/lib/peopleDirectoryCore'
import { loadUnpaidSignups } from '@/lib/staffOutreach'
import type { FollowUpSource } from '@/lib/followUpCore'
import { tutorsWithChip } from '@/lib/tutorFollowUps'
import { loadOnboardingSplit } from '@/lib/onboardingSettings'
import { feePendingDue, pipelineRows } from '@/lib/tutorPipeline'
import { cardRejectedUninformed } from '@/lib/pipelineRowUpdateCore'
import { blankPhotoFlags } from '@/lib/photoBlank'
import { approvedTodayDue, blankLine, readyForReviewFrom } from '@/lib/tutorPipelineCardCore'
import { DOCS_DUE_HREF, docsDueSoon, periodStaffLabel } from '@/lib/docPeriodCore'
import { FU_APPROVED_TODAY, stageHref } from '@/lib/tutorPipelineCore'
import { welcomeDue } from '@/lib/paidWelcomeCore'
import { loadInterestInboxFresh } from '@/lib/interestInbox'
import { demoDetail, INBOX_HREF } from '@/lib/interestInboxCore'
import type { FollowChip } from '@/lib/tutorFollowUpCore'
import { pauseDueAtMs } from '@/lib/tuitionStatus'
import { loadPauseAfterDays } from '@/lib/tuitionPauseSetting'
import { settleByDate } from '@/lib/settlementCore'
import type { PayproRow } from '@/lib/reconciliationCore'
import { loadFinancePayments } from '@/lib/finance'
import { classify, countedInMonth, monthRangeLabel, pkMonth } from '@/lib/financeCore'
import { cardFigures, rupees, trendWindows, windowFigures, type CardFigures } from '@/lib/overviewTrendCore'
import { docOverall, type DocOverall } from '@/lib/feePayersCore'
import { tutorDocStatusesFromProfile } from '@/lib/tutorDocStatus'
import { formatName } from '@/lib/formatName'
import { formatDate, formatDateTime } from '@/lib/datetime'
import { FEE_LABEL } from '@/lib/display'
import { loadWanted } from '@/lib/searchTerms'
import { termHref, wantedLine } from '@/lib/searchTermsCore'
import { BLOCKED_SIGNUPS_HREF, blockedSignupsTodo } from '@/lib/eraseFingerprint'
import { KIND_LABEL, maskedLastTwo, STEP_LABEL } from '@/lib/eraseFingerprintCore'
import {
  OVERVIEW_ITEMS,
  payerPeriodRange,
  PAYER_PERIODS,
  type PayerPeriod,
  funnelSets,
  nounFor,
  type FunnelTutor,
  type OverviewItemKey,
} from '@/lib/overviewItemsCore'
import { tidyTitle } from '@/lib/cleanTitle'

export type OverviewRow = {
  id: string
  title: string
  detail?: string | null
  href?: string | null
  /** Rupees, only on the revenue list (owner + Partner). */
  amount?: number
  /** A short status word beside the row (e.g. "Documents waiting"). */
  badge?: string
  /** Extra links on the row (e.g. "Review documents"). */
  actions?: { label: string; href: string }[]
  /** The member this row is about — the list page shows a member card for it
   *  (lib/overviewCards). Rows about tuitions, payments or searches have none. */
  memberId?: string
  /** When the row's account was created (tutors / parents cards — the trend line). */
  createdAt?: string
  /** Where staff review this member's documents (document lists only). */
  reviewHref?: string
  /** One-tap follow-up (Stuck in onboarding / Follow-up sent, 9 Oct 2026). */
  followUp?: {
    source: FollowUpSource
    templateKey: string | null
    waHref: string | null
    telHref: string | null
    tab: 'stuck' | 'sent'
    /** "Follow-up sent 2 days ago by Aqsa". */
    line: string | null
    /** "Followed up once" — back on the Stuck tab after 7 days. */
    tag: string | null
  }
}

export type OverviewList = {
  key: OverviewItemKey
  rows: OverviewRow[]
  /** What the filter is, in words, for the header: "paid this month (1–31 Oct 2026)". */
  filter: string
  /** Revenue only: the sum the card shows. */
  amount?: number
  /** A one-line extra for the card / row (e.g. "2 in the last 7 days"). */
  extra?: string | null
  /** The screen where staff act on these rows. */
  workHref?: string | null
  /** A dated line under the title, with a link (the PayPro file's age). */
  note?: FileNote | null
  /** Overview cards only (owner, 17 Oct 2026): Today (big), Yesterday, Last
   *  7 days and one bottom line — lib/overviewTrendCore, one helper for all. */
  card?: CardFigures | null
}

const PK_DATE = (iso: string) => formatDate(iso)


// The default group of Follow-ups → Tutors also carries started-payment tutors
// who already paid the fee (a plan checkout); "Signed up, not paid" is the
// fee-unpaid ones only.
const unpaid = cache(async () => (await loadUnpaidSignups(new Date())).filter((r) => !r.feePaid))

/**
 * The three follow-up to-do rows are chips of ONE list, Follow-ups → Tutors
 * (owner, 20 Oct 2026). Each row's number is that chip's count, read from the
 * same loader the list page uses (lib/tutorFollowUps), and the row opens the
 * list on that chip. Rows here carry only what a count needs.
 */
async function chipRows(chip: FollowChip): Promise<{ rows: OverviewRow[]; stops: (string | null)[] }> {
  const list = await tutorsWithChip(chip)
  return {
    rows: list.map((r) => ({ id: r.id, title: r.name, detail: r.next ? `Next: ${r.next}` : null, href: `/admin/users/${r.id}`, memberId: r.id })),
    stops: list.map((r) => r.stoppedAt),
  }
}

// ---------------------------------------------------------------- funnel
type CohortTutor = FunnelTutor & { name: string; createdAt: string }

// PR-14: the cohort is the shared "New tutors" count (lib/counts — the People
// rule, Pakistan-time windows): tutors who joined from 00:00 Pakistan time
// `days - 1` days ago, so the 7-day funnel's "Tutors signed up" equals the
// New tutors card's Last 7 days and Insights' tutor funnel for the same days.
const funnelCohort = cache(async (days: 7 | 30): Promise<CohortTutor[]> => {
  const nowMs = Date.now()
  const span = { start: countSpan('today', nowMs).start - (days - 1) * 86_400_000, end: nowMs + 1 }
  const d = await loadDirectory()
  return d.people
    .filter((p) => p.role === 'tutor' && memberCounts(p.excluded) && Date.parse(p.createdAt) >= span.start && Date.parse(p.createdAt) < span.end)
    .sort((x, y) => y.createdAt.localeCompare(x.createdAt))
    .map((p) => ({
      id: p.id,
      name: p.name,
      createdAt: p.createdAt,
      mobileVerified: !!p.phoneVerifiedAt,
      onboarded: !!p.onboardedAt,
      paid: !!p.feePaidAt,
    }))
})

function tutorRows(list: CohortTutor[]): OverviewRow[] {
  return list.map((t) => ({ id: t.id, title: t.name, detail: `Joined ${PK_DATE(t.createdAt)}`, href: `/admin/users/${t.id}`, memberId: t.id }))
}

/** The People tab's own people (lib/peopleDirectory — staff, seed, team and
 *  test accounts left out), newest first (owner, 21 Oct 2026). */
async function directoryRows(role: 'tutor' | 'parent'): Promise<OverviewRow[]> {
  const d = await loadDirectory()
  return inTab(d.people, role, false).map((p) => ({
    id: p.id,
    title: p.name,
    detail: `Joined ${PK_DATE(p.createdAt)}`,
    href: `/admin/users/${p.id}`,
    memberId: p.id,
    createdAt: p.createdAt,
  }))
}

/** New accounts today / yesterday / last 7 days for the New tutors / New
 *  parents cards, from the same rows the list shows; bottom line "Total N". */
function joinedCard(rows: OverviewRow[], nowMs: number): CardFigures {
  const f = windowFigures(rows.map((r) => ({ at: r.createdAt ?? null })), nowMs)
  return cardFigures(f, { bottom: { label: 'Total', value: rows.length.toLocaleString('en-US') } })
}

// ---------------------------------------------------------------- loaders
export async function loadOverviewList(
  key: OverviewItemKey,
  opts: { days?: 7 | 30; now?: Date; period?: PayerPeriod } = {},
): Promise<OverviewList> {
  const now = opts.now ?? new Date()
  const days = opts.days ?? 7
  const admin = createAdminClient()
  const empty = (filter: string): OverviewList => ({ key, rows: [], filter })
  if (!admin) return empty('')

  switch (key) {
    case 'revenue': {
      const month = pkMonth(now.toISOString())
      const all = await loadFinancePayments()
      const rows = countedInMonth(all, month).sort((a, b) => b.approvedAt.localeCompare(a.approvedAt))
      const amount = Math.round(rows.reduce((s, p) => s + p.amountPkr, 0) * 100) / 100
      // The trend reads the same payments under the same rule (counted =
      // approved, not refunded, account kept).
      const nowMs = now.getTime()
      const f = windowFigures(
        all.filter((p) => classify(p) === 'counted').map((p) => ({ at: p.approvedAt, amount: p.amountPkr })),
        nowMs,
        { amounts: true },
      )
      const card = cardFigures(f, { rupees: true, bottom: { label: 'This month', value: rupees(amount) } })
      return {
        key,
        rows: rows.map((p) => ({
          id: p.id,
          title: p.ref ?? p.id,
          detail: `${formatDateTime(p.approvedAt)} · ${p.planCode === 'verified' ? FEE_LABEL : (p.planCode ?? 'plan')} · ${p.method}`,
          amount: p.amountPkr,
        })),
        amount,
        card,
        filter: `approved this month (${monthRangeLabel(month)}), not refunded, account not deleted`,
        workHref: '/admin/finance',
      }
    }

    case 'paid-today': {
      const nowMs = now.getTime()
      const data = await pageAll((from, to) =>
        admin
          .from('payments')
          .select('id, user_id, reviewed_at, updated_at, refunded_amount_pkr, refunded_at, provider_ref')
          .eq('plan_code', 'verified')
          .eq('status', 'approved')
          .not('user_id', 'is', null)
          .order('reviewed_at', { ascending: false, nullsFirst: false })
          .order('id')
          .range(from, to),
      )
      const fee = (data ?? []).map((p) => ({
        userId: p.user_id as string | null,
        approvedAt: (p.reviewed_at as string | null) ?? (p.updated_at as string | null),
        refundedAmountPkr: p.refunded_amount_pkr as number | null,
        refundedAt: p.refunded_at as string | null,
        ref: (p.provider_ref as string | null) ?? null,
      }))
      // ONE Paid number (owner, 10 Nov 2026): the card and its list count the
      // SAME rows as the paid sign-ups view — each tutor once, on their first
      // approved, not refunded Verification Fee; staff and test accounts left
      // out; Pakistan time (lib/paidSignups, lib/paidSignupsCore paidCardCounts).
      // PR-14: the shared "Paid" count (lib/counts paid_fee) — the same rows
      // Insights, the daily funnel and Paid sign-ups count.
      // (Members and fees are loaded for all time; the window only bounds the event tables.)
      const tw = trendWindows(nowMs)
      const feeFacts = await loadCountFacts(Math.min(tw.last7.start, tw.month.start))
      const members = countRows('paid_fee', feeFacts, { start: 0, end: nowMs + 1 }).map((r) => ({ memberId: r.memberId as string, at: r.at }))
      const pf = windowFigures(members.map((m) => ({ at: m.at })), nowMs)
      const month = pf.month
      const week = pf.last7
      const paidCard = cardFigures(pf, { bottom: { label: 'This month', value: pf.month.toLocaleString('en-US') } })
      // The period switch (owner, 15 Oct 2026; it replaced Payments → Recent
      // payers). The card counts today; the list may show another period.
      const period: PayerPeriod = opts.period ?? 'today'
      const range = payerPeriodRange(period, nowMs)
      const refBy = new Map<string, string | null>()
      for (const r of [...fee].sort((x, y) => (x.approvedAt ?? '').localeCompare(y.approvedAt ?? ''))) {
        if (r.userId && !refBy.has(r.userId) && !((r.refundedAmountPkr ?? 0) > 0 || r.refundedAt)) refBy.set(r.userId, r.ref)
      }
      const today = members
        .filter((m) => {
          const t = Date.parse(m.at)
          return t >= range.start && t < range.end
        })
        .reverse()
        .map((m) => ({ userId: m.memberId, at: m.at, ref: refBy.get(m.memberId) ?? null }))
      const periodWords = PAYER_PERIODS.find((x) => x.key === period)?.label.toLowerCase() ?? 'today'
      const ids = today.map((r) => r.userId as string)
      const [{ data: profs }, { data: selfies }] = ids.length
        ? await Promise.all([
            admin
              .from('profiles')
              .select('id, full_name, cnic_verified_at, verification_state, verification_rejection_reason, cnic_number, cnic_image_path, profile_pic_status, profile_pic_reason, selfie_status, selfie_reason, avatar_url')
              .in('id', ids),
            admin.from('user_documents').select('user_id').eq('kind', 'selfie').in('user_id', ids),
          ])
        : [{ data: [] as Record<string, unknown>[] }, { data: [] as Record<string, unknown>[] }]
      const hasSelfie = new Set((selfies ?? []).map((r) => r.user_id as string))
      const byId = new Map((profs ?? []).map((p) => [p.id as string, p]))
      const DOC_WORD: Record<DocOverall, string> = { approved: 'Documents approved', waiting: 'Documents waiting', rejected: 'Documents rejected', not_needed: 'Documents not needed' }
      const split = await loadOnboardingSplit()
      return {
        key,
        rows: today.map((r) => {
          const p = byId.get(r.userId as string)
          const docs: DocOverall = p ? docOverall(tutorDocStatusesFromProfile(p, hasSelfie.has(r.userId as string)), split) : 'waiting'
          return {
            id: r.userId as string,
            title: formatName((p?.full_name as string | null) ?? null) || '—',
            detail: `Paid ${formatDateTime(r.at)}${r.ref ? ` · ${r.ref}` : ''}`,
            href: `/admin/users/${r.userId}`,
            badge: DOC_WORD[docs],
            actions: [{ label: 'Review documents', href: `/admin/users/${r.userId}#documents` }],
            memberId: r.userId as string,
            reviewHref: `/admin/users/${r.userId}#documents`,
          }
        }),
        filter:
          period === 'today'
            ? `paid the ${FEE_LABEL} today (since 00:00 Pakistan time)`
            : `paid the ${FEE_LABEL} — ${periodWords} (Pakistan time), first payment, not refunded, staff and test accounts left out`,
        extra: `${month} this month · ${week} in the last 7 days`,
        card: paidCard,
      }
    }

    case 'signups-today': {
      // The SAME rows and the SAME rule as Unpaid signups → Today
      // (loadUnpaidSignups + signedUpIn): tutors who created their account today
      // (Pakistan time) and have not paid the Verification Fee; staff, test,
      // paused and banned accounts are already left out of that list.
      const nowMs = now.getTime()
      const all = await unpaid()
      const counts = signupCounts(all, nowMs)
      const rows = all.filter((r) => signedUpIn(r.joinedAt, 'today', nowMs))
      return {
        key,
        rows: rows.map((r) => ({ id: r.id, title: r.name, detail: `Joined ${formatDateTime(r.joinedAt)} · stopped at ${r.stoppedAt ?? 'payment'}`, href: `/admin/users/${r.id}`, memberId: r.id })),
        filter: `who signed up today (since 00:00 Pakistan time) and have not paid the ${FEE_LABEL}`,
        extra: `${counts.yesterday} yesterday · ${counts.week} in the last 7 days`,
        // Today = this list's rows; no bottom line.
        card: cardFigures(windowFigures(all.map((r) => ({ at: r.joinedAt })), nowMs)),
        workHref: SIGNUPS_TODAY_HREF,
      }
    }

    // The SAME people as People → Tutors / Parents (owner, 21 Oct 2026):
    // lib/peopleDirectory's one rule, so "Total" equals the tab's count.
    case 'tutors': {
      const rows = await directoryRows('tutor')
      return { key, rows, card: joinedCard(rows, now.getTime()), filter: 'registered as tutors (staff and test accounts left out)', workHref: OVERVIEW_KEY_PEOPLE.tutors }
    }

    case 'parents': {
      const rows = await directoryRows('parent')
      return {
        key,
        rows,
        card: joinedCard(rows, now.getTime()),
        filter: 'registered as parents or institutions (staff and test accounts left out)',
        workHref: OVERVIEW_KEY_PEOPLE.parents,
      }
    }

    case 'open-tuitions': {
      // PR-14: the shared "Tuitions posted" count (lib/counts — the actor rule:
      // staff posts through the team account count; seed, test, hidden, merged
      // and erase-requested posters never do). The open list uses the same rule.
      const nowMs = now.getTime()
      const w = trendWindows(nowMs)
      const since = Math.min(w.last7.start, w.month.start)
      const facts = await loadCountFacts(since)
      const ex = new Map(facts.members.map((m) => [m.id, m.excluded]))
      const posterCounts = (id: string | null) => !id || !ex.has(id) || actorCounts(ex.get(id))
      const jobs = (
        await pageAll((a, b) =>
          admin.from('jobs').select('id, ref_id, title, city, created_at, parent_id').eq('status', 'open').order('created_at', { ascending: false }).order('id').range(a, b),
        )
      ).filter((j) => posterCounts((j.parent_id as string | null) ?? null))
      // The card (owner, 17 Oct 2026): tuitions POSTED today / yesterday / last
      // 7 days, whatever their status now; the list stays the open ones, which
      // is the bottom line "Open now N".
      const posted = countRows('tuitions_posted', facts, { start: since, end: nowMs + 1 })
      const of = windowFigures(posted.map((j) => ({ at: j.at })), nowMs)
      return {
        key,
        card: cardFigures(of, { bottom: { label: 'Open now', value: jobs.length.toLocaleString('en-US') } }),
        rows: jobs.map((j) => ({
          id: j.id as string,
          title: `${(j.ref_id as string | null) ?? ''} ${tidyTitle(j.title as string | null)}`.trim() || 'Tuition',
          detail: `${(j.city as string | null) ?? '—'} · posted ${PK_DATE(j.created_at as string)}`,
          href: `/admin/jobs/${j.id}`,
        })),
        filter: 'open on the board now',
        workHref: '/admin/jobs?status=open',
      }
    }

    case 'todo-docs': {
      // The People badge's own count (owner, 21 Oct 2026): tutors in the
      // Tutors tab's Waiting chip plus parents waiting for review.
      const d = await loadDirectory()
      const docs = await loadDirectoryDocs()
      const split = await loadOnboardingSplit()
      const waiting = [
        // The ready-for-review rule (owner, 9 Nov 2026): all three uploaded,
        // one waiting, none rejected, profile 80% or more.
        ...inTab(d.people, 'tutor', false).filter((p) => readyForReviewFrom(docs.get(p.id), p.completion, split, !!p.feePaidAt)),
        ...inTab(d.people, 'parent', false).filter((p) => p.parent?.verification === 'waiting'),
      ]
      return {
        key,
        rows: waiting.map((p) => ({
          id: p.id,
          title: p.name,
          detail: p.role === 'parent' ? 'Parent' : 'Tutor',
          href: `/admin/users/${p.id}#documents`,
          memberId: p.id,
          reviewHref: `/admin/users/${p.id}#documents`,
        })),
        filter: 'with a document waiting for a decision',
        workHref: OVERVIEW_KEY_PEOPLE['todo-docs'],
      }
    }

    case 'todo-blank-photos': {
      // "Photo looks blank" (owner, 9 Nov 2026): real tutors whose current
      // profile photo, selfie or CNIC image (16 Nov 2026) looks almost entirely black or blank
      // (lib/photoBlank). Staff decide; nothing is rejected automatically.
      const d = await loadDirectory()
      const flags = await blankPhotoFlags(null)
      const list = inTab(d.people, 'tutor', false).filter((p) => flags.has(p.id))
      return {
        key,
        rows: list.map((p) => ({
          id: p.id,
          title: p.name,
          detail: blankLine({ blank: flags.get(p.id) }),
          href: `/admin/users/${p.id}#documents`,
          memberId: p.id,
          reviewHref: `/admin/users/${p.id}#documents`,
        })),
        filter: 'with a profile photo, selfie or CNIC image that looks almost entirely black or blank',
        workHref: null,
      }
    }

    case 'todo-fee-pending': {
      // People → Tutors, Approved fee pending · Not followed up (owner, 8 Nov
      // 2026) — the same loader and rule as that view, so the number is its count.
      // The SAME rule as the People badge's follow-up part (PR-02 — lib/tutorPipelineCardCore feePendingDue).
      const list = await pipelineRows((c) => feePendingDue(c))
      return {
        key,
        rows: list.map((r) => ({ id: r.id, title: r.name, detail: r.card.follow ? `Follow-up ${r.card.follow.nextNumber} due` : null, href: `/admin/users/${r.id}`, memberId: r.id })),
        filter: 'with the CNIC approved, the Verification Fee not paid, and a follow-up due',
        workHref: stageHref('approved', 'not'),
      }
    }

    case 'todo-approved-today': {
      // "Approved today, not contacted" (owner, 18 Nov 2026 — PR-07): People →
      // Tutors, Approved fee pending · Approved today — the same cards and rule.
      const nowMs = now.getTime()
      const list = (await pipelineRows((c) => approvedTodayDue(c, nowMs))).sort((x, y) => Date.parse(y.card.approvedAt ?? '') - Date.parse(x.card.approvedAt ?? ''))
      return {
        key,
        rows: list.map((r) => ({ id: r.id, title: r.name, detail: 'Approved today · never contacted', href: `/admin/users/${r.id}`, memberId: r.id })),
        filter: 'with the CNIC approved today (Pakistan time), the Verification Fee not paid, and not contacted yet',
        workHref: stageHref('approved', FU_APPROVED_TODAY),
      }
    }

    case 'todo-docs-due': {
      // "Documents due soon (3 days or less)" (PR-42): People → Tutors →
      // Documents due — the same pipeline cards, due within 3 days.
      const nowMs = now.getTime()
      const list = (await pipelineRows((c) => c.stage === 'paid' && docsDueSoon(c.docPeriod, nowMs))).sort(
        (x, y) => Date.parse(x.card.docPeriod?.dueAt ?? '') - Date.parse(y.card.docPeriod?.dueAt ?? ''),
      )
      return {
        key,
        rows: list.map((r) => ({ id: r.id, title: r.name, detail: periodStaffLabel(r.card.docPeriod, nowMs), href: `/admin/users/${r.id}`, memberId: r.id })),
        filter: 'who paid the Verification Fee, have not uploaded their CNIC number and both photos, and are due within 3 days',
        workHref: DOCS_DUE_HREF,
      }
    }

    case 'todo-interest': {
      // "Parent interest to send" (owner, 19 Nov 2026 — PR-10): the inbox's
      // ready rows — the same loader and caps as People → WhatsApp updates →
      // Parent interest, so the number is its count.
      const inbox = await loadInterestInboxFresh(now.getTime())
      const list = inbox.rows.filter((r) => r.tab !== 'sent' && !r.wait)
      return {
        key,
        rows: list.map((r) => ({ id: r.tutorId, title: r.name, detail: r.summaryText, href: `/admin/users/${r.tutorId}`, memberId: r.tutorId })),
        filter: 'with real parent activity in the last 30 days, not yet told (or with new activity since), ready to send today',
        extra: demoDetail(inbox.counts.readyDemo),
        workHref: INBOX_HREF,
      }
    }

    case 'todo-not-welcomed': {
      // People → Tutors → Paid: fee paid in the last 30 days, no welcome sent
      // (owner, 9 Nov 2026 — lib/paidWelcomeCore). The same pipeline cards.
      const nowMs = now.getTime()
      const list = await pipelineRows((c) => c.stage === 'paid' && welcomeDue(c.paidAt, c.welcome, nowMs))
      return {
        key,
        rows: list.map((r) => ({ id: r.id, title: r.name, detail: r.card.paidAt ? `Paid ${formatDateTime(r.card.paidAt)}` : null, href: `/admin/users/${r.id}`, memberId: r.id })),
        filter: `paid the ${FEE_LABEL} in the last 30 days and not welcomed yet`,
        workHref: stageHref('paid'),
      }
    }

    case 'todo-upgrades-ending': {
      // People → Tutors → Paid: a Premium or Featured upgrade whose end date is
      // within 7 days (owner, 10 Nov 2026). The same pipeline cards.
      const nowMs = now.getTime()
      const list = (await pipelineRows((c) => c.stage === 'paid' && upgradeEndingSoon(c.plan, nowMs))).sort(
        (x, y) => Date.parse(x.card.plan?.endsAt ?? '') - Date.parse(y.card.plan?.endsAt ?? ''),
      )
      return {
        key,
        rows: list.map((r) => ({ id: r.id, title: r.name, detail: planEndsLine(r.card.plan), href: `/admin/users/${r.id}`, memberId: r.id })),
        filter: 'holding a Premium or Featured upgrade that ends in the next 7 days',
        workHref: `${stageHref('paid')}&plan=all`,
      }
    }

    case 'todo-rejected-uninformed': {
      // People → Tutors, Rejected, with no WhatsApp sent in that stage yet.
      const list = await pipelineRows((c) => cardRejectedUninformed(c))
      return {
        key,
        rows: list.map((r) => ({ id: r.id, title: r.name, detail: r.card.rejected.map((x) => x.name).join(', ') || null, href: `/admin/users/${r.id}`, memberId: r.id })),
        filter: 'with a document rejected and not re-uploaded, not yet told on WhatsApp',
        workHref: stageHref('rejected', 'not'),
      }
    }

    case 'todo-payments': {
      // "Started payment, didn't finish" (owner, 16 Oct 2026): checkouts opened
      // and never completed — the Started payment chip of Follow-ups → Tutors
      // (owner, 20 Oct 2026), so tutors only. No amounts here.
      const { rows } = await chipRows('started')
      return {
        key,
        rows,
        filter: 'checkout opened over an hour ago and not paid; leaves the list 48 hours after it started or when the tutor pays',
        workHref: null,
      }
    }

    case 'todo-due': {
      const { data: imp } = await admin
        .from('reconciliation_imports')
        .select('id, created_at')
        .eq('gateway', 'paypro')
        .order('created_at', { ascending: false })
        .limit(1)
      const id = (imp ?? [])[0]?.id as string | undefined
      const uploadedAt = ((imp ?? [])[0]?.created_at as string | undefined) ?? null
      let due: ReturnType<typeof settleByDate>['due'] = []
      if (id) {
        const data = await pageAll((from, to) =>
          admin
            .from('reconciliation_rows')
            .select('id, order_number, transaction_status, payment_via, order_amount, merchant_share, date_paid, settle_date, settle_status')
            .eq('import_id', id)
            .order('id')
            .range(from, to),
        )
        const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v))
        const rows: PayproRow[] = ((data ?? []) as Record<string, unknown>[]).map((r) => ({
          orderNumber: String(r.order_number ?? ''),
          transactionStatus: (r.transaction_status as string | null) ?? null,
          paymentVia: (r.payment_via as string | null) ?? null,
          orderAmount: n(r.order_amount),
          merchantShare: n(r.merchant_share),
          datePaid: (r.date_paid as string | null) ?? null,
          settleDate: (r.settle_date as string | null) ?? null,
          settleStatus: (r.settle_status as string | null) ?? null,
        }))
        // Only meaningful once the file carries settle dates at all.
        if (rows.some((r) => r.settleDate)) due = settleByDate(rows, [], now.toISOString()).due
      }
      return {
        key,
        rows: due.map((d) => ({
          id: d.orderNumber,
          title: d.orderNumber,
          // "Rs 193 · paid 8 Oct 2026 · 5 days" (owner, 13 Oct 2026). This list is
          // owner + Partner only (the finance screen), so the amount may show.
          detail: waitingOrderLine({
            amountText: d.merchantShare !== null && d.merchantShare !== undefined ? pkr(d.merchantShare) : null,
            paidText: d.datePaid ? formatDate(d.datePaid) : null,
            ageDays: d.ageDays,
            overdue: d.overdue,
          }),
          href: '/admin/finance',
        })),
        filter: 'paid by customers, not yet paid out to our bank by PayPro',
        workHref: '/admin/finance',
        note: payproFileNote(uploadedAt, uploadedAt ? `${formatDateTime(uploadedAt)} (Pakistan time)` : null, now.getTime()),
      }
    }

    case 'todo-flagged': {
      const [flags, reports] = await Promise.all([
        pageAll((from, to) => admin.from('abuse_flags').select('id, source, matched, created_at').eq('status', 'open').order('created_at', { ascending: false }).order('id').range(from, to)),
        pageAll((from, to) => admin.from('reports').select('id, target_type, reason, created_at').eq('status', 'open').order('created_at', { ascending: false }).order('id').range(from, to)),
      ])
      const rows: OverviewRow[] = [
        ...(flags ?? []).map((f) => ({
          id: `flag-${f.id}`,
          title: `Flagged ${(f.source as string | null) ?? 'message'}`,
          detail: `${formatDateTime(f.created_at as string)}${f.matched ? ` · matched “${String(f.matched).slice(0, 40)}”` : ''}`,
          href: '/admin/reports?tab=flags',
        })),
        ...(reports ?? []).map((r) => ({
          id: `report-${r.id}`,
          title: `Report about a ${(r.target_type as string | null) ?? 'member'}`,
          detail: `${formatDateTime(r.created_at as string)}${r.reason ? ` · ${String(r.reason).slice(0, 60)}` : ''}`,
          href: '/admin/reports',
        })),
      ]
      return {
        key,
        rows,
        filter: 'open flagged messages and open reports',
        extra: `${(flags ?? []).length} flagged · ${(reports ?? []).length} reports`,
        workHref: (flags ?? []).length > 0 ? '/admin/reports?tab=flags' : '/admin/reports',
      }
    }

    case 'todo-email-failed': {
      // The SAME loader as Settings → Email's failure list (status failed, last
      // 7 days), so this number is that list.
      const fails = await loadEmailFailures(now)
      return {
        key,
        rows: fails.map((f) => ({
          id: f.id,
          title: `${f.template ?? f.job} to ${f.recipient}`,
          detail: [
            new Date(f.at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' }),
            f.mode === 'bulk' ? `bulk: ${f.job}` : 'single',
            `${f.attempts} attempt${f.attempts === 1 ? '' : 's'}`,
            f.error,
          ].filter(Boolean).join(' · '),
          href: '/admin/settings/messaging#email',
        })),
        filter: 'emails that permanently failed in the last 7 days',
        workHref: '/admin/settings/messaging#email',
      }
    }

    case 'todo-blocked-signups': {
      // The Owner's Blocked re-sign-ups list (PR-11): attempts not yet allowed or
      // kept blocked — the same rows, so the number is that list's.
      const list = await blockedSignupsTodo()
      return {
        key,
        rows: list.map((r) => ({ id: r.id, title: `${KIND_LABEL[r.kind]} ${maskedLastTwo(r.last2)} · ${STEP_LABEL[r.step]}`, detail: `${formatDateTime(r.at)} · closed account erased ${formatDate(r.erasedAt)}`, href: BLOCKED_SIGNUPS_HREF })),
        filter: 'refused because the number or CNIC belongs to an erased account, not yet allowed or kept blocked',
        workHref: BLOCKED_SIGNUPS_HREF,
      }
    }

    case 'todo-wanted': {
      // PR-22: the "Real demand" marks on Search words still in force, each
      // with its searches in the last 30 days — the same loader as that screen.
      const list = await loadWanted(now.getTime())
      return {
        key,
        rows: list.map((w) => ({ id: `wanted-${w.id}`, title: wantedLine(w.term, w.searches), detail: `People want: ${w.target}`, href: termHref(w.key) })),
        filter: 'search words marked as real demand on Search words — post tuitions or find tutors for them',
        extra: list.slice(0, 3).map((w) => wantedLine(w.term, w.searches)).join(' · ') || null,
        workHref: '/admin/search-words',
      }
    }

    case 'todo-unmet': {
      // The To review cards of Overview → Unmet searches (owner, 11 Oct 2026):
      // searches of the last 7 days that found nothing, identical ones merged,
      // staff / test-account / test-text searches left out, and searches already
      // marked done left out. The SAME loader as the screen, so this number is
      // its To review tab.
      const board = await loadUnmetBoard(now)
      const list = board.toReview
      const tally = (pick: (g: (typeof list)[number]) => string | null) => {
        const m = new Map<string, number>()
        for (const g of list) {
          const v = pick(g)
          if (v) m.set(v, (m.get(v) ?? 0) + g.count)
        }
        return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([v, n]) => `${v} (${n})`).join(', ')
      }
      const topCities = tally((g) => g.city)
      const topSubjects = tally((g) => g.subject ?? g.school)
      return {
        key,
        rows: list.map((g, i) => ({
          id: `unmet-${i}`,
          title: `“${g.query}”`,
          detail: [
            `${g.count} time${g.count === 1 ? '' : 's'}`,
            g.city ? `City ${g.city}` : null,
            g.level ? `Level ${g.level}` : null,
            g.subject ? `Subject ${g.subject}` : null,
            g.school ? `School ${g.school}` : null,
            g.surfaces.join(' + '),
            g.roles.join(', '),
          ].filter(Boolean).join(' · '),
          href: `/browse/${g.surfaces.includes('tuitions') && !g.surfaces.includes('tutors') ? 'tuitions' : 'tutors'}?q=${encodeURIComponent(g.query)}`,
        })),
        filter: 'searches that found nothing in the last 7 days',
        extra: [topCities ? `Top cities: ${topCities}` : null, topSubjects ? `Top subjects: ${topSubjects}` : null, `${board.excluded} left out (staff or test)`].filter(Boolean).join(' · ') || null,
        workHref: '/admin/overview/todo-unmet',
      }
    }

    case 'todo-pausing': {
      // A tuition pauses at pauseDueAtMs(coalesce(resumed_at, created_at),
      // the Owner's setting, their Extend) — the one clock (PR-31). "In the next 2 days" = that instant falls in (now, now + 2d].
      const soonMs = now.getTime() + 2 * 86_400_000
      const jobs = await pageAll((a, b) =>
        admin
          .from('jobs')
          .select('id, ref_id, title, city, created_at, resumed_at, pause_extend_days, pause_extend_base')
          .eq('status', 'open')
          .order('created_at', { ascending: true })
          .range(a, b),
      )
      const liveDays = await loadPauseAfterDays()
      const dueOf = (j: Record<string, unknown>) =>
        pauseDueAtMs((j.resumed_at as string | null) ?? (j.created_at as string), liveDays, {
          days: j.pause_extend_days as number | null,
          base: j.pause_extend_base as string | null,
        })
      const rows = jobs.filter((j) => {
        const due = dueOf(j)
        return due > now.getTime() && due <= soonMs
      })
      return {
        key,
        rows: rows.map((j) => {
          const due = dueOf(j)
          return {
            id: j.id as string,
            title: `${(j.ref_id as string | null) ?? ''} ${tidyTitle(j.title as string | null)}`.trim() || 'Tuition',
            detail: `${(j.city as string | null) ?? '—'} · pauses ${formatDate(new Date(due).toISOString())}`,
            href: `/admin/jobs/${j.id}`,
          }
        }),
        filter: 'open and pausing automatically in the next 2 days',
        workHref: '/admin/jobs?status=open',
      }
    }

    default: {
      const sets = funnelSets(await funnelCohort(days))
      const pick: Record<string, CohortTutor[]> = {
        'funnel-signed-up': sets.signedUp,
        'funnel-mobile': sets.mobile,
        'funnel-onboarded': sets.onboarded,
        'funnel-paid': sets.paid,
        'lost-mobile': sets.lostMobile,
        'lost-onboarding': sets.lostOnboarding,
        'lost-payment': sets.lostPayment,
      }
      const words: Record<string, string> = {
        'funnel-signed-up': 'signed up',
        'funnel-mobile': 'signed up and verified their mobile',
        'funnel-onboarded': 'verified their mobile and finished onboarding',
        'funnel-paid': `finished onboarding and paid the ${FEE_LABEL}`,
        'lost-mobile': 'signed up but did not verify their mobile',
        'lost-onboarding': 'verified their mobile but did not finish onboarding',
        'lost-payment': 'finished onboarding but did not pay',
      }
      return {
        key,
        rows: tutorRows(pick[key] ?? []),
        filter: `who ${words[key] ?? ''} — joined in the last ${days} days (staff, seed, test, hidden, merged and erase-requested accounts left out)`,
        workHref: '/admin/follow-ups',
      }
    }
  }
}

/** "6 tutors paid this month (1–31 Oct 2026)" — the list header. */
export function listHeader(list: OverviewList): string {
  const meta = OVERVIEW_ITEMS[list.key]
  const n = list.rows.length
  return `${n} ${nounFor(meta, n)} ${list.filter}`
}
