import { requireAdminRole, getAdminActor, SCREEN_ACCESS, roleMayWrite } from '@/lib/adminAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { loadPlansScreen } from '@/lib/plansScreen'
import { parsePlanFilter, parsePlanTab, parsePlanWho } from '@/lib/plansScreenCore'
import { requestNowMs } from '@/lib/insightsCore'
import PlanGrantClient, { type PlanRow } from './PlanGrantClient'

// Admin → Plans (Owner + Partner; access unchanged).
//
// PR-45 Part A: lists ONLY members with a paid plan, current or past — tutor
// Premium, tutor Featured and parent Featured, paid or granted by admin. Never
// the free Basic plan or the one-time Verification Fee. Tabs Active ·
// Expiring in 7 days · Expired, filters (plan, Tutor/Parent) and a name /
// email / mobile search (mobiles masked). No rupee amount anywhere on the
// screen. "Grant a plan" opens a search over all members, then the grant form;
// Revoke stays on each active row. Grants are still recorded as admin_grant
// and stay out of revenue. canMutate drives the UI, and /api/admin/plans
// re-checks the permission independently.

export const dynamic = 'force-dynamic'

export default async function AdminPlansPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; plan?: string; who?: string; q?: string }>
}) {
  await requireAdminRole(...SCREEN_ACCESS.plans)
  const actor = await getAdminActor()
  const canMutate = actor ? roleMayWrite(actor.adminRole, SCREEN_ACCESS.plansMutate) : false
  const sp = await searchParams
  const tab = parsePlanTab(sp.tab)
  const plan = parsePlanFilter(sp.plan)
  const who = parsePlanWho(sp.who)
  const q = (sp.q ?? '').slice(0, 80)

  const admin = createAdminClient()
  if (!admin) {
    return (
      <p className="text-xs font-bold text-tm-red bg-tm-tint-red border border-tm-red/30 rounded-xl p-4">
        SUPABASE_SERVICE_ROLE_KEY is not configured on the server.
      </p>
    )
  }

  const nowMs = requestNowMs()
  const [{ data: plans }, screen] = await Promise.all([
    // The grant form's plan list: names and audience only — no price.
    admin.from('plans').select('code, name, audience, displayed_quota').order('audience').order('search_rank'),
    loadPlansScreen({ tab, plan, who, q, nowMs }),
  ])

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-gray-200 bg-tm-tint-navy/40 p-4 text-xs leading-relaxed text-slate-700">
        <p className="font-black text-tm-navy">Members with a paid plan</p>
        <p className="mt-1">
          Tutor Premium, tutor Featured and parent Featured — paid or granted by admin, current or past. The free Basic plan and the
          one-time Verification Fee are not listed.
        </p>
        <p className="mt-1">
          Plans granted here are recorded as <span className="font-bold">admin&nbsp;grant</span> and are excluded from revenue and
          re-subscription numbers.
        </p>
      </div>
      <PlanGrantClient
        plans={(plans ?? []) as PlanRow[]}
        rows={screen?.rows ?? []}
        counts={screen?.counts ?? { active: 0, expiring: 0, expired: 0 }}
        tab={tab}
        plan={plan}
        who={who}
        q={q}
        nowMs={nowMs}
        canMutate={canMutate}
      />
    </div>
  )
}
