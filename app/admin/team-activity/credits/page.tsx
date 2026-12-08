import Link from 'next/link'

import { requireAdminRole, roleSatisfies, SCREEN_ACCESS } from '@/lib/adminAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { formatName } from '@/lib/formatName'
import { loadActiveStaff } from '@/lib/activeStaff'
import { formerStaffName } from '@/lib/formerStaffCore'
import { formatDateTime } from '@/lib/datetime'
import { loadTrackerList, mayViewTracker } from '@/lib/conversionCredit'
import { RULE_LABEL, TRACKER_LIST_LABEL, parseTrackerList } from '@/lib/conversionCreditCore'
import { isMonthKey, monthKeyOf, monthLabel } from '@/lib/staffTargetsCore'
import { teamActivityHref } from '@/lib/teamActivityCore'
import { loadAllRowsStaff } from '@/lib/staffAllRows'
import { MY_DAY_PATH, mayOpenStaffList, mayPickStaff, myDayHref } from '@/lib/myDayCore'
import ReassignCredit from '../ReassignCredit'

// The list behind one number on the PR-28 target tracker (Team activity →
// Paid sign-ups): the paid tutors credited to a staff member Today / This week
// / This month, their follow-ups done, the tutors they followed up. A staff
// member may open only their own lists; Owner, Project Managers, Admin and
// Managers anyone's. The Owner can reassign a credit here (with a reason).
// PR-29: My day's performance table opens these lists too (any period —
// follow-ups and tutors followed up Today / This week as well); every My day
// role may open their OWN lists, and a My day picker (Owner, 'staff.all_rows'
// grant) anyone's. ?from=my-day sends Back to My day.
// Names and dates only — no phone, email or rupees.

export const dynamic = 'force-dynamic'

export default async function CreditListPage({ searchParams }: { searchParams: Promise<{ staff?: string; list?: string; month?: string; from?: string }> }) {
  const actor = await requireAdminRole(...new Set([...SCREEN_ACCESS.tuitionPosting, ...SCREEN_ACCESS.myDay]))
  const sp = await searchParams
  const now = Date.now()
  const month = isMonthKey(sp.month) ? sp.month : monthKeyOf(now)
  const list = parseTrackerList(sp.list)
  const staffId = sp.staff ?? actor.id
  const fromMyDay = sp.from === 'my-day' || !roleSatisfies(actor.adminRole, SCREEN_ACCESS.tuitionPosting)
  const back = fromMyDay ? (sp.staff && sp.staff !== actor.id ? myDayHref(sp.staff) : MY_DAY_PATH) : teamActivityHref('paid', { month })
  const backLabel = fromMyDay ? 'Back to My day' : 'Back to Team activity'
  const allowed = mayOpenStaffList({
    viewerId: actor.id,
    staffId,
    mayPick: mayPickStaff(actor, await loadAllRowsStaff()),
    trackerEveryone: roleSatisfies(actor.adminRole, SCREEN_ACCESS.tuitionPosting) && mayViewTracker(actor, staffId),
  })

  if (!/^[0-9a-f-]{36}$/i.test(staffId) || !allowed) {
    return (
      <div className="space-y-3">
        <p className="rounded-2xl border border-gray-200 bg-white p-4 text-sm font-bold text-tm-red">You can only see your own lists.</p>
        <Link href={back} className="text-xs font-bold text-tm-navy hover:underline">
          {backLabel}
        </Link>
      </div>
    )
  }

  const admin = createAdminClient()
  const [rows, who, staff] = await Promise.all([
    loadTrackerList(staffId, list, month, now),
    admin?.from('profiles').select('full_name, former_staff_at').eq('id', staffId).maybeSingle(),
    // PR-30: the Reassign list is the shared working-staff list (lib/activeStaff).
    actor.adminRole === 'owner' ? loadActiveStaff(admin) : Promise.resolve([]),
  ])
  // Former staff keep their history here, labelled (PR-30).
  const baseName = formatName((who?.data?.full_name as string | null) ?? '') || 'Staff'
  const name = who?.data?.former_staff_at ? formerStaffName(baseName, 'former') : baseName
  const staffOptions = staff.map((s) => ({ id: s.id, name: s.name }))
  const paidList = list === 'today' || list === 'week' || list === 'month'

  return (
    <div className="space-y-4">
      <Link href={back} className="text-xs font-bold text-tm-navy hover:underline">
        {backLabel}
      </Link>
      <h2 className="text-base font-black text-tm-navy">
        {TRACKER_LIST_LABEL[list]} — {name} · {monthLabel(month)}
      </h2>
      <p className="text-[11px] text-slate-700">
        {paidList
          ? 'Paid tutors only (the first approved, not refunded Verification Fee), each credited to one staff member: the referral link first, else the staff member whose last real follow-up was within 14 days before the payment, else nobody (organic).'
          : 'Real follow-ups only: WhatsApp messages and voice notes, calls that reached the tutor, staff notes of a call or WhatsApp. "No answer", opening a profile and "I\'m on it" alone do not count. One per tutor per day.'}
      </p>
      {rows.length === 0 ? (
        <p className="rounded-2xl border border-gray-200 bg-white p-4 text-xs text-gray-600">Nothing here yet. Follow up the tutors in People → Start follow-ups.</p>
      ) : (
        <ul className="divide-y divide-gray-100 rounded-2xl border border-gray-200 bg-white">
          {rows.map((r, i) => (
            <li key={`${r.tutorId}-${i}`} className="space-y-1 p-3 text-xs">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Link href={`/admin/users/${r.tutorId}?from=team-activity`} className="font-bold text-tm-navy hover:underline">
                  {r.name}
                </Link>
                <span className="text-gray-600">{formatDateTime(r.at)}</span>
              </div>
              {paidList && r.rule && (
                <p className="text-[11px] text-gray-600">
                  {RULE_LABEL[r.rule]}
                  {r.rule === 'last_follow_up' && r.detail ? ` · follow-up ${formatDateTime(r.detail)}` : ''}
                </p>
              )}
              {paidList && actor.adminRole === 'owner' && r.paymentId && (
                <ReassignCredit paymentId={r.paymentId} currentStaffId={staffId} staff={staffOptions} />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
