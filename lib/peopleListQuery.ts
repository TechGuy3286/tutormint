// lib/peopleListQuery.ts
//
// The ONE description of the list a People tab shows (owner, 16 Nov 2026):
// which stored list, which fixed tags, which chips, the sign-up day window, the
// search and the order. People (app/admin/users/PeopleTabs.tsx) draws it and
// Export CSV (app/api/admin/users/export) exports it — the same query, so the
// file holds exactly the rows the chips and search are showing.
//
// Pure (no database): the caller runs it through listPage / admin_list_page.

import type { FilterRow } from '@/components/admin/OverviewCardGrid'
import { PLAN_FILTER } from '@/lib/upgradePlanCore'
import { peopleList, windowRange } from '@/lib/adminSummaryCore'
import { PARENT_CHIPS, peopleFixed } from '@/lib/peopleDirectoryCore'
import {
  CHIP_HINT,
  FU_BUCKET_LABEL,
  FU_BUCKETS,
  FU_DONE,
  FU_TRIED,
  FU_TRIED_LABEL,
  FU_APPROVED_TODAY,
  FU_APPROVED_TODAY_LABEL,
  isFollowStage,
  PIPE_STAGES,
  REUPLOADED,
  PAID_UNVERIFIED,
  PAID_UNVERIFIED_LABEL,
  UPLOADED_UNPAID,
  UPLOADED_UNPAID_LABEL,
  STAGE_LABEL,
  tutorStageFromAddress,
} from '@/lib/tutorPipelineCore'
import { REUPLOADED_LABEL } from '@/lib/tutorPipelineCardCore'
import { DROPOFF_STEPS } from '@/lib/onboardingDropoffCore'
import { MOBILE_FILTER_PARAM, MOBILE_UNVERIFIED, MOBILE_UNVERIFIED_HINT, MOBILE_UNVERIFIED_LABEL } from '@/lib/mobileVerifyCore'
import { DOCS_DUE_LABEL, DOCS_DUE_TAG, DOCS_PAUSED_LABEL, DOCS_PAUSED_TAG } from '@/lib/docPeriodCore'
import { isSignupWindow, type SignupWindow } from '@/lib/staffOutreachCore'
import { pickChips } from '@/lib/cardGridPagingCore'
import { joinedSpan, listOrderFor, parseJoined, parseSort, type JoinedSel, type JoinSort } from '@/lib/joinedFilterCore'

type Sp = Record<string, string | string[] | undefined>
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)

export type PeopleListQuery = {
  list: string
  isTutors: boolean
  rows: FilterRow[]
  sel: Record<string, string>
  stageSel: string
  followRow: boolean
  showNi: boolean
  signed: SignupWindow | null
  view: 'real' | 'all' | 'deleted' | 'erase'
  fixed: Record<string, unknown>
  since: string | null
  until: string | null
  q: string
  order: 'pos' | 'sort_asc' | 'joined_desc' | 'joined_asc'
  /** The chip rows as admin_list_page takes them. */
  rowQuery: { param: string; value: string }[]
  /** PR-30: the Joined filter (null = any time; never with ?signed) and the sort. */
  joined: JoinedSel | null
  sort: JoinSort | null
}

