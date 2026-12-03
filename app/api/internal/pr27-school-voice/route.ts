import { NextResponse } from 'next/server'
import { cronAuthorised } from '@/lib/internalAuth'
import { revoiceSchoolTuitions } from '@/lib/tuitionVoice'

// POST /api/internal/pr27-school-voice — PR-27 Part B.2 (owner, 2 Dec 2026).
// Protected by CRON_SECRET. Runs here because the AI key exists only in
// production (scripts/dataop-pr27-school-voice.ts calls it).
//
//   { "apply": false }  dry run: counts + the proposed descriptions, nothing written
//   { "apply": true }   rewrites the description only; one audit row each
//   { "limit": n }      at most n tuitions this call
//
// Returns job codes, counts and (dry run only) the new public description text —
// never a phone, email or name.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function POST(request: Request) {
  if (!cronAuthorised(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  let body: { apply?: boolean; limit?: number } = {}
  try {
    body = (await request.json()) as typeof body
  } catch {
    // no body → dry run
  }
  try {
    const limit = typeof body.limit === 'number' && body.limit > 0 ? Math.floor(body.limit) : undefined
    const report = await revoiceSchoolTuitions({ apply: body.apply === true, limit })
    return NextResponse.json(report)
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'failed' }, { status: 500 })
  }
}
