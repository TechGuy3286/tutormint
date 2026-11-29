import 'server-only'

// lib/erasedGuard.ts — PR-23 (owner, 29 Nov 2026). An ERASED member's page is
// read-only, so the routes behind its buttons refuse an erased member too:
// document review, Read number from photo, Warn / Suspend / Ban, mobile
// changes, Edit, names, media, Change to Parent/Tutor, a second role. (The
// Owner's money actions — refund, link a credit — are not refused; the erase
// itself resumes through its own route.)

import { NextResponse } from 'next/server'

import { createAdminClient } from '@/lib/supabase/admin'

export const ERASED_REFUSED = 'This account was erased at the member’s request. Its page is read-only.'

export async function isErasedMember(memberId: string | null | undefined): Promise<boolean> {
  if (!memberId || !/^[0-9a-f-]{36}$/i.test(memberId)) return false
  const admin = createAdminClient()
  if (!admin) return false
  const { data } = await admin.from('profiles').select('erased_at').eq('id', memberId).maybeSingle()
  return !!data?.erased_at
}

/** A 409 for any action on an erased member; null otherwise. */
export async function refuseErasedMember(memberId: string | null | undefined): Promise<NextResponse | null> {
  return (await isErasedMember(memberId).catch(() => false)) ? NextResponse.json({ error: ERASED_REFUSED }, { status: 409 }) : null
}
