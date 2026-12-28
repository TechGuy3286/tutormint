import { shownEmail } from '@/lib/actorLabelCore'
import Link from 'next/link'
import { tuitionPath } from '@/lib/slugs'
import { notFound } from 'next/navigation'
import { ExternalLink, Flag, MapPin, Wallet, Clock, GraduationCap, Phone, Mail, Globe, Pencil, MessageCircle } from 'lucide-react'
import AdminAvatar from '@/components/admin/AdminAvatar'
import BadgeRow from '@/components/badges/BadgeRow'
import TimeAgo from '@/components/TimeAgo'
import { requireAdminRole, SCREEN_ACCESS, roleMayWrite, roleSatisfies } from '@/lib/adminAuth'
import MatchingTutorsBox from '@/components/admin/MatchingTutorsBox'
import { NOT_OPEN_LINE } from '@/lib/matchingTutorsCore'
import { backendSupportMayEditTuition } from '@/lib/adminAccessCore'
import { tuitionPosters } from '@/lib/supervisorScope'
import { postedAsParent } from '@/lib/convertAccountCore'
import { createAdminClient } from '@/lib/supabase/admin'
import { listedTutorIds } from '@/lib/directoryStatus'
import { badgesForPlan } from '@/lib/entitlements'
import { budgetLabel } from '@/lib/feeBands'
import { applicationStatus, jobType } from '@/lib/display'
import StatusChip from '@/components/admin/StatusChip'
import FeeMissingChip from '@/components/admin/FeeMissingChip'
import { hasFee } from '@/lib/jobFieldsCore'
import { COMPLAINT_LABEL, COMPLAINT_REASON, WITHDRAWN_LABEL, WITHDRAWN_REASON } from '@/lib/contactWithdrawCore'
import { formatDate } from '@/lib/datetime'
import { formatPkMobile, normalisePkMobile } from '@/lib/phone'
import { normaliseStoredContact } from '@/lib/jobContactCore'

import JobActions from './JobActions'
import ExtendPause from './ExtendPause'
import { loadPauseAfterDays } from '@/lib/tuitionPauseSetting'
import { extensionDays, pauseDueAtMs } from '@/lib/tuitionStatus'
import NotifyContact from './NotifyContact'
import AdminWhatsAppLink from '@/components/admin/AdminWhatsAppLink'
import { formatName } from '@/lib/formatName'
import { subjectLabels } from '@/lib/jobs'
import { gradeSubjectsLine } from '@/lib/gradeSubjects'
import { tidyTitle } from '@/lib/cleanTitle'

// One tuition, as staff.
//
// The ad as parents see it, who posted it, everyone who applied and where each
// stands, the hire if there is one, and any reports filed against it. That is
// the whole of what somebody needs to answer a support message about a job
// without opening a database client.
//
// Reports are shown WITHOUT message bodies. CLAUDE.md's privacy line is that
// chat content loads only on /admin/reports, for reports whose target is a
// thread, and only there -- so this links to the report rather than inlining
// what was said.

export const dynamic = 'force-dynamic'

