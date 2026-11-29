/**
 * scripts/report-pr23-duplicates.ts — READ-ONLY (PR-23 D.3). The open
 * "Possible duplicate" pairs under the OLD rule (any mobile or WhatsApp, CNIC,
 * similar name) and the NEW rule (strong: CNIC / verified mobile / verified
 * email; weak: similar name in the same city), dismissed pairs left out.
 * Counts only.
 *   npx tsx --conditions=react-server --env-file=.env.local scripts/report-pr23-duplicates.ts
 */
import { createClient } from '@supabase/supabase-js'
import { inTab, loadDirectory, duplicateTags } from '../lib/peopleDirectory'
import { findPossibleDuplicates, dupStrong } from '../lib/peopleDirectoryCore'
import { loadDismissedPairs } from '../lib/memberDuplicates'
import { openPairs } from '../lib/memberDuplicatesCore'
import { pageAll } from '../lib/pageAll'

async function main() {
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
  const d = await loadDirectory()
  const people = [...inTab(d.people, 'tutor', false), ...inTab(d.people, 'parent', false)]
  const names = new Map(people.map((p) => [p.id, { name: p.name, role: p.role }]))
  const dismissed = await loadDismissedPairs()
  const rows = await pageAll<Record<string, unknown>>((a, b) => admin.from('profiles').select('id, phone_number, whatsapp, cnic_number, linked_account_id').in('role', ['tutor', 'parent', 'academy']).order('id').range(a, b) as never)
  const by = new Map(rows.map((r) => [r.id as string, r]))
  const oldTags = findPossibleDuplicates(
    people.map((p) => {
      const r = by.get(p.id)
      return { id: p.id, name: p.name, city: p.city, phones: [r?.phone_number as string | null, r?.whatsapp as string | null], cnic: (r?.cnic_number as string | null) ?? null, linkedId: (r?.linked_account_id as string | null) ?? null }
    }),
  )
  const oldPairs = openPairs(oldTags, dismissed, names)
  const newPairs = openPairs(await duplicateTags(people), dismissed, names)
  const tally = (ps: { reason: string }[]) => ps.reduce<Record<string, number>>((m, p) => ((m[p.reason] = (m[p.reason] ?? 0) + 1), m), {})
  console.log(`old rule: ${oldPairs.length} open pairs`, JSON.stringify(tally(oldPairs)))
  console.log(`new rule: ${newPairs.length} open pairs · strong ${newPairs.filter((p) => dupStrong(p.reason)).length} · weak ${newPairs.filter((p) => !dupStrong(p.reason)).length}`, JSON.stringify(tally(newPairs)))
  console.log(`dismissed (kept hidden): ${dismissed.size}`)
}
main().then(() => process.exit(0), (e) => { console.error(e instanceof Error ? e.message : 'failed'); process.exit(1) })
