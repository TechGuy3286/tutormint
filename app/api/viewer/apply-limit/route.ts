import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/auth'
import { getEntitlements } from '@/lib/entitlements'
import { applyLimitState, type ApplyLimitState } from '@/lib/limitSheetCore'

// PR-46: is the signed-in tutor at their application limit? Read by the one
// banner at the top of Browse tuitions and the city tuition pages (cached
// pages stay one page for everyone — this is asked in the browser). Never
// cached; no counts, no amounts.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { headers: { 'Cache-Control': 'private, no-store' } }
const NONE: ApplyLimitState = { atLimit: false, tier: null, offerCode: null }

export async function GET() {
  const session = await getSessionUser().catch(() => null)
  if (!session) return NextResponse.json(NONE, NO_STORE)
  const ent = await getEntitlements(session.user.id).catch(() => null)
  return NextResponse.json(ent ? applyLimitState(ent) : NONE, NO_STORE)
}
