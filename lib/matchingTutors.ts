// lib/matchingTutors.ts — the I/O half of the PR-37 "Matching tutors" box
// (owner, 27 Dec 2026). Rules: lib/matchingTutorsCore.
//
//   loadMatchingTutors(job)   the box: every matching tutor in two sections,
//                             with the stored "Sent ✓ by …" of this tuition.
//   sendMatchingTutor(...)    "WhatsApp tutor": re-checks the tutor still
//                             matches, records the follow-up (Team activity,
//                             conversion credit — the usual WhatsApp rule), the
//                             shared send row and the audit line, and hands
//                             back the WhatsApp address.
//
// Reads (service role):
//   1. the tuition, its taxonomy ids and subject names;
//   2. admin_matching_tutor_candidates(): tutors teaching one of its ids, not
//      applied, in its city (any city for an online tuition) — a pre-filter;
//   3. lib/tutorTeasers loadTeaserTutors: eligibility + match facts (shared
//      with every WhatsApp update), then lib/tutorTeasersCore jobMatches;
//   4. the stored People card (admin_list_rows, the shared rules' answers):
//      last active, the Verified badge, the plan; tutor_areas; the sends.
// The tutor's number never reaches the page — only the admin mask; the
// WhatsApp address is built at Send. Never logs a phone, a message or a name.

import 'server-only'

import { createAdminClient } from '@/lib/supabase/admin'
import { pageAllIn, READ_CONCURRENCY } from '@/lib/pageAll'
import { formatName } from '@/lib/formatName'
import { normalisePkMobile } from '@/lib/phone'
import { maskPhoneDisplay } from '@/lib/contactMaskCore'
import { tuitionPath } from '@/lib/slugs'
import { absoluteUrl } from '@/lib/siteUrl'
import { waSendHref } from '@/lib/waLinkCore'
import { logAdminAction } from '@/lib/auditLog'
import type { AdminActor } from '@/lib/adminAuth'
import { badgesForPlan } from '@/lib/planBadges'
import { matchVisibilityCities, isOnlineType } from '@/lib/matchChip'
import { firstNameOf } from '@/lib/staffOutreachCore'
import { jobMatches } from '@/lib/tutorTeasersCore'
import { loadTeaserTutors, type TeaserTutor } from '@/lib/tutorTeasers'
import { recordFollowUp } from '@/lib/followUps'
import {
  matchMessage,
  modeWord,
  sameAreaMatch,
  shownArea,
  splitAndOrder,
  strictGenderBlocked,
  trackedLink,
  type MatchPlan,
  type MatchRow,
  type MatchSections,
  type MatchSent,
} from '@/lib/matchingTutorsCore'

type Admin = NonNullable<ReturnType<typeof createAdminClient>>
type R = Record<string, unknown>

export const MATCH_TEMPLATE_KEY = 'tuition_match'
export const MATCH_SOURCE = 'tuition_match'

const JOB_COLS = 'id, ref_id, job_tx_id, public_slug, status, city, area, teaching_mode, gender_preference, created_at'

export type MatchJobFacts = {
  id: string
  ref: string | null
  status: string
  city: string | null
  area: string | null
  jobType: string | null
  genderPref: string | null
  createdAt: string
  publicUrl: string
}

export type MatchBox =
  | { open: false; status: string }
  | { open: true; job: { ref: string | null }; sections: MatchSections; ms: number }

/** The tuition by uuid or JOB-TX reference. Null when not found. */
export async function loadMatchJob(admin: Admin, id: string): Promise<MatchJobFacts | null> {
  const isUuid = /^[0-9a-f-]{36}$/i.test(id)
  const { data: j } = await admin.from('jobs').select(JOB_COLS).eq(isUuid ? 'id' : 'job_tx_id', id).maybeSingle()
  if (!j) return null
  return {
    id: j.id as string,
    ref: (j.ref_id as string | null) ?? null,
    status: (j.status as string) ?? 'open',
    city: (j.city as string | null) ?? null,
    area: (j.area as string | null) ?? null,
    jobType: (j.teaching_mode as string | null) ?? null,
    genderPref: (j.gender_preference as string | null) ?? null,
    createdAt: j.created_at as string,
    publicUrl: absoluteUrl(tuitionPath({ public_slug: j.public_slug as string | null, city: j.city as string | null, job_tx_id: j.job_tx_id as string | null, id: j.id as string })),
  }
}

