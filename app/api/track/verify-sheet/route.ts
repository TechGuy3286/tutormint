import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logActivity } from '@/lib/activityLog'
import { parseBody, z } from '@/lib/validate'

// PR-42: one step of the "Verify your account to apply" funnel — the sheet
// shown, "Verify now" tapped — for a signed-in UNPAID tutor only (Insights →
// Verify sheet). The tap itself is logged by the server where it is refused
// (lib/applications, lib/contactReveal). Counts only: no text, no number.

export const dynamic = 'force-dynamic'

const Body = z.object({
  step: z.enum(['shown', 'verify_now']),
  intent: z.enum(['apply', 'number', 'badge']),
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
  if (p?.role !== 'tutor' || tp?.verified_fee_paid_at) return NextResponse.json({ ok: true })
  await logActivity({
    userId: user.id,
    event: parsed.data.step === 'shown' ? 'verify_sheet_shown' : 'verify_sheet_verify_now',
    meta: { intent: parsed.data.intent },
  })
  return NextResponse.json({ ok: true })
}
