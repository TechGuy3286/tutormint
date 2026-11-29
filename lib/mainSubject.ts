import 'server-only'

// lib/mainSubject.ts — PR-24 Part A (owner, 29 Nov 2026). The I/O of the main
// subject (rules: lib/mainSubjectCore). Writes `tutor_main_subjects` with the
// service role; the public pages read it (public read, migration 249).
//
//   refreshMainSubjects(ids)   recompute the automatic choice (a hand pick that
//                              is still one of the tutor's subjects is kept) and
//                              write only rows that change; the changed tutors'
//                              pages are rebuilt. Called on every profile save
//                              path and by the 5-minute cron (stale rows).
//   setMainSubjectByHand()     the tutor's own pick from Edit Profile, or back
//                              to automatic (null).
//   readMainSubjects()         tutor id → the main subject's master id + name.

import { createAdminClient } from '@/lib/supabase/admin'
import { pageAll, pageAllIn, READ_CONCURRENCY } from '@/lib/pageAll'
import { activeCredentials } from '@/lib/degrees'
import { chooseMainSubject, type MainSubjectSource, type SubjectRow } from '@/lib/mainSubjectCore'

type Admin = NonNullable<ReturnType<typeof createAdminClient>>
type Reader = { from: Admin['from'] }

export type StoredMain = { masterId: number; source: MainSubjectSource; hand: boolean }

/** Taxonomy names and ranks for a set of master ids. */
async function masterRows(db: Reader, ids: number[]): Promise<Map<number, Omit<SubjectRow, 'masterId'>>> {
  const out = new Map<number, Omit<SubjectRow, 'masterId'>>()
  if (ids.length === 0) return out
  const masters = await pageAllIn<{ id: number; category_slug: string; level_slug: string; subject_slug: string | null }, number>([...new Set(ids)], (part, f, t) =>
    db.from('taxonomy_master').select('id, category_slug, level_slug, subject_slug').in('id', part).order('id').range(f, t),
  )
  const cats = [...new Set(masters.map((m) => m.category_slug))]
  const lvls = [...new Set(masters.map((m) => m.level_slug))]
  const subs = [...new Set(masters.map((m) => m.subject_slug).filter((s): s is string => !!s))]
  const [c, l, s] = await Promise.all([
    cats.length ? db.from('taxonomy_categories').select('slug, sort_order, no_grade').in('slug', cats) : Promise.resolve({ data: [] }),
    lvls.length ? db.from('taxonomy_levels').select('slug, name, sort_order').in('slug', lvls) : Promise.resolve({ data: [] }),
    subs.length ? db.from('taxonomy_subjects').select('slug, name').in('slug', subs) : Promise.resolve({ data: [] }),
  ])
  const catBy = new Map(((c.data ?? []) as { slug: string; sort_order: number | null; no_grade: boolean | null }[]).map((x) => [x.slug, x]))
  const lvlBy = new Map(((l.data ?? []) as { slug: string; name: string; sort_order: number | null }[]).map((x) => [x.slug, x]))
  const subBy = new Map(((s.data ?? []) as { slug: string; name: string }[]).map((x) => [x.slug, x.name]))
  for (const m of masters) {
    const cat = catBy.get(m.category_slug)
    const lvl = lvlBy.get(m.level_slug)
    // A no-grade category (Admission Test Prep) lists schools as "subjects":
    // the level's name stands for it, as on the cards.
    const school = !!cat?.no_grade
    out.set(m.id, {
      subjectSlug: school ? null : m.subject_slug,
      subjectName: school || !m.subject_slug ? null : (subBy.get(m.subject_slug) ?? null),
      levelSlug: m.level_slug,
      levelName: lvl?.name ?? '',
      rank: Number(cat?.sort_order ?? 0) * 1000 + Number(lvl?.sort_order ?? 0),
    })
  }
  return out
}

/** Stored rows for these tutors. */
export async function readStoredMain(db: Reader, tutorIds: string[]): Promise<Map<string, StoredMain>> {
  const rows = await pageAllIn<{ tutor_id: string; master_id: number; source: MainSubjectSource; set_by_hand: boolean }, string>([...new Set(tutorIds)], (part, f, t) =>
    db.from('tutor_main_subjects').select('tutor_id, master_id, source, set_by_hand').in('tutor_id', part).order('tutor_id').range(f, t),
  )
  return new Map(rows.map((r) => [r.tutor_id, { masterId: Number(r.master_id), source: r.source, hand: !!r.set_by_hand }]))
}

export type MainDisplay = { masterId: number; name: string; source: MainSubjectSource; hand: boolean }