/** The tuition's taxonomy ids and, per id, its subject name (the level for a
 *  level-leaf such as Holy Quran) — the names lib/jobs subjectLabels shows. */
async function jobSubjects(admin: Admin, jobId: string): Promise<{ ids: number[]; name: Map<number, string> }> {
  const { data: links } = await admin.from('job_subjects').select('master_id').eq('job_id', jobId)
  const ids = [...new Set((links ?? []).map((l) => Number(l.master_id)).filter(Number.isFinite))]
  const name = new Map<number, string>()
  if (ids.length === 0) return { ids, name }
  const { data: master } = await admin.from('taxonomy_master').select('id, level_slug, subject_slug').in('id', ids)
  const levelSlugs = [...new Set((master ?? []).map((m) => m.level_slug as string).filter(Boolean))]
  const subjectSlugs = [...new Set((master ?? []).map((m) => m.subject_slug as string | null).filter((s): s is string => !!s))]
  const [{ data: levels }, { data: subjects }] = await Promise.all([
    levelSlugs.length ? admin.from('taxonomy_levels').select('slug, name').in('slug', levelSlugs) : Promise.resolve({ data: [] as R[] }),
    subjectSlugs.length ? admin.from('taxonomy_subjects').select('slug, name').in('slug', subjectSlugs) : Promise.resolve({ data: [] as R[] }),
  ])
  const ln = new Map((levels ?? []).map((l) => [l.slug as string, l.name as string]))
  const sn = new Map((subjects ?? []).map((s) => [s.slug as string, s.name as string]))
  for (const m of master ?? []) {
    const label = (m.subject_slug ? sn.get(m.subject_slug as string) : null) ?? ln.get(m.level_slug as string)
    if (label) name.set(Number(m.id), label)
  }
  return { ids, name }
}

/** The job's subject names in order, once each. */
function subjectNames(ids: readonly number[], name: Map<number, string>): string[] {
  const out: string[] = []
  for (const id of ids) {
    const n = name.get(id)
    if (n && !out.includes(n)) out.push(n)
  }
  return out
}

/** Who matches: eligible like every WhatsApp update (the 2-day wait after
 *  paying does not apply here), and the shared match rule with strict gender. */
function matches(job: MatchJobFacts, masterIds: number[], t: TeaserTutor): boolean {
  if (t.block !== null && t.block !== 'too_soon') return false
  return jobMatches(
    { id: job.id, masterIds, city: job.city, jobType: job.jobType, genderPreference: job.genderPref, createdAt: job.createdAt },
    t.match,
    { visibility: matchVisibilityCities, genderBlocked: strictGenderBlocked },
  )
}

/** The latest send of this tuition to each tutor. */
async function sendsFor(admin: Admin, jobId: string): Promise<Map<string, MatchSent>> {
  const { data } = await admin.from('tuition_match_sends').select('tutor_id, staff_name, created_at').eq('job_id', jobId).order('created_at', { ascending: false }).limit(1000)
  const out = new Map<string, MatchSent>()
  for (const r of data ?? []) {
    const id = r.tutor_id as string
    if (!out.has(id)) out.set(id, { at: r.created_at as string, by: (r.staff_name as string | null) ?? null })
  }
  return out
}

type Built = { job: MatchJobFacts; rows: (MatchRow & { msisdn: string | null; firstName: string })[]; subjectNames: string[] }

