import 'server-only'

// lib/holidaySnowSetting.ts — PR-41 Part A (owner, 28 Dec 2026).
//
// THE one place the "Holiday snowfall" switch is read and written
// (app_settings 'seasonal.snowfall': 'on' | 'off'). No row = On — the default
// lives in code (lib/holidaySnowCore parseSnowfall), so nothing is written
// until the Owner changes it. Owner only: the page, the route (403 + the
// blocked-attempt alert for anyone else, Project Managers included) and the
// database (migration 261 restrictive policies). Every change is in Audit
// (settings.holiday_snowfall, from → to).

import { createAdminClient } from '@/lib/supabase/admin'
import { memoize, invalidateMemoTag } from '@/lib/memoCache'
import { logAdminAction } from '@/lib/auditLog'
import type { AdminActor } from '@/lib/adminAuth'
import { SNOWFALL_KEY, parseSnowfall } from '@/lib/holidaySnowCore'

const TAG = 'holiday-snowfall'

/** On (true) unless the Owner switched it Off. Memoised 60 s per server. */
export const loadSnowfallOn = memoize(
  async (): Promise<boolean> => {
    const admin = createAdminClient()
    if (!admin) return true
    const { data, error } = await admin.from('app_settings').select('value').eq('key', SNOWFALL_KEY).maybeSingle()
    if (error) return true
    return parseSnowfall((data?.value as string | null) ?? null)
  },
  ['holiday-snowfall'],
  { revalidate: 60, tags: [TAG] },
)

export type SnowSaveResult = { ok: true; from: boolean; to: boolean } | { ok: false; status: number; error: string }

export async function saveSnowfall(actor: AdminActor, on: unknown): Promise<SnowSaveResult> {
  if (actor?.adminRole !== 'owner') return { ok: false, status: 403, error: 'Only the Owner can change this.' }
  if (typeof on !== 'boolean') return { ok: false, status: 400, error: 'Choose On or Off.' }
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now.' }
  invalidateMemoTag(TAG)
  const from = await loadSnowfallOn()
  if (from === on) return { ok: true, from, to: on }
  const { error } = await admin
    .from('app_settings')
    .upsert({ key: SNOWFALL_KEY, value: on ? 'on' : 'off', updated_at: new Date().toISOString(), updated_by: actor.id }, { onConflict: 'key' })
  if (error) return { ok: false, status: 400, error: 'That did not save. Please try again.' }
  invalidateMemoTag(TAG)
  await logAdminAction({
    actorId: actor.id,
    actorRole: actor.adminRole,
    actorEmail: actor.email,
    action: 'settings.holiday_snowfall',
    targetType: 'app_setting',
    targetId: SNOWFALL_KEY,
    detail: { from: from ? 'on' : 'off', to: on ? 'on' : 'off' },
  })
  return { ok: true, from, to: on }
}
