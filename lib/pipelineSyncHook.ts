import 'server-only'

// lib/pipelineSyncHook.ts — PR-02 (owner, 16 Nov 2026).
//
// After any logged change to a member (lib/activityLog, lib/auditLog), that
// tutor's stored People card is rebuilt live and the badge / Overview figures
// nudged (lib/tutorPipeline syncPipelineRowAfterChange). It runs AFTER the
// response is sent (next/server after()), so:
//   - the caller is never slowed down or broken by it;
//   - a route that moves the card itself (a follow-up, Not interested, a
//     document review) has already done so and returned the card before/after
//     to the page — the later sync finds nothing left to change.
// Outside a request (a cron step, a script) it runs straight away. Never throws.

export async function syncPipelineSoon(memberId: string | null | undefined): Promise<void> {
  if (!memberId) return
  const run = async () => {
    // PR-35: the stored "every Before-fee step completed" flag first (the
    // badge, Google indexing and the card read it) — a member save, an upload,
    // a payment, a staff document decision all pass through here.
    try {
      const admin = (await import('@/lib/supabase/admin')).createAdminClient()
      const { data } = admin ? await admin.from('profiles').select('role').eq('id', memberId).maybeSingle() : { data: null }
      if (data?.role === 'tutor') {
        const { refreshOnboardingStateSoon } = await import('@/lib/onboardingState')
        await refreshOnboardingStateSoon(memberId)
      }
    } catch {
      /* the 5-minute job puts it right */
    }
    try {
      const { syncPipelineRowAfterChange } = await import('@/lib/tutorPipeline')
      await syncPipelineRowAfterChange(memberId)
    } catch {
      /* the next summary run puts it right */
    }
  }
  try {
    const { after } = await import('next/server')
    after(run)
  } catch {
    await run()
  }
}