async function build(admin: Admin, job: MatchJobFacts, nowMs: number, onlyTutor?: string): Promise<Built> {
  const online = isOnlineType(job.jobType)
  // Speed (PR-37: under 1.5 s): the subject names and the sends start at once,
  // beside the candidates; after the candidates every read runs side by side
  // (job → candidates → one parallel round).
  const subjectsP = jobSubjects(admin, job.id)
  const idsP = admin.from('job_subjects').select('master_id').eq('job_id', job.id)
  const sendsP = sendsFor(admin, job.id)
  const [cand, links] = await Promise.all([admin.rpc('admin_matching_tutor_candidates', { p_job: job.id, p_city: online ? null : job.city }), idsP])
  const jobIdList = [...new Set((links.data ?? []).map((l) => Number(l.master_id)).filter(Number.isFinite))]
  if (cand.error) throw new Error('matching tutors: candidates failed')
  let ids = [...new Set(((cand.data ?? []) as { tutor_id: string }[]).map((r) => r.tutor_id))]
  if (onlyTutor) ids = ids.filter((id) => id === onlyTutor)
  if (ids.length === 0) {
    const { ids: masterIds, name } = await subjectsP
    return { job, rows: [], subjectNames: subjectNames(masterIds, name) }
  }

  const [{ ids: masterIds, name }, teasers, areas, cards, sends] = await Promise.all([
    subjectsP,
    loadTeaserTutors(admin, nowMs, ids, { includeUnpaid: true, onlyMasterIds: jobIdList }),
    pageAllIn<R, string>(ids, (part, f, t) => admin.from('tutor_areas').select('id, tutor_id, city, area').in('tutor_id', part).order('id').range(f, t), 100, READ_CONCURRENCY),
    pageAllIn<R, string>(
      ids,
      (part, f, t) =>
        admin
          .from('admin_list_rows')
          .select('member_id, last:row->pipe->>lastActiveAt, badge:row->pipe->>badge, plan:tags->>plan')
          .eq('list', 'people:tutor')
          .in('member_id', part)
          .order('member_id')
          .range(f, t),
      100,
      READ_CONCURRENCY,
    ),
    sendsP,
  ])
  const names = subjectNames(masterIds, name)
  if (masterIds.length === 0) return { job, rows: [], subjectNames: names }
  const tutors = teasers.filter((t) => matches(job, masterIds, t))
  if (tutors.length === 0) return { job, rows: [], subjectNames: names }

  const norm = (s: unknown) => String(s ?? '').trim().toLowerCase()
  const areasBy = new Map<string, { city: string; area: string }[]>()
  for (const a of areas) {
    const area = String(a.area ?? '').trim()
    if (!area) continue
    areasBy.set(a.tutor_id as string, [...(areasBy.get(a.tutor_id as string) ?? []), { city: String(a.city ?? '').trim(), area }])
  }
  const cardBy = new Map(cards.map((c) => [c.member_id as string, c]))
  const jobIds = new Set(masterIds)

  const rows = tutors.map((t) => {
    const mine = areasBy.get(t.id) ?? []
    const inCity = job.city ? mine.filter((a) => norm(a.city) === norm(job.city)).map((a) => a.area) : []
    const card = cardBy.get(t.id)
    const paid = !!t.facts.feePaidAt
    const planTag = String(card?.plan ?? '')
    const plan: MatchPlan = paid ? (planTag === 'featured' || planTag === 'premium' ? planTag : 'verified') : null
    const matched = t.match.masterIds.filter((m) => jobIds.has(m))
    const msisdn = normalisePkMobile(t.rawNumber)
    const tutorCity = t.match.cities.find((c) => norm(c) === norm(job.city)) ?? t.match.cities[0] ?? null
    return {
      tutorId: t.id,
      name: formatName(t.fullName) || 'Tutor',
      firstName: firstNameOf(t.fullName),
      paid,
      // Badges only as entitlements grant them: Verified from the shared rule
      // (the stored card), the tier from the plan.
      badges: paid ? badgesForPlan(plan, true, card?.badge === 'true') : [],
      plan,
      area: online ? (mine[0]?.area ?? null) : shownArea(job.area, inCity, mine.map((a) => a.area)),
      city: tutorCity,
      sameArea: !online && sameAreaMatch(job.area, inCity),
      subjects: subjectNames(matched, name),
      matchCount: matched.length,
      lastActiveAt: (card?.last as string | null) ?? null,
      maskedPhone: maskPhoneDisplay(t.rawNumber),
      hasNumber: !!msisdn,
      sent: sends.get(t.id) ?? null,
      msisdn,
    }
  })
  return { job, rows, subjectNames: names }
}