/**
 * tutor id → the main subject to show, only while it is still one of the
 * tutor's subjects (a removed subject shows nothing until the next refresh).
 * `db` may be the public client (the table and taxonomy are public read).
 */
export async function readMainSubjects(db: Reader, tutorIds: string[]): Promise<Map<string, MainDisplay>> {
  const out = new Map<string, MainDisplay>()
  const ids = [...new Set(tutorIds.filter(Boolean))]
  if (ids.length === 0) return out
  try {
    const stored = await readStoredMain(db, ids)
    if (stored.size === 0) return out
    const subs = await pageAllIn<{ tutor_id: string; master_id: number }, string>([...stored.keys()], (part, f, t) =>
      db.from('tutor_subjects').select('tutor_id, master_id').in('tutor_id', part).order('tutor_id').range(f, t),
    )
    const has = new Set(subs.map((s) => `${s.tutor_id}:${s.master_id}`))
    const meta = await masterRows(db, [...stored.values()].map((s) => s.masterId))
    for (const [tid, s] of stored) {
      if (!has.has(`${tid}:${s.masterId}`)) continue
      const m = meta.get(s.masterId)
      const name = (m?.subjectName || m?.levelName || '').trim()
      if (name) out.set(tid, { masterId: s.masterId, name, source: s.source, hand: s.hand })
    }
  } catch {
    /* fail open: the old order shows */
  }
  return out
}

type TutorText = { id: string; headline: string | null; bio: string | null; degrees: unknown[] | null }

/** Recompute and store. Returns how many changed and the choice per tutor. */
export async function refreshMainSubjects(
  tutorIds: string[],
  opts: { revalidate?: boolean; admin?: Admin; dryRun?: boolean } = {},
): Promise<{ changed: string[]; chosen: Map<string, StoredMain> }> {
  const admin = opts.admin ?? createAdminClient()
  const chosen = new Map<string, StoredMain>()
  const changed: string[] = []
  if (!admin) return { changed, chosen }
  const ids = [...new Set(tutorIds.filter(Boolean))]
  if (ids.length === 0) return { changed, chosen }

  const [profiles, subs, stored] = await Promise.all([
    pageAllIn<TutorText, string>(ids, (part, f, t) => admin.from('tutor_profiles').select('id, headline, bio, degrees').in('id', part).order('id').range(f, t), READ_CONCURRENCY),
    pageAllIn<{ tutor_id: string; master_id: number }, string>(ids, (part, f, t) => admin.from('tutor_subjects').select('tutor_id, master_id').in('tutor_id', part).order('tutor_id').range(f, t), READ_CONCURRENCY),
    readStoredMain(admin, ids),
  ])
  const meta = await masterRows(admin, subs.map((s) => Number(s.master_id)))
  const subsBy = new Map<string, SubjectRow[]>()
  for (const s of subs) {
    const m = meta.get(Number(s.master_id))
    if (!m) continue
    const list = subsBy.get(s.tutor_id) ?? []
    if (!list.some((x) => x.masterId === Number(s.master_id))) list.push({ masterId: Number(s.master_id), ...m })
    subsBy.set(s.tutor_id, list)
  }

  const upserts: { tutor_id: string; master_id: number; source: MainSubjectSource; set_by_hand: boolean; updated_at: string }[] = []
  const removals: string[] = []
  const now = new Date().toISOString()
  for (const p of profiles) {
    const before = stored.get(p.id)
    const pick = chooseMainSubject({
      subjects: subsBy.get(p.id) ?? [],
      headline: p.headline,
      bio: p.bio,
      degrees: activeCredentials(p.degrees).map((d) => d.title),
      hand: before?.hand ? before.masterId : null,
    })
    if (!pick) {
      if (before) removals.push(p.id)
      continue
    }
    const next: StoredMain = { masterId: pick.masterId, source: pick.source, hand: pick.source === 'hand' }
    chosen.set(p.id, next)
    // Always stamp updated_at so the cron's "stale" test settles; a real change is reported.
    upserts.push({ tutor_id: p.id, master_id: next.masterId, source: next.source, set_by_hand: next.hand, updated_at: now })
    if (!before || before.masterId !== next.masterId || before.source !== next.source) changed.push(p.id)
  }
  if (opts.dryRun) return { changed, chosen }
  for (let i = 0; i < upserts.length; i += 200) {
    await admin.from('tutor_main_subjects').upsert(upserts.slice(i, i + 200), { onConflict: 'tutor_id' })
  }
  if (removals.length) await admin.from('tutor_main_subjects').delete().in('tutor_id', removals)

  if (opts.revalidate !== false && changed.length > 0) {
    // The pages that show this tutor's subjects: their profile, Browse, their
    // city × subject pages, and the pages that link to them (the rating rule's
    // set — lib/publicRevalidate).
    const { revalidateTutorRating } = await import('@/lib/publicRevalidate')
    for (const id of changed.slice(0, 50)) await revalidateTutorRating(id)
  }
  return { changed, chosen }
}

