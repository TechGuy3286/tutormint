import { NextResponse } from 'next/server'

import { cronAuthorised } from '@/lib/internalAuth'
import { finishAndRepairErasures } from '@/lib/accountErase'

// POST /api/internal/erase-finish — PR-23 (owner, 29 Nov 2026). Protected by
// CRON_SECRET (lib/internalAuth). Runs on the server because the re-sign-up
// fingerprints need ERASE_FINGERPRINT_SECRET (Vercel only):
//   - resumes every FAILED erase from the step that failed (members who asked
//     for their data to be erased — allowed);
//   - re-checks every account already marked erased and finishes any that
//     still holds personal data or stored files.
// Returns counts only — never a name, number, id or file name.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function POST(request: Request) {
  if (!cronAuthorised(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const r = await finishAndRepairErasures()
  return NextResponse.json({ ok: true, ...r })
}
