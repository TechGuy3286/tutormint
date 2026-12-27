// lib/matchingTutors.ts — the I/O half of the "Matching tutors" box (PR-37,
// PR-38; owner 27 Dec 2026). Rules: lib/matchingTutorsCore.
//
//   loadMatchingTutors(job)   the box: paid exact matches, and — when there are
//                             fewer than 5 — paid close matches, with the
//                             stored "Sent ✓ by …" of this tuition.
//   sendMatchingTutor(...)    "WhatsApp tutor": re-checks the tutor is still
//                             listed (exact or close), refuses an opted-out
//                             tutor or one with no number, records the
//                             follow-up (Team activity, conversion credit — the
//                             usual WhatsApp rule), the shared send row and the
//                             audit line, and hands back the WhatsApp address.
//
// Reads (service role), two rounds when exact matches suffice:
//   1. the tuition; its taxonomy ids (labels from the cached taxonomy); sends;
//   2. admin_matching_paid_candidates(): PAID tutors teaching one of its ids,
//      not applied, in its city (any city online) — a pre-filter; then
//      lib/tutorTeasers loadTeaserTutors (eligibility + match facts, shared with
//      every WhatsApp update) with lib/tutorTeasersCore jobMatches, beside the
//      tutor areas and the stored People card (last active, Verified, plan);
//   3. only for close matches: the same pre-filter over the tuition's subject
//      group + level (its city; any city online) and, for a home tuition, over
//      its own ids in every city (nearby cities), then the same reads.
// The tutor's number never reaches the page — only the admin mask; the
// WhatsApp address is built at Send. Never logs a phone, a message or a name.

import 'server-only'

