import { after, NextResponse } from 'next/server'

import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'
import { refuseUnlessOwner } from '@/lib/ownerGuard'
import { loadOnboardingSplit, previewOnboardingChange, saveOnboardingSplit } from '@/lib/onboardingSettings'
import { splitFromInput } from '@/lib/onboardingSettingsCore'
import { parseBody, z } from '@/lib/validate'
import { rebuildAdminSummary } from '@/lib/adminSummary'

// /api/admin/settings/tutor-onboarding (PR-35 Part A) — which tutor onboarding
// steps are "Before fee" / "After fee". STRICTLY the single Owner: every other
// role, the Project Managers included, gets 403 (and the Owner is told of the
// attempt); the database refuses their write too (migration 258).
//   GET                      the current split
//   POST {phases, preview:true}  the preview at the new split (nothing changes)
//   POST {phases}            save; audited settings.tutor_onboarding (step, old → new)

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// PR-36: a save re-checks every paid tutor and rebuilds the stored People /
// Overview labels after the response.
export const maxDuration = 300

const Body = z.object({
  phases: z.record(z.string(), z.enum(['before', 'after'])),
  preview: z.boolean().optional(),
})

async function gateOwner(what: string) {
  const gate = await checkAdminRole(...SCREEN_ACCESS.onboardingSettings)
  if (!gate.ok) return { refused: NextResponse.json({ error: gate.error }, { status: gate.status }) }
  const refused = await refuseUnlessOwner(gate.actor, what)
  if (refused) return { refused }
  return { actor: gate.actor }
}

export async function GET() {
  const g = await gateOwner('open Settings → Tutor onboarding')
  if ('refused' in g && g.refused) return g.refused
  return NextResponse.json({ phases: await loadOnboardingSplit() }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: Request) {
  const g = await gateOwner('change the tutor onboarding steps')
  if ('refused' in g && g.refused) return g.refused
  const parsed = await parseBody(request, Body)
  if (!parsed.ok) return parsed.response
  const next = splitFromInput(parsed.data.phases)
  if (!next) return NextResponse.json({ error: 'That step cannot be changed.' }, { status: 400 })
  if (parsed.data.preview) {
    return NextResponse.json({ preview: await previewOnboardingChange(next) }, { headers: { 'Cache-Control': 'no-store' } })
  }
  const r = await saveOnboardingSplit(g.actor!, next)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  // PR-36: every tutor's admin labels (People stages and Documents, the
  // Overview to-do counts, badges) follow the new settings at once — the
  // stored summary is rebuilt now, not at its next 3-minute run.
  if (r.changes.length > 0) {
    after(() =>
      rebuildAdminSummary({ force: true }).catch((e) => console.error('[tutor-onboarding] summary rebuild failed:', e instanceof Error ? e.message : 'unknown')),
    )
  }
  return NextResponse.json({ success: true, changes: r.changes, preview: r.preview })
}
