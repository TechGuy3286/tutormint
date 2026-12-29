import 'server-only'

// lib/docPeriodRead.ts — PR-42. Reads the stored document periods
// (tutor_document_periods, migration 262; written only by lib/docPeriod).
// Kept apart so the badge / entitlement / index readers import no writer.
// A read failure gives an empty map: no period = the old rules, so a hiccup
// never locks anybody.

import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { pageAllIn } from '@/lib/pageAll'
import type { DocPeriod } from '@/lib/docPeriodCore'

export async function readDocPeriods(ids: string[], db?: SupabaseClient | null): Promise<Map<string, DocPeriod>> {
  const out = new Map<string, DocPeriod>()
  const admin = db ?? createAdminClient()
  const unique = [...new Set(ids.filter(Boolean))]
  if (!admin || unique.length === 0) return out
  try {
    const rows = await pageAllIn(unique, (part, from, to) =>
      admin.from('tutor_document_periods').select('tutor_id, paid_at, due_at, uploaded_at, locked_at').in('tutor_id', part).order('tutor_id').range(from, to),
    )
    for (const r of rows) {
      out.set(r.tutor_id as string, {
        paidAt: r.paid_at as string,
        dueAt: r.due_at as string,
        uploadedAt: (r.uploaded_at as string | null) ?? null,
        lockedAt: (r.locked_at as string | null) ?? null,
      })
    }
  } catch {
    /* no period = the old rules */
  }
  return out
}

export async function readDocPeriod(id: string, db?: SupabaseClient | null): Promise<DocPeriod | null> {
  return (await readDocPeriods([id], db)).get(id) ?? null
}

/** PR-42: is this tutor paused for missing documents (the stored lock)? */
export async function isDocsLocked(id: string): Promise<boolean> {
  const p = await readDocPeriod(id)
  return !!p && !!p.lockedAt && !p.uploadedAt
}