import { createAdminClient } from '@/lib/supabase/admin'
import { pageAllIn, READ_CONCURRENCY } from '@/lib/pageAll'
import { formatName } from '@/lib/formatName'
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
import { cachedTaxonomyRows } from '@/lib/taxonomyServer'
import { nearbyCities } from '@/lib/cityDistance'
import type { TaxonomyRow } from '@/lib/taxonomyBuild'
import {
  buildSections,
  categoryFamily,
  closeMatch,
  genderFit,
  matchMessage,
  modeWord,
  pickTutorNumber,
  sameAreaMatch,
  shownArea,
  trackedLink,
  wantsCloseMatches,
  type CloseJob,
  type MatchPlan,
  type MatchRow,
  type MatchSections,
  type MatchSent,
  type MatchTier,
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

/** A taxonomy row's subject label: the subject, else the level for a
 *  level-leaf such as Holy Quran (the names lib/jobs subjectLabels shows). */
const labelOf = (r: TaxonomyRow) => (r.subject ?? r.level ?? '').trim()

/** The names of `ids` in order, once each. */
function namesOf(ids: readonly number[], byId: Map<number, TaxonomyRow>): string[] {
  const out: string[] = []
  for (const id of ids) {
    const r = byId.get(id)
    const n = r ? labelOf(r) : ''
    if (n && !out.includes(n)) out.push(n)
  }
  return out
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

async function candidates(admin: Admin, jobId: string, ids: readonly number[], city: string | null): Promise<string[]> {
  if (ids.length === 0) return []
  const { data, error } = await admin.rpc('admin_matching_paid_candidates', { p_job: jobId, p_master_ids: [...ids], p_city: city })
  if (error) throw new Error('matching tutors: candidates failed')
  return [...new Set(((data ?? []) as { tutor_id: string }[]).map((r) => r.tutor_id))]
}

type Facts = { tutor: TeaserTutor; areas: { city: string; area: string }[]; card: R | undefined }

/** Eligibility + match facts, areas and the stored People card for `ids`. */
async function factsFor(admin: Admin, nowMs: number, ids: string[], masterIds: readonly number[]): Promise<Facts[]> {
  if (ids.length === 0) return []
  const [teasers, areas, cards] = await Promise.all([
    loadTeaserTutors(admin, nowMs, ids, { includeUnpaid: true, onlyMasterIds: masterIds }),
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
  ])
  const areasBy = new Map<string, { city: string; area: string }[]>()
  for (const a of areas) {
    const area = String(a.area ?? '').trim()
    if (!area) continue
    areasBy.set(a.tutor_id as string, [...(areasBy.get(a.tutor_id as string) ?? []), { city: String(a.city ?? '').trim(), area }])
  }
  const cardBy = new Map(cards.map((c) => [c.member_id as string, c]))
  // Paid only (PR-38) and eligible like every WhatsApp update (the 2-day wait
  // after paying does not apply here).
  return teasers
    .filter((t) => !!t.facts.feePaidAt && (t.block === null || t.block === 'too_soon'))
    .map((t) => ({ tutor: t, areas: areasBy.get(t.id) ?? [], card: cardBy.get(t.id) }))
}

type ServerRow = MatchRow & { msisdn: string | null; firstName: string }

type Built = { job: MatchJobFacts; exact: ServerRow[]; close: ServerRow[]; subjectNames: string[] }

async function build(admin: Admin, job: MatchJobFacts, nowMs: number, onlyTutor?: string): Promise<Built> {
  const online = isOnlineType(job.jobType)
  const homeCity = online ? null : job.city
  const norm = (s: unknown) => String(s ?? '').trim().toLowerCase()

  // Round 1: the tuition's ids, the taxonomy (10-minute cache) and the sends.
  const [links, taxRows, sends] = await Promise.all([
    admin.from('job_subjects').select('master_id').eq('job_id', job.id),
    cachedTaxonomyRows(admin),
    sendsFor(admin, job.id),
  ])
  const jobIds = [...new Set((links.data ?? []).map((l) => Number(l.master_id)).filter(Number.isFinite))]
  const byId = new Map(taxRows.map((r) => [r.id, r]))
  const subjectNames = namesOf(jobIds, byId)
  if (jobIds.length === 0) return { job, exact: [], close: [], subjectNames }
  const jobIdSet = new Set(jobIds)

  const toRow = (f: Facts, tier: MatchTier, reason: string | null, matched: readonly number[], shownCity: string | null): ServerRow => {
    const t = f.tutor
    const inCity = job.city ? f.areas.filter((a) => norm(a.city) === norm(job.city)).map((a) => a.area) : []
    const planTag = String(f.card?.plan ?? '')
    const plan: MatchPlan = planTag === 'featured' || planTag === 'premium' ? planTag : 'verified'
    const num = pickTutorNumber(t.numbers)
    const usedRaw = num.source === 'whatsapp' ? t.numbers.whatsapp : num.source === 'mobile' ? t.numbers.mobile : null
    const shownAreaName =
      shownCity && norm(shownCity) !== norm(job.city)
        ? (f.areas.find((a) => norm(a.city) === norm(shownCity))?.area ?? null)
        : online
          ? (f.areas[0]?.area ?? null)
          : shownArea(job.area, inCity, f.areas.map((a) => a.area))
    return {
      tutorId: t.id,
      name: formatName(t.fullName) || 'Tutor',
      firstName: firstNameOf(t.fullName),
      // Badges only as entitlements grant them: Verified from the shared rule
      // (the stored card), the tier from the plan.
      badges: badgesForPlan(plan, true, f.card?.badge === 'true'),
      plan,
      area: shownAreaName,
      city: shownCity ?? t.match.cities.find((c) => norm(c) === norm(job.city)) ?? t.match.cities[0] ?? null,
      sameArea: !online && tier === 0 && sameAreaMatch(job.area, inCity),
      subjects: namesOf(matched, byId),
      matchCount: matched.length,
      lastActiveAt: (f.card?.last as string | null) ?? null,
      maskedPhone: maskPhoneDisplay(usedRaw),
      hasNumber: !!num.msisdn,
      usingMobile: num.source === 'mobile',
      optedOut: !t.whatsappUpdates,
      genderNotSet: genderFit(job.genderPref, t.match.gender) === 'not_set',
      tier,
      reason,
      sent: sends.get(t.id) ?? null,
      msisdn: num.msisdn,
    }
  }

  // Round 2: exact matches.
  let exactIds = await candidates(admin, job.id, jobIds, homeCity)
  if (onlyTutor) exactIds = exactIds.filter((id) => id === onlyTutor)
  const exactFacts = await factsFor(admin, nowMs, exactIds, jobIds)
  const exact = exactFacts
    .filter((f) =>
      jobMatches(
        { id: job.id, masterIds: jobIds, city: job.city, jobType: job.jobType, genderPreference: job.genderPref, createdAt: job.createdAt },
        f.tutor.match,
        { visibility: matchVisibilityCities, genderBlocked: (pref, g) => genderFit(pref, g) === 'blocked' },
      ),
    )
    .map((f) => toRow(f, 0, null, f.tutor.match.masterIds.filter((m) => jobIdSet.has(m)), null))

  // Close matches only when fewer than 5 exact. A send (onlyTutor) stops here:
  // a tutor who is not an exact match is checked against the full build, since
  // the nearby cities depend on every candidate.
  if (onlyTutor || !wantsCloseMatches(exact.length)) return { job, exact, close: [], subjectNames }

  // The tuition's subject group (its categories, legacy twins included) and
  // its level(s).
  const jobRows = jobIds.map((id) => byId.get(id)).filter((r): r is TaxonomyRow => !!r)
  const families = new Set(jobRows.map((r) => categoryFamily(r.category)).filter(Boolean))
  const levelKeys = new Set(jobRows.map((r) => `${categoryFamily(r.category)}|${norm(r.level)}`))
  const familyIds = new Map<number, string>()
  const levelIds = new Set<number>()
  for (const r of taxRows) {
    const fam = categoryFamily(r.category)
    if (!families.has(fam)) continue
    familyIds.set(r.id, labelOf(r))
    if (levelKeys.has(`${fam}|${norm(r.level)}`)) levelIds.add(r.id)
  }
  const closeIds = [...new Set([...familyIds.keys(), ...levelIds, ...jobIds])]

  // Round 3: subject group + level in the city (any city online), and the
  // tuition's own ids anywhere for nearby cities (home tuitions only).
  const [groupCand, nearCand] = await Promise.all([
    candidates(admin, job.id, [...familyIds.keys()], homeCity),
    online || !job.city ? Promise.resolve([] as string[]) : candidates(admin, job.id, jobIds, null),
  ])
  const seen = new Set(exact.map((r) => r.tutorId))
  // A tutor from round 2 who is not an exact match is not listed at all (the
  // same eligibility, gender and Job Type rules would rule them out here).
  const round2 = new Set(exactIds)
  const poolIds = [...new Set([...groupCand, ...nearCand])].filter((id) => !seen.has(id) && !round2.has(id))
  const poolFacts = (await factsFor(admin, nowMs, poolIds, closeIds)).filter((f) => genderFit(job.genderPref, f.tutor.match.gender) !== 'blocked')

  const cj: CloseJob = { online, city: job.city, jobType: job.jobType, jobIds: jobIdSet, familyIds, levelIds, subjectNames }
  // Steps 1–2 first; the nearby cities are the nearest cities among the
  // tutors still left who teach the tuition's own subjects (the feed's rule).
  const firstPass = poolFacts.map((f) => ({ f, m: closeMatch(cj, f.tutor.match, [], matchVisibilityCities) }))
  const left = firstPass.filter((x) => !x.m && x.f.tutor.match.masterIds.some((m) => jobIdSet.has(m)))
  const nearby = online || !job.city ? [] : nearbyCities([job.city], [...new Set(left.flatMap((x) => x.f.tutor.match.cities))])
  const close: ServerRow[] = []
  for (const { f, m: first } of firstPass) {
    const m = first ?? closeMatch(cj, f.tutor.match, nearby, matchVisibilityCities)
    if (!m) continue
    const matched = f.tutor.match.masterIds.filter((id) => (m.tier === 1 ? familyIds.has(id) : m.tier === 2 ? levelIds.has(id) : jobIdSet.has(id)))
    const city = m.tier === 3 ? (nearby.find((c) => f.tutor.match.cities.some((x) => norm(x) === norm(c))) ?? null) : null
    close.push(toRow(f, m.tier, m.reason, matched, city))
  }
  return { job, exact, close, subjectNames }
}

/** The number and first name stay on the server (only the mask is sent). */
function forPage(r: ServerRow): MatchRow {
  const out: Partial<ServerRow> = { ...r }
  delete out.msisdn
  delete out.firstName
  return out as MatchRow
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
  const sections = buildSections(b.exact.map(forPage), b.close.map(forPage))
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
  // An exact match is checked on its own (fast); anyone else against the full
  // box, close matches included.
  let b = await build(admin, job, Date.now(), tutorId)
  if (!b.exact.some((r) => r.tutorId === tutorId)) b = await build(admin, job, Date.now())
  const row = [...b.exact, ...b.close].find((r) => r.tutorId === tutorId)
  if (!row) return { ok: false, status: 409, error: 'This tutor no longer matches this tuition. Reload the list.' }
  if (row.optedOut) return { ok: false, status: 409, error: 'This tutor turned off WhatsApp updates.' }
  if (!row.msisdn) return { ok: false, status: 409, error: 'This tutor has no number on file.' }

  const text = matchMessage({
    firstName: row.firstName === 'there' ? '' : row.firstName,
    area: job.area,
    city: job.city,
    genderPref: job.genderPref,
    mode: modeWord(job.jobType, isOnlineType(job.jobType)),
    subjects: b.subjectNames,
    link: trackedLink(job.publicUrl, job.ref),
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
    detail: { tutor_id: tutorId, tier: row.tier, mobile: row.usingMobile, again: !!row.sent, ref: job.ref },
  })
  return { ok: true, waHref: waSendHref(row.msisdn, text), sent: { at: ins.created_at as string, by: staffName } }
}
