import 'server-only'

// lib/holidayFireworksSetting.ts — PR-50 (owner, 1 Jan 2027).
//
// THE one place the "Holiday fireworks" switch is read and written
// (app_settings 'seasonal.fireworks': 'on' | 'off'). No row = On — the default
// lives in code (lib/holidayFireworksCore parseFireworks), so nothing is written
// until the Owner changes it. Owner only: the page, the route (403 + the
// blocked-attempt alert for anyone else, Project Managers included) and the
// database (migration 267 restrictive policies). Every change is in Audit
// (settings.holiday_fireworks, from → to).

import { createAdminClient } from '@/lib/supabase/admin'
import { memoize, invalidateMemoTag } from '@/lib/memoCache'
import { logAdminAction } from '@/lib/auditLog'
import type { AdminActor } from '@/lib/adminAuth'
import { FIREWORKS_KEY, parseFireworks } from '@/lib/holidayFireworksCore'

const TAG = 'holiday-fireworks'

/** On (true) unless the Owner switched it Off. Memoised 60 s per server. */
export const loadFireworksOn = memoize(
  async (): Promise<boolean> => {
    const admin = createAdminClient()
    if (!admin) return true
    const { data, error } = await admin.from('app_settings').select('value').eq('key', FIREWORKS_KEY).maybeSingle()
    if (error) return true
    return parseFireworks((data?.value as string | null) ?? null)
  },
  ['holiday-fireworks'],
  { revalidate: 60, tags: [TAG] },
)

export type FireworksSaveResult = { ok: true; from: boolean; to: boolean } | { ok: false; status: number; error: string }

export async function saveFireworks(actor: AdminActor, on: unknown): Promise<FireworksSaveResult> {
  if (actor?.adminRole !== 'owner') return { ok: false, status: 403, error: 'Only the Owner can change this.' }
  if (typeof on !== 'boolean') return { ok: false, status: 400, error: 'Choose On or Off.' }
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now.' }
  invalidateMemoTag(TAG)
  const from = await loadFireworksOn()
  if (from === on) return { ok: true, from, to: on }
  const { error } = await admin
    .from('app_settings')
    .upsert({ key: FIREWORKS_KEY, value: on ? 'on' : 'off', updated_at: new Date().toISOString(), updated_by: actor.id }, { onConflict: 'key' })
  if (error) return { ok: false, status: 400, error: 'That did not save. Please try again.' }
  invalidateMemoTag(TAG)
  await logAdminAction({
    actorId: actor.id,
    actorRole: actor.adminRole,
    actorEmail: actor.email,
    action: 'settings.holiday_fireworks',
    targetType: 'app_setting',
    targetId: FIREWORKS_KEY,
    detail: { from: from ? 'on' : 'off', to: on ? 'on' : 'off' },
  })
  return { ok: true, from, to: on }
}