export default async function AdminJobDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireAdminRole(...SCREEN_ACCESS.jobs)
  const { id } = await params

  const admin = createAdminClient()
  if (!admin) {
    return (
      <p className="rounded-xl border border-tm-red/30 bg-tm-tint-red p-4 text-xs font-bold text-tm-red">
        SUPABASE_SERVICE_ROLE_KEY is not configured on the server.
      </p>
    )
  }

  // Accept either the uuid or the human reference, because the reference is
  // what a parent quotes in a support message.
  const isUuid = /^[0-9a-f-]{36}$/i.test(id)
  const { data: job } = await admin
    .from('jobs')
    .select(
      'id, job_tx_id, ref_id, public_slug, parent_id, title, description, subjects, class_level, city, area, teaching_mode, budget_pkr, budget_min_pkr, budget_max_pkr, timings, status, hidden_reason, is_featured, hired_tutor_id, created_at, closed_at, grade_subjects, resumed_at, pause_extend_days, pause_extend_base',
    )
    .eq(isUuid ? 'id' : 'job_tx_id', id)
    .maybeSingle()

  if (!job) notFound()

  // Subjects per grade (owner, 7 Oct 2026), labelled from the taxonomy ids.
  const gradeGroupsRaw = Array.isArray(job.grade_subjects) ? (job.grade_subjects as { grade: string; masterIds: number[] }[]) : []
  const gradeGroups = await Promise.all(
    gradeGroupsRaw.map(async (g) => ({ grade: g.grade, subjects: await subjectLabels(g.masterIds ?? []) })),
  )
  const subjectsByGrade = gradeSubjectsLine(gradeGroups)

  const [{ data: apps }, { data: parent }, { data: reports }] = await Promise.all([
    admin
      .from('applications')
      .select('id, tutor_id, status, message, created_at')
      .eq('job_id', job.id)
      .order('created_at', { ascending: false }),
    admin
      .from('profiles')
      .select('id, role, full_name, email, avatar_url, city, cnic_verified_at, address_verified_at, is_suspended, is_team_account, profile_completion')
      .eq('id', job.parent_id as string)
      .maybeSingle(),
    admin
      .from('reports')
      .select('id, reason, status, created_at')
      .eq('target_type', 'job')
      .eq('target_id', job.id)
      .order('created_at', { ascending: false }),
  ])

  const tutorIds = Array.from(
    new Set((apps ?? []).map((a) => a.tutor_id as string).filter(Boolean)),
  )

  const [{ data: tutorProfiles }, { data: tutorRows }, { data: parentSubs }] = await Promise.all([
    tutorIds.length > 0
      ? admin.from('profiles').select('id, full_name, avatar_url').in('id', tutorIds)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    tutorIds.length > 0
      ? admin.from('tutor_profiles').select('id, slug, gender').in('id', tutorIds)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    admin
      .from('subscriptions')
      .select('plan_code')
      .eq('user_id', job.parent_id as string)
      .eq('status', 'active')
      .gt('expires_at', new Date().toISOString()),
  ])

  const tutorName = new Map((tutorProfiles ?? []).map((p) => [p.id as string, formatName(p.full_name as string | null)]))
  const tutorAvatar = new Map(
    (tutorProfiles ?? []).map((p) => [p.id as string, (p.avatar_url as string) ?? null]),
  )
  const tutorGenderOf = new Map((tutorRows ?? []).map((t) => [t.id as string, (t.gender as string | null) ?? null]))
  const tutorSlug = new Map((tutorRows ?? []).map((t) => [t.id as string, t.slug as string]))
  // Which applicants are actually LISTED (PR39): a "View public profile" link is
  // shown only for these, so it never 404s on an unlisted applicant. One query.
  const listedApplicants = await listedTutorIds(tutorIds)

  const parentVerified = !!parent?.cnic_verified_at && !!parent?.address_verified_at
  // PR105-B §1 — a parent's Verified badge needs CNIC verified.
  const parentBadges = badgesForPlan(
    (parentSubs ?? [])[0]?.plan_code as string | undefined,
    parentVerified,
    !!parent?.cnic_verified_at,
  )

  const canAct = roleMayWrite(actor.adminRole, SCREEN_ACCESS.jobsMutate)
  // PR-31: the pause date — the Owner's setting + their Extend on this clock.
  const liveDays = await loadPauseAfterDays()
  const clockBase = (job.resumed_at as string | null) ?? (job.created_at as string)
  const extension = { days: job.pause_extend_days as number | null, base: job.pause_extend_base as string | null }
  // Team-posted tuitions are editable (owner PR9 §2.1) by the roles that post
  // them; a parent's own job is not (§2.3).
  const isTeamPosted = !!parent?.is_team_account
  // Backend Support sees every tuition but edits only those it posted (owner,
  // 3 Nov 2026); the routes refuse the rest (refuseBackendSupportTuitions).
  const ownPostOk =
    actor.adminRole !== 'backend_support' ||
    backendSupportMayEditTuition(actor, (await tuitionPosters([job.id as string])).get(job.id as string) ?? null)
  const canEditTeam = isTeamPosted && ownPostOk && roleMayWrite(actor.adminRole, SCREEN_ACCESS.jobsPost)
  const hired = (apps ?? []).find((a) => a.tutor_id === job.hired_tutor_id)

  // Seeded-tuition contact (job_contacts): the real parent behind an
  // admin-posted job. Read here with the same service-role client; this is the
  // one screen besides the tutor-facing job page that ever sees it.
  const { data: contactRow } = await admin
    .from('job_contacts')
    .select('contact_name, contact_phone, contact_whatsapp, contact_email, contact_address, contact_social')
    .eq('job_id', job.id)
    .maybeSingle()
  const contact = normaliseStoredContact(contactRow as Parameters<typeof normaliseStoredContact>[0])
  const contactName = contact?.contact_name ?? null
  // Number first (owner, 31 Oct 2026): the parent account this number belongs to.
  const { data: linkRow } = await admin.from('job_contacts').select('parent_account_id').eq('job_id', job.id).maybeSingle()
  const linkedParentId = (linkRow?.parent_account_id as string | null) ?? null
  const { data: linkedParent } = linkedParentId
    ? await admin.from('profiles').select('id, full_name').eq('id', linkedParentId).maybeSingle()
    : { data: null }
  const contactMsisdn = normalisePkMobile(contact?.contact_phone ?? null)
  const contactWaMsisdn = normalisePkMobile(contact?.contact_whatsapp ?? null)

  return (
    <div className="space-y-4">
      <header className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          {job.ref_id && (
            <span className="rounded-md bg-tm-tint-navy px-2 py-0.5 text-xs font-black tabular-nums text-tm-navy">
              {job.ref_id as string}
            </span>
          )}
          <h2 className="text-xl font-black text-tm-navy">{tidyTitle(job.title as string | null)}</h2>
          {job.is_featured && (
            <span className="rounded-full bg-tm-gold px-2 py-0.5 text-[10px] font-black text-tm-navy">
              Featured
            </span>
          )}
          <StatusChip status={job.status as string} />
          {job.status === 'open' && !hasFee(job.budget_min_pkr as number | null, job.budget_max_pkr as number | null, job.budget_pkr as number | null) && <FeeMissingChip />}
          {job.hidden_reason === COMPLAINT_REASON && (
            <span className="rounded-full bg-tm-tint-gold px-2 py-0.5 text-[11px] font-bold text-tm-gold-ink">{COMPLAINT_LABEL}</span>
          )}
          {job.hidden_reason === WITHDRAWN_REASON && (
            <span className="rounded-full bg-tm-tint-red px-2 py-0.5 text-[11px] font-bold text-tm-red">{WITHDRAWN_LABEL}</span>
          )}
        </div>
        <p className="font-mono text-[11px] text-gray-500">{(job.job_tx_id as string) ?? job.id}</p>
        {job.status === 'open' && (
          <ExtendPause
            jobId={job.id as string}
            pauseAt={new Date(pauseDueAtMs(clockBase, liveDays, extension)).toISOString()}
            extendedDays={extensionDays(clockBase, extension)}
            canExtend={actor.adminRole === 'owner'}
          />
        )}
        {/* The public address, so "why can nobody see my job" can be answered
            by looking at the page itself. Shown for a closed tuition too --
            that URL answers 410, and seeing that IS the answer to the
            question. */}
        {job.public_slug ? (
          <Link
            href={tuitionPath({
              public_slug: job.public_slug as string,
              city: job.city as string | null,
            })}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-[32px] items-center gap-1 text-[11px] font-bold text-tm-red hover:underline"
          >
            Open the public page
            <ExternalLink size={11} aria-hidden />
          </Link>
        ) : null}
        {canEditTeam && (
          <div>
            <Link
              href={`/admin/jobs/${job.id}/edit`}
              className="mt-1 inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-tm-navy px-3 text-xs font-bold text-white transition-colors hover:bg-tm-navy-hover"
            >
              <Pencil size={13} aria-hidden />
              Edit tuition
            </Link>
          </div>
        )}
      </header>

      {/* ------------------------------------------------ the ad as posted */}
      <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4 sm:p-5">
        <h2 className="text-xs font-black uppercase tracking-wide text-gray-500">
          The tuition, as parents see it
        </h2>
        <dl className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-700">
          {(job.area || job.city) && (
            <dd className="inline-flex items-center gap-1">
              <MapPin size={12} className="text-gray-500" aria-hidden />
              {[job.area, job.city].filter(Boolean).join(', ')}
            </dd>
          )}
          {job.class_level && (
            <dd className="inline-flex items-center gap-1">
              <GraduationCap size={12} className="text-gray-500" aria-hidden />
              {job.class_level as string}
            </dd>
          )}
          {jobType(job.teaching_mode as string) && (
            <dd>{jobType(job.teaching_mode as string)}</dd>
          )}
          {budgetLabel(
            job.budget_min_pkr as number | null,
            job.budget_max_pkr as number | null,
            job.budget_pkr as number | null,
          ) && (
            <dd className="inline-flex items-center gap-1 font-black text-tm-navy">
              <Wallet size={12} className="text-gray-500" aria-hidden />
              {budgetLabel(
                job.budget_min_pkr as number | null,
                job.budget_max_pkr as number | null,
                job.budget_pkr as number | null,
              )}
            </dd>
          )}
          {job.timings && <dd>{job.timings as string}</dd>}
          <dd className="inline-flex items-center gap-1 text-gray-500">
            <Clock size={12} aria-hidden />
            <TimeAgo iso={job.created_at as string} />
          </dd>
        </dl>

        {subjectsByGrade && (
          <p className="text-xs text-slate-700">
            <span className="font-bold text-tm-navy">Subjects by grade: </span>
            {subjectsByGrade}
          </p>
        )}
        {Array.isArray(job.subjects) && (job.subjects as string[]).length > 0 && (
          <div className="flex flex-wrap gap-1">
            {(job.subjects as string[]).map((s) => (
              <span
                key={s}
                className="rounded-full bg-tm-bg px-2 py-0.5 text-[10px] font-semibold text-slate-700"
              >
                {s}
              </span>
            ))}
          </div>
        )}

        {job.description ? (
          <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700">
            {job.description as string}
          </p>
        ) : (
          <p className="text-xs text-gray-500">No description.</p>
        )}
      </section>

      {/* --------------------------------------------------------- parent */}
      <section className="space-y-2 rounded-2xl border border-gray-200 bg-white p-4 sm:p-5">
        <h2 className="text-xs font-black uppercase tracking-wide text-gray-500">Posted by</h2>
        {parent ? (
          <div className="flex items-start gap-3">
            <AdminAvatar
              name={formatName(parent.full_name as string | null)}
              src={(parent.avatar_url as string) ?? null}
              className="h-11 w-11 shrink-0 text-xs"
              decorative
            />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                {/* In admin the name goes to the ADMIN member page, and the
                    public page is a separate, explicit link -- so nobody
                    clicks a name expecting moderation tools and lands on a
                    marketing page, or the reverse. */}
                <Link
                  href={`/admin/users/${parent.id}`}
                  className="text-sm font-black text-tm-navy hover:text-tm-red hover:underline"
                >
                  {formatName(parent.full_name as string | null)}
                </Link>
                {parentBadges.length > 0 && <BadgeRow badges={parentBadges} size="sm" />}
                {/* The account was later changed to a tutor account (owner, 23 Oct 2026). */}
                {postedAsParent(parent.role as string | null) && (
                  <span className="rounded-full bg-tm-tint-gold px-2 py-0.5 text-[10px] font-bold text-tm-gold-ink">Posted as a parent</span>
                )}
                {parent.is_suspended && (
                  <span className="rounded-full bg-tm-tint-red px-2 py-0.5 text-[10px] font-black text-tm-red">
                    Suspended
                  </span>
                )}
              </div>
              <p className="text-[11px] text-gray-500">{shownEmail(parent.email as string | null)}</p>
              <Link
                href={`/parent/${parent.id}`}
                className="inline-flex min-h-[28px] items-center gap-1 text-[11px] font-bold text-tm-red hover:underline"
              >
                View public profile
                <ExternalLink size={11} aria-hidden />
              </Link>
              {/* A parent-posted tuition: the parent's situation message, like
                  every parent WhatsApp button (owner, 27 Oct 2026). A
                  team-posted tuition keeps "Message parent (WhatsApp)" below. */}
              {!isTeamPosted && (
                <AdminWhatsAppLink
                  memberId={parent.id as string}
                  from="tuition"
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-tm-green-deep px-3 text-[11px] font-bold text-white hover:bg-tm-green-deep-hover"
                >
                  <MessageCircle aria-hidden size={13} />
                  WhatsApp parent
                </AdminWhatsAppLink>
              )}
            </div>
          </div>
        ) : (
          <p className="text-xs text-gray-500">That parent account no longer exists.</p>
        )}
      </section>

      {/* ----------------------------------------- seeded parent contact */}
      {contact && (
        <section className="space-y-3 rounded-2xl border border-tm-green-deep/30 bg-tm-tint-green p-4 sm:p-5">
          <h2 className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-tm-green-deep">
            <Phone aria-hidden size={12} />
            Parent&rsquo;s contact
          </h2>
          <p className="text-[11px] leading-relaxed text-slate-700">
            TutorMint staff posted this tuition for the parent. Tutors see this contact masked; it&rsquo;s
            shown in full only after a tutor taps &ldquo;View number&rdquo;, which uses 1 application from
            their monthly allowance. Never shown to another parent, never public (not indexed, not in the
            sitemap or structured data).
          </p>
          <dl className="space-y-1 text-xs">
            {linkedParent && (
              <div className="flex items-center gap-2">
                <dt className="font-semibold text-gray-600">Parent account:</dt>
                <dd>
                  <Link href={`/admin/users/${linkedParent.id as string}`} className="font-black text-tm-navy underline">
                    {formatName((linkedParent.full_name as string | null) ?? '') || 'Parent'}
                  </Link>
                </dd>
              </div>
            )}
            {contactName && (
              <div className="flex items-center gap-2">
                <dt className="sr-only">Name</dt>
                <dd className="font-black text-tm-navy">{contactName}</dd>
              </div>
            )}
            {contactMsisdn && (
              <div className="flex items-center gap-2">
                <Phone aria-hidden size={13} className="shrink-0 text-tm-green-deep" />
                <dd className="font-mono text-slate-700">{formatPkMobile(contactMsisdn)}</dd>
              </div>
            )}
            {contactWaMsisdn && (
              <div className="flex items-center gap-2">
                <Phone aria-hidden size={13} className="shrink-0 text-tm-green-deep" />
                <dd className="font-mono text-slate-700">{formatPkMobile(contactWaMsisdn)} (WhatsApp)</dd>
              </div>
            )}
            {contact.contact_email && (
              <div className="flex items-center gap-2">
                <Mail aria-hidden size={13} className="shrink-0 text-tm-green-deep" />
                <dd className="text-slate-700">{contact.contact_email}</dd>
              </div>
            )}
            {contact.contact_address && (
              <div className="flex items-start gap-2">
                <MapPin aria-hidden size={13} className="mt-0.5 shrink-0 text-tm-green-deep" />
                <dd className="text-slate-700">{contact.contact_address}</dd>
              </div>
            )}
            {contact.contact_social && (
              <div className="flex items-start gap-2">
                <Globe aria-hidden size={13} className="mt-0.5 shrink-0 text-tm-green-deep" />
                <dd className="break-all text-slate-700">{contact.contact_social}</dd>
              </div>
            )}
          </dl>
          {contactMsisdn && ownPostOk && <NotifyContact jobId={job.id as string} />}
        </section>
      )}

      {/* ----------------------------------------------------- applicants */}
      <section className="space-y-2 rounded-2xl border border-gray-200 bg-white p-4 sm:p-5">
        <h2 className="text-xs font-black uppercase tracking-wide text-gray-500">
          Applicants ({(apps ?? []).length})
          {hired && <span className="ml-2 text-tm-green-deep">· hired</span>}
        </h2>

        {(apps ?? []).length === 0 ? (
          <p className="text-xs text-gray-500">Nobody has applied yet.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {(apps ?? []).map((a) => {
              const tid = a.tutor_id as string
              const slug = tutorSlug.get(tid)
              const isHired = tid === job.hired_tutor_id
              return (
                <li key={a.id as string} className="flex items-start gap-3 py-2.5">
                  <AdminAvatar
                    name={tutorName.get(tid) ?? 'Tutor'}
                    src={tutorAvatar.get(tid) ?? null}
                    gender={tutorGenderOf.get(tid)}
                    className="h-9 w-9 shrink-0 text-[10px]"
                    decorative
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/admin/users/${tid}`}
                        className="text-xs font-black text-tm-navy hover:text-tm-red hover:underline"
                      >
                        {tutorName.get(tid) ?? 'Tutor'}
                      </Link>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-black ${
                          isHired
                            ? 'bg-tm-tint-green text-tm-green-deep'
                            : 'bg-tm-bg text-slate-700'
                        }`}
                      >
                        {isHired ? 'Hired' : applicationStatus(a.status as string)}
                      </span>
                      {slug && listedApplicants.has(tid) && (
                        <Link
                          href={`/tutor/${slug}`}
                          className="inline-flex items-center gap-1 text-[10px] font-bold text-tm-red hover:underline"
                        >
                          View public profile
                          <ExternalLink size={10} aria-hidden />
                        </Link>
                      )}
                    </div>
                    <p className="text-[10px] text-gray-500">
                      Applied {formatDate(a.created_at as string)}
                    </p>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {/* ------------------------------------------------ matching tutors */}
      {/* PR-37: loads on its own (the page never waits for it); Owner, Project
          Manager, Backend Support, Manager and Tuitions staff only — the API
          refuses everyone else. */}
      {roleSatisfies(actor.adminRole, SCREEN_ACCESS.matchingTutors) &&
        (job.status === 'open' ? (
          <MatchingTutorsBox jobId={job.id as string} />
        ) : (
          <section className="space-y-2 rounded-2xl border border-gray-200 bg-white p-4 sm:p-5">
            <h2 className="text-xs font-black uppercase tracking-wide text-gray-500">Matching tutors</h2>
            <p className="text-xs text-gray-500">{NOT_OPEN_LINE}.</p>
          </section>
        ))}

      {/* -------------------------------------------------------- reports */}
      {(reports ?? []).length > 0 && (
        <section className="space-y-2 rounded-2xl border border-tm-red/30 bg-tm-tint-red p-4 sm:p-5">
          <h2 className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-tm-red">
            <Flag size={12} aria-hidden />
            Reports against this tuition ({(reports ?? []).length})
          </h2>
          <ul className="space-y-1">
            {(reports ?? []).map((r) => (
              <li key={r.id as string} className="text-[11px] text-tm-red">
                <Link href="/admin/reports" className="font-bold hover:underline">
                  {(r.reason as string) ?? 'Reported'}
                </Link>{' '}
                · {r.status as string} · {formatDate(r.created_at as string)}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* -------------------------------------------------------- actions */}
      {canAct ? (
        <JobActions
          jobId={job.id as string}
          status={job.status as string}
          isFeatured={!!job.is_featured}
          liveDays={liveDays}
        />
      ) : (
        <p className="rounded-2xl border border-gray-200 bg-white p-4 text-[11px] text-gray-500">
          Your admin role can read this screen but not act on it. Closing, un-featuring and removing
          a tuition are manager actions.
        </p>
      )}
    </div>
  )
}
