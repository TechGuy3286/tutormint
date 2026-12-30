import 'server-only'

// lib/tuitionDeck.ts — PR-43 Part A: the server half of the tuition swipe
// deck. Reads only, except the visit note (PR-45: member_visits, written only
// when a new visit begins) and recordDeck* (the visit's showing, a skip).
//
// Who gets it, which tuitions and in what order are the pure rules in
// lib/tuitionDeckCore. The match is the shared teaser rule (lib/tutorTeasers
// matchingJobs — a subject in common, same city or online, the gender
// preference), pre-filtered in the query the way Browse does it (the tutor's
// subjects, cities + online, gender). Nothing personal is logged.

import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { createPublicClient } from '@/lib/supabase/public'
import { pageAll } from '@/lib/pageAll'
import { testAccountIds } from '@/lib/testAccounts'
import { resolveTutorScope, feedGenderFilter, openJobsByIds, type ResolvedTutor } from '@/lib/jobFeed'
import { matchingJobs } from '@/lib/tutorTeasers'
import { viewerRank, subjectChips } from '@/lib/compactBrowseCore'
import { ONLINE_JOB_TITLE } from '@/lib/jobTitlesCore'
import { readDocPeriod } from '@/lib/docPeriodRead'
import { docsDue, docsLocked, DOCS_UPLOAD_HREF } from '@/lib/docPeriodCore'
import { placeLabel } from '@/lib/place'
import { budgetLabel } from '@/lib/feeBands'
import { tuitionPath } from '@/lib/slugs'
import { tuitionMode } from '@/lib/tuitionModeCore'
import { buildGate } from '@/lib/gate'
import { deckReasons, deckShouldShow, deckVisitKey, DECK_VISIT_GAP_MINUTES, pickDeck, type DeckCandidate, type DeckCard, type DeckData } from '@/lib/tuitionDeckCore'
export type { DeckCard, DeckData } from '@/lib/tuitionDeckCore'
import type { createClient } from '@/lib/supabase/server'

type Server = Awaited<ReturnType<typeof createClient>>

const qv = (v: string) => `"${v.replace(/"/g, '\\"')}"`

/** Every open tuition the tutor matches (the shared rule), with its rank and
 *  subjects in common. */
async function matchingCandidates(r: ResolvedTutor): Promise<DeckCandidate[]> {
  if (r.subjectMasterIds.length === 0) return []
  const db = createPublicClient()
  const [testIds] = await Promise.all([testAccountIds()])
  const gender = feedGenderFilter(r.gender)
  const rows = await pageAll<Record<string, unknown>>((from, to) => {
    let q = db
      .from('jobs')
      .select('id, city, area, teaching_mode, gender_preference, created_at, under_review, merged_into, parent_id, js_match:job_subjects!inner(master_id)')
      .eq('status', 'open')
      .in('js_match.master_id', r.subjectMasterIds)
    const parts = r.cities.map((c) => `city.ilike.${qv(c)}`)
    if (r.includeOnline) parts.push(`teaching_mode.eq.${qv(ONLINE_JOB_TITLE)}`)
    if (parts.length > 0) q = q.or(parts.join(','))
    if (gender) q = q.or(`gender_preference.is.null,gender_preference.eq.${gender}`)
    if (testIds.length > 0) q = q.not('parent_id', 'in', `(${testIds.join(',')})`)
    return q.order('id').range(from, to)
  })
  const live = rows.filter((j) => !j.under_review && !j.merged_into)
  const inCommon = (j: Record<string, unknown>) => ((j.js_match as { master_id: number }[] | null) ?? []).map((m) => Number(m.master_id))
  const ok = new Set(
    matchingJobs(
      live.map((j) => ({
        id: j.id as string,
        masterIds: inCommon(j),
        city: (j.city as string | null) ?? null,
        jobType: (j.teaching_mode as string | null) ?? null,
        genderPreference: (j.gender_preference as string | null) ?? null,
        createdAt: j.created_at as string,
      })),
      { masterIds: r.subjectMasterIds, cities: r.cities, jobTypes: r.jobTypes, gender: r.gender },
    ).map((j) => j.id),
  )
  return live
    .filter((j) => ok.has(j.id as string))
    .map((j) => ({
      id: j.id as string,
      rank: viewerRank({ city: (j.city as string | null) ?? null, area: (j.area as string | null) ?? null }, r),
      subjectsInCommon: new Set(inCommon(j)).size,
      createdAt: j.created_at as string,
      online: j.teaching_mode === ONLINE_JOB_TITLE,
    }))
}

async function appliedAndSkipped(admin: SupabaseClient, userId: string): Promise<{ applied: Set<string>; skipped: Set<string> }> {
  const [apps, skips] = await Promise.all([
    pageAll((from, to) => admin.from('applications').select('job_id').eq('tutor_id', userId).order('job_id').range(from, to)),
    pageAll((from, to) => admin.from('tuition_deck_skips').select('job_id').eq('tutor_id', userId).order('job_id').range(from, to)),
  ])
  return { applied: new Set(apps.map((a) => a.job_id as string)), skipped: new Set(skips.map((s) => s.job_id as string)) }
}

