import Link from 'next/link'

import OnItButton from '@/components/admin/OnItButton'
import PaidWelcomeActions from '@/components/admin/PaidWelcomeActions'
import SendStatusImageButton from '@/components/admin/SendStatusImageButton'
import { requireAdminRole, roleMayWrite, roleSatisfies, SCREEN_ACCESS } from '@/lib/adminAuth'
import { formatDateTime } from '@/lib/datetime'
import { loadMyDay } from '@/lib/myDay'
import PerformanceTable from '@/components/admin/PerformanceTable'
import { MY_DAY_PATH, PERF_ROWS, perfListHref, startFollowUpHref } from '@/lib/myDayCore'
import { parseFollowFilter, withJoined } from '@/lib/joinedFilterCore'
import JoinedFilter from '@/components/admin/JoinedFilter'
import { STAGE_LABEL } from '@/lib/tutorPipelineCore'
import { monthKeyOf, perDayLabel } from '@/lib/staffTargetsCore'
import StaffPicker from './StaffPicker'

// Admin → My day (PR-29, owner 8 Dec 2026). Every staff member's own day:
// today's work (new tutor sign-ups, today's paid tutors with Send welcome /
// Send status image, follow-ups due now) and their performance Today / This
// week / This month by the PR-28 credit rules (lib/myDayCore, lib/myDay). The
// Owner — and accounts on the 'staff.all_rows' grant — pick any staff member.
// No rupees; no phone or email.

export const dynamic = 'force-dynamic'

const CARD = 'space-y-3 rounded-2xl border border-gray-200 bg-white p-4'
const LINK_BTN = 'inline-flex min-h-[40px] items-center justify-center rounded-xl px-3 text-[11px] font-bold'

