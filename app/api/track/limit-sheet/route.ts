import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logActivity } from '@/lib/activityLog'
import { parseBody, z } from '@/lib/validate'

// PR-46: one step of the "Limit reached" funnel — the application-limit sheet
// shown, "See Premium / See Featured" tapped — for a signed-in PAID tutor only
// (Insights → Limit reached; the paid step is read from approved payments).
// Counts only: the tier, no text, no number.

export const dynamic = 'force-dynamic'

const Body = z.object({
  step: z.enum(['shown', 'see_plans']),
  tier: z.enum(['basic', 'premium', 'featured']),
})

export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: true })
  const parsed = await parseBody(request, Body)
  if (!parsed.ok) return parsed.response
  const admin = createAdminClient()
  if (!admin) return NextResponse.json({ ok: true })
  const [{ data: p }, { data: tp }] = await Promise.all([
    admin.from('profiles').select('role').eq('id', user.id).maybeSingle(),
    admin.from('tutor_profiles').select('verified_fee_paid_at').eq('id', user.id).maybeSingle(),
  ])
  if (p?.role !== 'tutor' || !tp?.verified_fee_paid_at) return NextResponse.json({ ok: true })
  await logActivity({
    userId: user.id,
    event: parsed.data.step === 'shown' ? 'limit_sheet_shown' : 'limit_sheet_see_plans',
    meta: { tier: parsed.data.tier },
  })
  return NextResponse.json({ ok: true })
}
