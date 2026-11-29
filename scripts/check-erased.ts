/**
 * scripts/check-erased.ts — `npm run check:erased` (PR-23). READ-ONLY, production.
 *
 * Fails if any account marked erased (profiles.erased_at, or an erase request
 * marked done) still holds a personal field, a document row, a CNIC address
 * read, an area, a one-time code, a message body, a receipt path, a tuition
 * contact, a stored file, or an unscrubbed sign-in — the same check the erase
 * runs as its last step (lib/eraseCheck). Also fails if an erase request is
 * stuck at 'failed'. Prints counts and field/kind names only — never a name,
 * number, id or file name.
 *   npm run check:erased
 */
import { createClient } from '@supabase/supabase-js'

import { eraseLeftoversOf } from '../lib/eraseCheck'
import type { StoredFile } from '../lib/accountEraseCore'

async function main() {
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
  const { data: erased, error } = await admin.from('profiles').select('id').not('erased_at', 'is', null).limit(1000)
  if (error) throw new Error(error.message)
  const { data: reqs, error: re } = await admin.from('account_erasures').select('id, member_id, status, files').in('status', ['done', 'failed']).limit(2000)
  if (re) throw new Error(re.message)
  const ids = new Set<string>((erased ?? []).map((p) => p.id as string))
  for (const r of reqs ?? []) if (r.status === 'done') ids.add(r.member_id as string)
  const filesBy = new Map<string, StoredFile[]>()
  for (const r of reqs ?? []) filesBy.set(r.member_id as string, [...(filesBy.get(r.member_id as string) ?? []), ...(((r.files as StoredFile[] | null) ?? []))])

  const kinds: Record<string, number> = {}
  let bad = 0
  for (const id of ids) {
    const left = await eraseLeftoversOf(admin, id, filesBy.get(id) ?? [])
    if (left.length) bad++
    for (const k of left) kinds[k] = (kinds[k] ?? 0) + 1
  }
  const doneMembers = new Set((reqs ?? []).filter((r) => r.status === 'done').map((r) => r.member_id as string))
  const stuck = new Set((reqs ?? []).filter((r) => r.status === 'failed' && !doneMembers.has(r.member_id as string)).map((r) => r.member_id as string))

  console.log(`erased accounts checked: ${ids.size}`)
  console.log(`with leftovers: ${bad}`)
  for (const [k, n] of Object.entries(kinds).sort()) console.log(`  ${k}: ${n}`)
  console.log(`erase requests stuck at "failed": ${stuck.size}`)
  if (bad > 0 || stuck.size > 0) {
    console.error('✗ check:erased failed')
    process.exit(1)
  }
  console.log('✓ check:erased — no erased account holds personal data or files')
}

main().then(() => process.exit(0), (e) => { console.error(e instanceof Error ? e.message : 'failed'); process.exit(1) })