export default async function MyDayPage({ searchParams }: { searchParams: Promise<{ staff?: string; joined?: string; jfrom?: string; jto?: string; sort?: string }> }) {
  const actor = await requireAdminRole(...SCREEN_ACCESS.myDay)
  const sp = await searchParams
  const now = Date.now()
  // PR-30 Part C: the same Joined filter (and sort) as People, on the due lists.
  const filter = { ...parseFollowFilter({ joined: sp.joined, jfrom: sp.jfrom, jto: sp.jto, sort: sp.sort }), q: '' }
  const day = await loadMyDay(actor, sp.staff ?? null, now, filter)
  const own = day.staff.id === actor.id
  const month = monthKeyOf(now)
  const role = actor.adminRole
  const canFollow = roleMayWrite(role, SCREEN_ACCESS.unpaidSignups)
  const canOnIt = roleSatisfies(role, [...new Set([...SCREEN_ACCESS.unpaidSignups, ...SCREEN_ACCESS.signups])])
  const canWelcome = roleSatisfies(role, SCREEN_ACCESS.paidWelcome)
  const canStatus = roleSatisfies(role, SCREEN_ACCESS.statusImage)
  const isOwner = role === 'owner'
  const perf = day.performance
  const dueTotal = day.due.reduce((s, d) => s + d.count, 0)

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <header className="space-y-2">
        <h1 className="text-lg font-black text-tm-navy">{own ? 'My day' : `${day.staff.name}'s day`}</h1>
        <p className="text-xs text-gray-600">Today&apos;s work first, then how the day, week and month are going. Paid tutors only count toward a target.</p>
        {day.mayPick && <StaffPicker options={day.staffOptions} value={day.staff.id} viewerId={actor.id} />}
      </header>

      {/* ------------------------------------------------ new sign-ups today */}
      <section className={CARD} data-my-day="signups">
        <h2 className="text-sm font-black text-tm-navy">New tutor sign-ups today · {day.signups.length}</h2>
        {day.signups.length === 0 ? (
          <p className="text-xs text-gray-600">No new tutors yet today. Work the follow-ups below meanwhile.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {day.signups.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                <div className="min-w-0 space-y-0.5">
                  <Link href={`/admin/users/${s.id}?from=my-day`} className="font-bold text-tm-navy hover:underline">
                    {s.name}
                  </Link>
                  <p className="text-[11px] text-gray-600">
                    {[s.city, formatDateTime(s.signedUpAt), s.stage ? STAGE_LABEL[s.stage] : 'Stage shows in a few minutes'].filter(Boolean).join(' · ')}
                    {s.dueStage ? ' · due now' : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canFollow && (
                    <Link href={startFollowUpHref(s)} className={`${LINK_BTN} bg-tm-navy text-white hover:opacity-90`}>
                      Start follow-up
                    </Link>
                  )}
                  {canOnIt && <OnItButton memberId={s.id} initial={s.onIt} isOwner={isOwner} staff={isOwner ? day.staffOptions : []} compact />}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* --------------------------------------------- today's paid tutors */}
      <section className={CARD} data-my-day="paid">
        <h2 className="text-sm font-black text-tm-navy">Today&apos;s paid tutors · {day.paid.length}</h2>
        <p className="text-[11px] text-gray-600">Send the welcome and the status image to each. Sending the welcome clears them from the Overview &quot;Paid, not welcomed&quot; row.</p>
        {day.paid.length === 0 ? (
          <p className="text-xs text-gray-600">No tutor has paid yet today. Tutors in Approved, fee pending are the closest — start their follow-ups below.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {day.paid.map((p) => (
              <li key={p.id} className="space-y-2 py-3 text-xs">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link href={`/admin/users/${p.id}?from=my-day`} className="font-bold text-tm-navy hover:underline">
                    {p.name}
                  </Link>
                  <span className="text-[11px] text-gray-600">Paid {formatDateTime(p.paidAt)}</span>
                </div>
                {canWelcome ? (
                  <PaidWelcomeActions memberId={p.id} welcome={p.welcome} badge={!!p.statusImageKey} hideStatus />
                ) : (
                  <p className={p.welcome ? 'font-semibold text-tm-green-deep' : 'font-semibold text-tm-red'}>{p.welcome ? 'Welcomed ✓' : 'Not welcomed yet'}</p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {p.statusSentAt ? (
                    <span className="font-semibold text-tm-green-deep" data-status-sent="">
                      Status image sent ✓ {formatDateTime(p.statusSentAt)}
                    </span>
                  ) : (
                    <span className="font-semibold text-tm-red">Status image not sent</span>
                  )}
                  {canStatus && p.statusImageKey && <SendStatusImageButton memberId={p.id} name={p.name} imageKey={p.statusImageKey} compact />}
                  {!p.statusImageKey && <span className="text-[11px] text-gray-600">Status image: after the CNIC and the profile photo are approved.</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ------------------------------------------------- follow-ups due now */}
      <section className={CARD} data-my-day="due">
        <h2 className="text-sm font-black text-tm-navy">Follow-ups due now · {dueTotal}</h2>
        <JoinedFilter
          basePath={MY_DAY_PATH}
          keep={{ staff: own ? undefined : day.staff.id }}
          sel={filter.joined}
          sort={filter.sort}
          counts={day.joinedCounts}
          idPrefix="my-day-joined"
        />
        {dueTotal === 0 ? (
          <p className="text-xs text-gray-600">
            {filter.joined
              ? 'Nobody who joined then is due right now. Choose Any time to see everyone due.'
              : 'Nobody is due right now. New sign-ups above are the next people to reach.'}
          </p>
        ) : (
          <ul className="space-y-3">
            {day.due
              .filter((d) => d.count > 0)
              .map((d) => (
                <li key={d.stage} className="space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold text-slate-800">
                      {d.label} · {d.count}
                    </p>
                    {canFollow && (
                      <Link href={withJoined(`/admin/users/follow-up-mode?stage=${d.stage}`, filter.joined, filter.sort)} className={`${LINK_BTN} bg-tm-navy text-white hover:opacity-90`}>
                        Start follow-ups
                      </Link>
                    )}
                  </div>
                  <p className="text-[11px] text-gray-600">
                    Next:{' '}
                    {d.first.map((t, i) => (
                      <span key={t.id}>
                        {i > 0 && ', '}
                        <Link href={`/admin/users/${t.id}?from=my-day`} className="font-semibold text-tm-navy hover:underline">
                          {t.name}
                        </Link>
                      </span>
                    ))}
                    {d.count > d.first.length ? ` and ${d.count - d.first.length} more` : ''}
                  </p>
                </li>
              ))}
          </ul>
        )}
      </section>

      {/* -------------------------------------------------------- performance */}
      <section className={CARD} data-my-day="performance">
        <h2 className="text-sm font-black text-tm-navy">Performance</h2>
        {!perf ? (
          <p className="text-xs text-gray-600">The numbers did not load. Refresh the page in a minute.</p>
        ) : (
          <>
            <PerformanceTable periods={perf.figures.periods} previous={perf.figures.previous} href={(l) => perfListHref(day.staff.id, l, month)} />
            <ul className="space-y-1 text-[11px] text-gray-600">
              {PERF_ROWS.map((r) => (
                <li key={r.key}>
                  <strong className="text-slate-700">{r.label}:</strong> {r.hint}
                </li>
              ))}
            </ul>
            <div className="space-y-1 border-t border-gray-100 pt-2 text-xs text-slate-700" data-my-day="target">
              {perf.pace.target != null ? (
                <p>
                  Target this month <strong className="tabular-nums">{perf.pace.target}</strong> paid tutors · done{' '}
                  <strong className="tabular-nums">{perf.figures.month}</strong>
                  {perf.pace.pct != null && <> ({perf.pace.pct}%)</>}
                  {perf.pace.reached ? ' · reached ✓' : perf.pace.neededPerDay != null ? <> · needed per day <strong className="tabular-nums">{perDayLabel(perf.pace.neededPerDay)}</strong></> : null}
                </p>
              ) : (
                <p>No target set for this month. Paid tutors credited this month: {perf.figures.month}.</p>
              )}
              <p>
                Daily average <strong className="tabular-nums">{perDayLabel(perf.figures.dailyAverage)}</strong> · Projected month total{' '}
                <strong className="tabular-nums">{perf.figures.projected}</strong>
              </p>
              {isOwner && perf.realistic != null && (
                <p className="text-gray-600">
                  Realistic target (only you see this): <strong className="tabular-nums text-slate-800">{perf.realistic}</strong>
                  {perf.realistic > 0 && <> · projection {perf.figures.projected >= perf.realistic ? 'meets it' : `is ${perf.realistic - perf.figures.projected} short`}</>}
                </p>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  )
}