/** The box for one tuition. */
export async function loadMatchingTutors(jobId: string, nowMs = Date.now()): Promise<MatchBox | null> {
  const admin = createAdminClient()
  if (!admin) return null
  const t0 = Date.now()
  const job = await loadMatchJob(admin, jobId)
  if (!job) return null
  if (job.status !== 'open') return { open: false, status: job.status }
  const b = await build(admin, job, nowMs)
  // The number and first name stay on the server (only the mask is sent).
  const sections = splitAndOrder(
    b.rows.map((r): MatchRow => {
      const out: Partial<typeof r> = { ...r }
      delete out.msisdn
      delete out.firstName
      return out as MatchRow
    }),
  )
  return { open: true, job: { ref: job.ref }, sections, ms: Date.now() - t0 }
}

export type MatchSendResult = { ok: true; waHref: string; sent: MatchSent } | { ok: false; status: number; error: string }

/** "WhatsApp tutor": record the send and hand back the WhatsApp address. */
export async function sendMatchingTutor(jobId: string, tutorId: string, actor: AdminActor): Promise<MatchSendResult> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now. Please try again in a few minutes.' }
  const job = await loadMatchJob(admin, jobId)
  if (!job) return { ok: false, status: 404, error: 'That tuition was not found.' }
  if (job.status !== 'open') return { ok: false, status: 409, error: 'This tuition is not open.' }
  const b = await build(admin, job, Date.now(), tutorId)
  const row = b.rows.find((r) => r.tutorId === tutorId)
  if (!row) return { ok: false, status: 409, error: 'This tutor no longer matches this tuition. Reload the list.' }
  if (!row.msisdn) return { ok: false, status: 409, error: 'This tutor has no WhatsApp number on file.' }

  const text = matchMessage({
    firstName: row.firstName === 'there' ? '' : row.firstName,
    area: job.area,
    city: job.city,
    genderPref: job.genderPref,
    mode: modeWord(job.jobType, isOnlineType(job.jobType)),
    subjects: b.subjectNames,
    link: trackedLink(job.publicUrl, job.ref),
    paid: row.paid,
  })

  // The follow-up (Team activity, conversion credit, the People card) by the
  // usual WhatsApp rule, with the tuition reference on the timeline.
  const fu = await recordFollowUp({
    memberId: tutorId,
    channel: 'whatsapp',
    templateKey: MATCH_TEMPLATE_KEY,
    source: MATCH_SOURCE,
    actor,
    extra: job.ref ? { ref: job.ref } : {},
  })
  if (!fu.ok) return { ok: false, status: fu.status, error: fu.error }

  const { data: me } = await admin.from('profiles').select('full_name').eq('id', actor.id).maybeSingle()
  const staffName = formatName((me?.full_name as string | null) ?? null) || null
  const { data: ins, error } = await admin
    .from('tuition_match_sends')
    .insert({ job_id: job.id, tutor_id: tutorId, staff_id: actor.id, staff_name: staffName, follow_up_id: fu.id })
    .select('created_at')
    .single()
  if (error || !ins) return { ok: false, status: 500, error: 'That did not save. Please try again.' }
  await logAdminAction({
    actorId: actor.id,
    actorRole: actor.adminRole,
    actorEmail: actor.email,
    action: 'job.match_whatsapp',
    targetType: 'job',
    targetId: job.id,
    detail: { tutor_id: tutorId, paid: row.paid, again: !!row.sent, ref: job.ref },
  })
  return { ok: true, waHref: waSendHref(row.msisdn, text), sent: { at: ins.created_at as string, by: staffName } }
}
