import 'server-only'

import { chunk } from '@/lib/pageAll'
import { createAdminClient } from '@/lib/supabase/admin'
import { formatName } from '@/lib/formatName'
import { PROFILE_COLS, socialEligible, statusImageEligible, toFacts, type ProfileRow } from './eligibilityCore'
import { loadVerifiedBadgeOk } from '@/lib/badgeFacts'
import { imageVersionKey, type ImageDrawFacts, type ImageProfileFacts } from './imageVersionCore'
import { statusPlanFor } from './statusPlanCore'
import { readStoredMain } from '@/lib/mainSubject'

type Admin = NonNullable<ReturnType<typeof createAdminClient>>

// The profile half of the image version key (lib/social/imageVersionCore), read
// from the live rows — ONE reader, used by every page that builds an image URL
// (the Social posts picker, the profile page's og:image, the status-image
// buttons) and by every image route that checks the key, so the two sides
// always compute it from the same facts.
//
// Subjects are the tutor's tutor_subjects master ids (what every chip is drawn
// from). Verification is the Social posts rule (fee paid, CNIC, photo and selfie
// approved, not paused, banned, test or seed).

export async function loadImageProfileFacts(admin: Admin, ids: string[]): Promise<Map<string, ImageProfileFacts>> {
  const out = new Map<string, ImageProfileFacts>()
  const unique = [...new Set(ids.filter(Boolean))]
  for (const part of chunk(unique, 100)) {
    const [{ data: ps }, { data: tps }, { data: subs }, { data: plans }] = await Promise.all([
      admin.from('profiles').select(`${PROFILE_COLS}, full_name, city`).in('id', part),
      admin
        .from('tutor_profiles')
        .select('id, full_name, headline, city, avatar_url, verified_fee_paid_at, gender, show_avatar')
        .in('id', part),
      admin.from('tutor_subjects').select('tutor_id, master_id').in('tutor_id', part),
      admin.from('subscriptions').select('user_id, plan_code, status, expires_at').in('user_id', part).eq('status', 'active'),
    ])
    const now = Date.now()
    type SubRow = { plan_code: string | null; status: string | null; expires_at: string | null }
    const plansBy = new Map<string, SubRow[]>()
    for (const s of plans ?? []) {
      const k = s.user_id as string
      plansBy.set(k, [...(plansBy.get(k) ?? []), s as SubRow])
    }
    // PR-24: the main subject leads the chips and the short line — a change is a new image.
    const mains = await readStoredMain(admin, part)
    // PR-35: the status image follows the Verified badge (no photo needed).
    const badgeOk = await loadVerifiedBadgeOk(part)
    const tpById = new Map((tps ?? []).map((t) => [t.id as string, t as Record<string, unknown>]))
    const subjectsBy = new Map<string, number[]>()
    for (const s of subs ?? []) {
      const k = s.tutor_id as string
      subjectsBy.set(k, [...(subjectsBy.get(k) ?? []), s.master_id as number])
    }
    for (const p of (ps ?? []) as ProfileRow[]) {
      const tp = tpById.get(p.id)
      if (!tp) continue
      const facts = toFacts(p, tp)
      out.set(p.id, {
        name: formatName(((tp.full_name as string) || (p.full_name as string) || '') as string) || 'Tutor',
        photo: (tp.avatar_url as string | null) ?? null,
        photoHidden: facts.photoHidden,
        subjects: [...(subjectsBy.get(p.id) ?? []), ...(mains.get(p.id) ? [`main:${mains.get(p.id)!.masterId}`] : [])],
        city: ((p.city as string | null) || (tp.city as string | null)) ?? null,
        headline: (tp.headline as string | null) ?? null,
        verified: socialEligible(facts),
        statusAllowed: statusImageEligible(facts, badgeOk.has(p.id)),
        plan: statusPlanFor(plansBy.get(p.id) ?? [], now),
      })
    }
  }
  return out
}

export async function liveImageKey(admin: Admin, tutorId: string, draw: ImageDrawFacts): Promise<string | null> {
  const facts = (await loadImageProfileFacts(admin, [tutorId])).get(tutorId)
  return facts ? imageVersionKey(facts, draw) : null
}