/** PR-45 Part B: the current visit's key — the later of the visit start
 *  (note_member_visit: a new one after 30 quiet minutes) and the last sign-in.
 *  null when it cannot be worked out (the deck then stays closed). */
export async function currentVisitKey(userId: string, lastSignInAt: string | null | undefined): Promise<string | null> {
  const admin = createAdminClient()
  if (!admin) return null
  const { data, error } = await admin.rpc('note_member_visit', { p_user: userId, p_gap_minutes: DECK_VISIT_GAP_MINUTES })
  if (error || !data) return null
  return deckVisitKey(String(data), lastSignInAt ?? null)
}

/** This visit's deck for the tutor, or null when it must not open (already
 *  shown in this visit, locked, not a tutor, staff, 0 matches). */
export async function loadDeck(supabase: Server, userId: string, visitKey: string | null): Promise<DeckData | null> {
  const admin = createAdminClient()
  if (!admin || !visitKey) return null
  const [{ data: prof }, { data: tp }, period, { data: shown }] = await Promise.all([
    admin.from('profiles').select('role, admin_role, is_suspended, is_banned').eq('id', userId).maybeSingle(),
    admin.from('tutor_profiles').select('verified_fee_paid_at').eq('id', userId).maybeSingle(),
    readDocPeriod(userId, admin),
    admin.from('tuition_deck_visits').select('tutor_id').eq('tutor_id', userId).eq('visit_started_at', visitKey).maybeSingle(),
  ])
  const base = {
    role: (prof?.role as string | null) ?? null,
    isStaff: !!prof?.admin_role,
    docsLocked: docsLocked(period),
    suspended: !!prof?.is_suspended || !!prof?.is_banned,
    shownThisVisit: !!shown,
  }
  // Cheap refusals first (no tuition read).
  if (!deckShouldShow({ ...base, matching: 1 })) return null
  const r = await resolveTutorScope(supabase, userId)
  if (!r) return null
  const [matches, done] = await Promise.all([matchingCandidates(r), appliedAndSkipped(admin, userId)])
  const { total, cards } = pickDeck(matches, done.applied, done.skipped)
  if (!deckShouldShow({ ...base, matching: total })) return null

  const jobs = await openJobsByIds(cards.map((c) => c.id), cards.length)
  const byId = new Map(jobs.map((j) => [j.id, j]))
  const out: DeckCard[] = []
  for (const c of cards) {
    const j = byId.get(c.id)
    if (!j) continue
    const fee = budgetLabel(j.budget_min_pkr, j.budget_max_pkr, j.budget_pkr)
    out.push({
      id: j.id,
      title: j.title,
      place: placeLabel(j.area, j.city) || 'Flexible',
      mode: tuitionMode({ jobType: j.teaching_mode, title: j.headline ?? j.title, city: j.city }),
      fee: fee ? `${fee} / month` : null,
      subjects: subjectChips(j.subjects, 4),
      postedAt: j.created_at,
      href: tuitionPath(j),
      reasons: deckReasons(c),
    })
  }
  if (out.length === 0) return null
  const paid = !!tp?.verified_fee_paid_at
  return {
    total,
    cards: out,
    paid,
    cnicCard: docsDue(period) ? { href: DOCS_UPLOAD_HREF } : null,
    verifyGate: paid ? null : await buildGate('tutor_verify', null),
  }
}

/** The visit's showing: one row per tutor per visit. False when it was
 *  already recorded (another tab got there first). */
export async function recordDeckShown(userId: string, visitKey: string, cards: number, total: number): Promise<boolean> {
  const admin = createAdminClient()
  if (!admin) return false
  const { data, error } = await admin
    .from('tuition_deck_visits')
    .upsert({ tutor_id: userId, visit_started_at: visitKey, cards, matching: total }, { onConflict: 'tutor_id,visit_started_at', ignoreDuplicates: true })
    .select('tutor_id')
  if (error) return false
  return (data ?? []).length > 0
}

export async function recordDeckClosed(userId: string, visitKey: string, nowMs = Date.now()): Promise<void> {
  const admin = createAdminClient()
  if (!admin) return
  await admin.from('tuition_deck_visits').update({ closed_at: new Date(nowMs).toISOString() }).eq('tutor_id', userId).eq('visit_started_at', visitKey).is('closed_at', null)
}

/** A skip: the tuition never comes back in this tutor's deck (it stays in Browse). */
export async function recordDeckSkip(userId: string, jobId: string): Promise<boolean> {
  const admin = createAdminClient()
  if (!admin) return false
  const { error } = await admin.from('tuition_deck_skips').upsert({ tutor_id: userId, job_id: jobId }, { onConflict: 'tutor_id,job_id', ignoreDuplicates: true })
  return !error
}
