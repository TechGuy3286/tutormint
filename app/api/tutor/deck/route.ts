import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logActivity } from '@/lib/activityLog'
import { parseBody, z } from '@/lib/validate'
import { isDocsLocked } from '@/lib/docPeriodRead'
import { currentVisitKey, loadDeck, recordDeckClosed, recordDeckShown, recordDeckSkip } from '@/lib/tuitionDeck'

// PR-43 Part A: the tuition swipe deck (signed-in tutors only). PR-45 Part B:
// once per visit (after sign-in, or 30+ minutes without activity), no longer
// once a day.
//   GET  — this visit's deck, or { show: false } (already shown this visit,
//          locked, not a tutor, staff, no matching tuition left).
//   POST — what happened: shown (records the visit's showing — once), closed,
//          skip (remembered: never in the deck again), apply (a right swipe and
//          what came of it: the verify sheet, applied, the monthly limit).
// Counts and ids only — no text, no number. Applying itself goes through
// /api/applications, the same rules and the same quota as everywhere else.

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

async function tutorOnly() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { error: NextResponse.json({ error: 'Please sign in first.' }, { status: 401, headers: NO_STORE }) }
  const admin = createAdminClient()
  const { data: p } = admin ? await admin.from('profiles').select('role, admin_role').eq('id', user.id).maybeSingle() : { data: null }
  if (p?.role !== 'tutor' || p?.admin_role) return { error: NextResponse.json({ error: 'Only tutors have a tuition deck.' }, { status: 403, headers: NO_STORE }) }
  if (await isDocsLocked(user.id)) return { error: NextResponse.json({ error: 'Your account is paused. Upload your CNIC to unlock it.' }, { status: 403, headers: NO_STORE }) }
  return { supabase, user, admin }
}

export async function GET() {
  const g = await tutorOnly()
  if ('error' in g) return g.error
  const visit = await currentVisitKey(g.user.id, g.user.last_sign_in_at).catch(() => null)
  const deck = await loadDeck(g.supabase, g.user.id, visit).catch(() => null)
  if (!deck) return NextResponse.json({ show: false }, { headers: NO_STORE })
  return NextResponse.json({ show: true, deck }, { headers: NO_STORE })
}

const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('shown'), cards: z.number().int().min(0).max(50), total: z.number().int().min(0).max(100000) }),
  z.object({ action: z.literal('closed') }),
  z.object({ action: z.literal('skip'), jobId: z.guid() }),
  z.object({
    action: z.literal('apply'),
    jobId: z.guid(),
    outcome: z.enum(['sheet', 'applied', 'limit', 'other']),
  }),
])

export async function POST(request: Request) {
  const g = await tutorOnly()
  if ('error' in g) return g.error
  const parsed = await parseBody(request, Body)
  if (!parsed.ok) return parsed.response
  const b = parsed.data
  const userId = g.user.id
  const { data: tp } = g.admin ? await g.admin.from('tutor_profiles').select('verified_fee_paid_at').eq('id', userId).maybeSingle() : { data: null }
  const paid = !!tp?.verified_fee_paid_at

  if (b.action === 'shown' || b.action === 'closed') {
    const visit = await currentVisitKey(userId, g.user.last_sign_in_at).catch(() => null)
    if (!visit) return NextResponse.json({ ok: false }, { headers: NO_STORE })
    if (b.action === 'closed') {
      await recordDeckClosed(userId, visit)
      await logActivity({ userId, event: 'deck_closed', meta: { paid } })
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }
    const first = await recordDeckShown(userId, visit, b.cards, b.total)
    if (first) await logActivity({ userId, event: 'deck_shown', meta: { paid, cards: b.cards } })
    return NextResponse.json({ ok: true, first }, { headers: NO_STORE })
  }
  if (b.action === 'skip') {
    const ok = await recordDeckSkip(userId, b.jobId)
    await logActivity({ userId, event: 'deck_swipe_skip', targetType: 'job', targetId: b.jobId, meta: { paid } })
    return NextResponse.json({ ok }, { headers: NO_STORE })
  }
  // A right swipe, and what came of it.
  await logActivity({ userId, event: 'deck_swipe_apply', targetType: 'job', targetId: b.jobId, meta: { paid } })
  if (b.outcome === 'sheet' && !paid) await logActivity({ userId, event: 'deck_sheet', targetType: 'job', targetId: b.jobId, meta: { paid } })
  if (b.outcome === 'limit' && paid) await logActivity({ userId, event: 'deck_limit', targetType: 'job', targetId: b.jobId, meta: { paid } })
  if (b.outcome === 'applied' && g.admin) {
    // Only an application that really exists counts as an apply from the deck.
    const { data: app } = await g.admin.from('applications').select('id').eq('tutor_id', userId).eq('job_id', b.jobId).maybeSingle()
    if (app) await logActivity({ userId, event: 'deck_applied', targetType: 'job', targetId: b.jobId, meta: { paid } })
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE })
}
