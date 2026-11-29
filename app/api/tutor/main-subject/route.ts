import { NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import { logActivity } from '@/lib/activityLog'
import { parseBody, z } from '@/lib/validate'
import { mainSubjectOptions, setMainSubjectByHand } from '@/lib/mainSubject'

// The tutor's main subject on Edit Profile (PR-24, owner 29 Nov 2026). It leads
// the profile title, the first subject chip and the creatives. Chosen
// automatically from the profile (lib/mainSubjectCore); a tutor's own pick is
// kept and never overwritten while it is one of their subjects. The tutor
// changes only their own row; every change is logged. Their page rebuilds.
//
//   GET  → { options: {masterId, label}[], main: {masterId, source, hand} | null }
//   POST { masterId: number | null } → { main } (null = back to automatic)

export const dynamic = 'force-dynamic'

async function signedInTutor() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { error: NextResponse.json({ error: 'Please sign in first, then try again.' }, { status: 401 }) }
  const { data: p } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle()
  if (p?.role !== 'tutor') return { error: NextResponse.json({ error: 'This setting is for tutors.' }, { status: 403 }) }
  return { userId: user.id }
}

export async function GET() {
  const who = await signedInTutor()
  if ('error' in who) return who.error
  const data = await mainSubjectOptions(who.userId)
  return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } })
}

const Body = z.object({ masterId: z.number().int().positive().nullable() })

export async function POST(request: Request) {
  const who = await signedInTutor()
  if ('error' in who) return who.error
  const parsed = await parseBody(request, Body)
  if (!parsed.ok) return parsed.response
  const masterId = parsed.data.masterId ?? null
  const r = await setMainSubjectByHand(who.userId, masterId)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  await logActivity({ userId: who.userId, event: 'main_subject_changed', targetType: 'tutor_profile', targetId: who.userId, meta: masterId == null ? { auto: true } : { masterId } })
  return NextResponse.json({ main: r.main })
}
