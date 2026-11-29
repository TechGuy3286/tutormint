import { NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'
import { refuseUnlessOwnerModeration } from '@/lib/ownerGuard'
import { refuseErasedMember } from '@/lib/erasedGuard'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAdminAction } from '@/lib/auditLog'
import { logActivity } from '@/lib/activityLog'
import { notify } from '@/lib/notifications'
import { applySlug, suggestSlug } from '@/lib/tutorSlug'
import { refreshMainSubjects } from '@/lib/mainSubject'
import { formatName } from '@/lib/formatName'
import { fixAddressProblem } from '@/lib/slugFixCore'
import { applyMarks, revalidateTutorRating } from '@/lib/publicRevalidate'
import { tutorListingMarks, tutorProfileMarks } from '@/lib/publicRevalidateCore'
import { parseBody, z, uuid } from '@/lib/validate'

// "Fix address" (PR-24 Part C.1, owner 29 Nov 2026) — OWNER ONLY, never
// automatic. A new profile address from the tutor's CURRENT name
// (tutor_canonical_slug: name, main subject, "tutor", city). set_tutor_slug()
// keeps the old address in slug_history, so it answers a permanent (308)
// redirect to the new one for good. The address is then locked. The sitemap
// reads the live address (its lastmod moves with the change); the old and new
// pages and the pages that link to the tutor are rebuilt. The Indexing API is
// not used — it sends tuition pages only (CLAUDE.md, Owner decision PR-24).

export const runtime = 'nodejs'

const Body = z.object({ tutorId: uuid, confirm: z.boolean().optional() })

export async function POST(request: Request) {
  const gate = await checkAdminRole(...SCREEN_ACCESS.tutorSlug)
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status })
  const parsed = await parseBody(request, Body)
  if (!parsed.ok) return parsed.response
  const tutorId = parsed.data.tutorId ?? ''
  const refused = await refuseUnlessOwnerModeration(gate.actor, "fix a tutor's profile address", tutorId)
  if (refused) return refused
  const erasedRefusal = await refuseErasedMember(tutorId)
  if (erasedRefusal) return erasedRefusal

  const admin = createAdminClient()
  if (!admin) return NextResponse.json({ error: 'Server is not configured.' }, { status: 503 })
  const [{ data: tp }, { data: p }] = await Promise.all([
    admin.from('tutor_profiles').select('id, slug, full_name').eq('id', tutorId).maybeSingle(),
    admin.from('profiles').select('role, full_name').eq('id', tutorId).maybeSingle(),
  ])
  if (!tp || p?.role !== 'tutor') return NextResponse.json({ error: 'Tutor not found.' }, { status: 404 })
  const name = formatName(((tp.full_name as string | null) || (p?.full_name as string | null)) ?? null)
  const previous = (tp.slug as string | null) ?? null

  // The main subject first, so the new address names it.
  await refreshMainSubjects([tutorId], { revalidate: false, admin }).catch(() => null)
  const next = await suggestSlug(tutorId)
  const problem = fixAddressProblem(previous, next, name)
  if (problem) return NextResponse.json({ error: problem }, { status: 409 })
  // Preview first: the button shows the new address before it is applied.
  if (!parsed.data.confirm) return NextResponse.json({ preview: true, from: previous, to: next })

  const applied = await applySlug(tutorId, next!)
  if (!applied.ok) return NextResponse.json({ error: applied.error }, { status: 409 })
  await admin.from('tutor_profiles').update({ slug_locked: true }).eq('id', tutorId)

  await logAdminAction({
    actorId: gate.actor.id,
    actorRole: gate.actor.adminRole,
    actorEmail: gate.actor.email,
    action: 'tutor.slug_fix',
    targetType: 'tutor_profile',
    targetId: tutorId,
    detail: { from: previous, to: applied.slug },
  })
  await logActivity({ userId: tutorId, event: 'profile_updated', targetType: 'tutor_profile', targetId: tutorId, meta: { field: 'slug', from: previous, to: applied.slug, byAdmin: true } })
  await notify({
    userId: tutorId,
    kind: 'profile_address_changed',
    title: 'Your profile address has changed',
    body: `Your profile is now at /tutor/${applied.slug}. The old link still works and sends people to the new one.`,
    href: `/tutor/${applied.slug}`,
  })

  // The old page (now a redirect), the new page, Browse and the tutor pages,
  // and every page that links to this tutor (the rating linker rule).
  applyMarks([...tutorProfileMarks(previous), ...tutorProfileMarks(applied.slug), ...tutorListingMarks()])
  await revalidateTutorRating(tutorId)

  return NextResponse.json({ success: true, from: previous, to: applied.slug })
}