/** The list a Tutors or Parents tab shows for this address. */
export function peopleListQuery(
  tab: 'tutors' | 'parents',
  sp: Sp,
  opts: { showAll: boolean; showDeleted: boolean; nowMs?: number },
): PeopleListQuery {
  const isTutors = tab === 'tutors'
  const { showAll } = opts
  // Erase requested (PR-04) is a grey chip like Deleted: no stage or follow-up rows.
  const showErase = !opts.showDeleted && one(sp.erase) === '1'
  const showDeleted = opts.showDeleted || showErase
  // Opened with no filter in the address, staff land on Approved, fee pending ·
  // Not followed up (owner, 9 Nov 2026); any filter in the address wins.
  const stageSel = isTutors ? tutorStageFromAddress(sp) : 'all'
  const followRow = isTutors && !showDeleted && isFollowStage(stageSel)
  const rows: FilterRow[] = isTutors
    ? [
        {
          param: 'stage',
          // An array tag: the stage, plus 'reuploaded' after a re-upload (owner, 15 Nov 2026).
          sqlParam: 'stages',
          label: 'Stage',
          keepFirst: true,
          options: [
            { key: 'all', label: 'All', hint: CHIP_HINT.all },
            ...PIPE_STAGES.map((s) => ({ key: s, label: STAGE_LABEL[s], hint: CHIP_HINT[s] })),
            { key: REUPLOADED, label: REUPLOADED_LABEL, hint: CHIP_HINT.reuploaded },
            { key: PAID_UNVERIFIED, label: PAID_UNVERIFIED_LABEL, hint: CHIP_HINT.paidUnverified },
            // PR-42: the document period (paid tutors who signed up from 1 Jan 2027).
            { key: DOCS_DUE_TAG, label: DOCS_DUE_LABEL, hint: CHIP_HINT.docsDue, hideWhenZero: true },
            { key: DOCS_PAUSED_TAG, label: DOCS_PAUSED_LABEL, hint: CHIP_HINT.docsPaused, hideWhenZero: true },
            // PR-37: low priority, last — unpaid uploads, reviewed after payment.
            { key: UPLOADED_UNPAID, label: UPLOADED_UNPAID_LABEL, hint: CHIP_HINT.uploadedUnpaid },
          ],
        },
        // PR-42 Part D: "Stopped at: <step>" — unpaid tutors, the step order of
        // the flow (lib/onboardingDropoffCore, the same rule as Insights).
        ...(stageSel !== 'paid' && !showDeleted
          ? [
              {
                param: 'stop',
                label: 'Stopped at',
                options: [
                  { key: 'all', label: 'Any step', hint: 'Every tutor, whatever onboarding step they stopped at.' },
                  ...DROPOFF_STEPS.map((s) => ({
                    key: s.key,
                    label: s.label,
                    hint: `Unpaid tutors whose first unfinished onboarding step is: ${s.label}.`,
                    hideWhenZero: true,
                  })),
                ],
              },
            ]
          : []),
        // PR-43 Part C: "Mobile not verified" (newest sign-ups first).
        ...(showDeleted ? [] : [{ param: MOBILE_FILTER_PARAM, label: 'Mobile', options: [{ key: 'all', label: 'All', hint: 'Every member, whether their mobile is verified or not.' }, { key: MOBILE_UNVERIFIED, label: MOBILE_UNVERIFIED_LABEL, hint: MOBILE_UNVERIFIED_HINT }] }]),
        // People → Paid (owner, 10 Nov 2026): All paid · Verified · Premium · Featured.
        ...(stageSel === 'paid' && !showDeleted
          ? [{ param: 'plan', label: 'Plan', options: PLAN_FILTER.map((p) => ({ key: p.key, label: p.label })) }]
          : []),
        ...(followRow
          ? [
              {
                // Due now · 1st · 2nd · 3rd+ (owner, 15 Nov 2026); an old
                // ?fu=done still lists everyone followed up (a hidden chip).
                param: 'fu',
                sqlParam: 'fus',
                label: 'Follow-up',
                options: [
                  ...FU_BUCKETS.map((b) => ({ key: b, label: FU_BUCKET_LABEL[b], hint: CHIP_HINT[b] })),
                  // Approved, fee pending: "Tried to pay (N)" — due now only (PR-02).
                  // "Approved today (N)" (PR-07) — approved today, never contacted, due now.
                  ...(stageSel === 'approved'
                    ? [
                        { key: FU_APPROVED_TODAY, label: FU_APPROVED_TODAY_LABEL, hint: CHIP_HINT.approvedToday },
                        { key: FU_TRIED, label: FU_TRIED_LABEL, hint: CHIP_HINT.tried },
                      ]
                    : []),
                  { key: FU_DONE, label: 'Followed up (all)', hidden: true },
                ],
              },
            ]
          : []),
      ]
    : [
        {
          param: 'posted',
          label: 'Tuitions',
          options: [
            { key: 'all', label: 'All' },
            { key: 'posted', label: 'Posted a tuition' },
            { key: 'notposted', label: 'Not posted yet' },
          ],
        },
        {
          param: 'pv',
          label: 'Verification',
          options: [{ key: 'all', label: 'All' }, ...PARENT_CHIPS.map((c) => ({ key: c.key, label: c.label, hideWhenZero: c.key === 'rejected' }))],
        },
        // PR-43 Part C: "Mobile not verified" (newest sign-ups first).
        ...(showDeleted ? [] : [{ param: MOBILE_FILTER_PARAM, label: 'Mobile', options: [{ key: 'all', label: 'All', hint: 'Every member, whether their mobile is verified or not.' }, { key: MOBILE_UNVERIFIED, label: MOBILE_UNVERIFIED_LABEL, hint: MOBILE_UNVERIFIED_HINT }] }]),
      ]

  // Not interested (tutors): off every list, under its own grey chip with Undo.
  const showNi = isTutors && one(sp.ni) === '1' && !showDeleted
  // "Signed up today, not paid" from the Overview: a sign-up day, unpaid only.
  const signedRaw = one(sp.signed)
  const signed: SignupWindow | null = isTutors && isSignupWindow(signedRaw) ? signedRaw : null
  const range = signed ? windowRange(signed, opts.nowMs ?? Date.now()) : null
  // PR-30 Part C: Joined (Pakistan days, the lib/counts windows) narrows the
  // list like the sign-up day does; the Overview's ?signed day wins when both.
  const joined = signed ? null : parseJoined(sp)
  const joinedRange = joined ? joinedSpan(joined, opts.nowMs ?? Date.now()) : null
  const sort = parseSort(sp)
  const view = showErase ? 'erase' : opts.showDeleted ? 'deleted' : showAll ? 'all' : 'real'
  const fixed: Record<string, unknown> = {
    ...peopleFixed(view),
    // (The sign-up day view lists every unpaid tutor of that day, Not interested included — the card's count.)
    ...(isTutors && view === 'real' && !signed ? { ni: showNi } : {}),
    ...(signed ? { paid: 'unpaid' } : {}),
  }
  const q = one(sp.q) ?? ''
  const sel = pickChips(rows, isTutors ? { ...sp, stage: stageSel } : sp)
  // A numbered follow-up chip lists soonest due first; Waiting oldest upload first.
  // Approved, fee pending keeps the stored order in every chip: newest approval
  // first, contacted in the last 3 days at the bottom (owner, 15 Nov 2026).
  const stageOrder: 'pos' | 'sort_asc' =
    isTutors && ((followRow && sel.fu !== 'not' && sel.stage !== 'approved') || sel.stage === 'waiting') ? 'sort_asc' : 'pos'
  // PR-30: Newest / Oldest first (sign-up time) replaces the stage's order.
  // PR-43: "Mobile not verified" lists the newest sign-ups first unless a sort is chosen.
  const order = listOrderFor(sort) ?? (sel[MOBILE_FILTER_PARAM] === MOBILE_UNVERIFIED ? 'joined_desc' : stageOrder)
  return {
    list: peopleList(isTutors ? 'tutor' : 'parent'),
    isTutors,
    rows,
    sel,
    stageSel,
    followRow,
    showNi,
    signed,
    view,
    fixed,
    since: range?.since ?? (joinedRange ? new Date(joinedRange.start).toISOString() : null),
    until: range?.until ?? (joinedRange ? new Date(joinedRange.end).toISOString() : null),
    q,
    order,
    // "Any step" is no filter at all, so it adds nothing to the query (PR-42).
    rowQuery: rows
      .map((r) => ({ param: r.sqlParam ?? r.param, value: sel[r.param] ?? r.options[0].key }))
      .filter((q) => !((q.param === 'stop' || q.param === MOBILE_FILTER_PARAM) && q.value === 'all')),
    joined,
    sort,
  }
}

/** The address keys a People list depends on — carried onto Export CSV. */
export const PEOPLE_LIST_KEYS = ['tab', 'all', 'deleted', 'erase', 'ni', 'signed', 'stage', 'plan', 'stop', 'mob', 'fu', 'posted', 'pv', 'q', 'joined', 'jfrom', 'jto', 'sort'] as const

/** The Export CSV link for the list on screen: the same address keys, nothing else. */
export function peopleExportHref(tab: 'tutors' | 'parents' | 'staff', sp: Sp): string {
  const params = new URLSearchParams()
  params.set('tab', tab)
  if (tab !== 'staff') {
    for (const k of PEOPLE_LIST_KEYS) {
      if (k === 'tab') continue
      const v = one(sp[k])
      if (v != null && v !== '') params.set(k, v)
    }
  }
  return `/api/admin/users/export?${params.toString()}`
}