/** One tutor, never throws (a profile save must not fail on this). */
export async function refreshMainSubjectSoon(tutorId: string): Promise<void> {
  try {
    await refreshMainSubjects([tutorId])
  } catch {
    /* the 5-minute cron catches it */
  }
}

/**
 * The tutor's own pick (Edit Profile), or back to automatic with null. The
 * pick must be one of their own subjects. Returns the stored choice.
 */
export async function setMainSubjectByHand(tutorId: string, masterId: number | null): Promise<{ ok: true; main: StoredMain | null } | { ok: false; status: number; error: string }> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now. Please try again in a few minutes.' }
  if (masterId != null) {
    const { data } = await admin.from('tutor_subjects').select('master_id').eq('tutor_id', tutorId).eq('master_id', masterId).maybeSingle()
    if (!data) return { ok: false, status: 400, error: 'Choose one of the subjects on your profile.' }
    await admin.from('tutor_main_subjects').upsert({ tutor_id: tutorId, master_id: masterId, source: 'hand', set_by_hand: true, updated_at: new Date().toISOString() }, { onConflict: 'tutor_id' })
    const { revalidateTutorRating } = await import('@/lib/publicRevalidate')
    await revalidateTutorRating(tutorId)
    return { ok: true, main: { masterId, source: 'hand', hand: true } }
  }
  // Back to automatic: clear the hand flag, then recompute.
  await admin.from('tutor_main_subjects').update({ set_by_hand: false, source: 'most_taught' }).eq('tutor_id', tutorId)
  const { chosen } = await refreshMainSubjects([tutorId], { admin })
  const { revalidateTutorRating } = await import('@/lib/publicRevalidate')
  await revalidateTutorRating(tutorId)
  return { ok: true, main: chosen.get(tutorId) ?? null }
}

/** The tutor's subjects as picker options, main subject marked. */
export async function mainSubjectOptions(tutorId: string): Promise<{ options: { masterId: number; label: string }[]; main: StoredMain | null }> {
  const admin = createAdminClient()
  if (!admin) return { options: [], main: null }
  const [{ data: subs }, stored] = await Promise.all([
    admin.from('tutor_subjects').select('master_id').eq('tutor_id', tutorId),
    readStoredMain(admin, [tutorId]),
  ])
  const meta = await masterRows(admin, (subs ?? []).map((s) => Number(s.master_id)))
  const options = [...meta.entries()]
    .map(([masterId, m]) => ({ masterId, label: m.subjectName ? `${m.subjectName} — ${m.levelName}` : m.levelName, rank: m.rank }))
    .sort((a, b) => a.label.localeCompare(b.label) || a.rank - b.rank)
    .map(({ masterId, label }) => ({ masterId, label }))
  return { options, main: stored.get(tutorId) ?? null }
}

/** Tutors whose stored choice is missing or older than their last real
 *  profile change (content_updated_at moves on tagline/About/degree/subject
 *  changes — migration 239). For the 5-minute cron. */
export async function staleMainSubjectTutors(limit = 300): Promise<string[]> {
  const admin = createAdminClient()
  if (!admin) return []
  const [tutors, stored] = await Promise.all([
    pageAll<{ id: string; content_updated_at: string | null }>((f, t) => admin.from('tutor_profiles').select('id, content_updated_at').order('id').range(f, t)),
    pageAll<{ tutor_id: string; updated_at: string }>((f, t) => admin.from('tutor_main_subjects').select('tutor_id, updated_at').order('tutor_id').range(f, t)),
  ])
  const at = new Map(stored.map((s) => [s.tutor_id, Date.parse(s.updated_at)]))
  // A tutor with no row is only looked at when their profile changed in the
  // last day (one with no subjects has no row and would otherwise be re-read
  // every run); the one-time backfill covered everyone else.
  const recent = Date.now() - 24 * 3_600_000
  const out: string[] = []
  for (const t of tutors) {
    const s = at.get(t.id)
    const changedAt = t.content_updated_at ? Date.parse(t.content_updated_at) : 0
    if (s === undefined ? changedAt > recent : changedAt > s) out.push(t.id)
    if (out.length >= limit) break
  }
  return out
}
