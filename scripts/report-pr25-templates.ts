/**
 * scripts/report-pr25-templates.ts — READ-ONLY (PR-25).
 * Lists stored message templates (keys only) whose wording still makes a
 * profile photo or selfie part of approval / the Verified badge. Prints keys
 * and the matched phrase only — never a member's data.
 *   npx tsx --env-file=.env.local scripts/report-pr25-templates.ts
 */
import { createClient } from '@supabase/supabase-js'

const RE = /CNIC (and|aur|\+|,) ?(your )?(profile )?(photo|picture|tasveer)|photo and selfie|photo (are|is) approved|CNIC, photo/i

async function main() {
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
  const { data, error } = await admin.from('admin_message_templates').select('key, body, retired_at')
  if (error) throw new Error(error.message)
  let n = 0
  for (const t of data ?? []) {
    const m = RE.exec(String(t.body ?? ''))
    if (m) {
      n++
      console.log(`${t.key}${t.retired_at ? ' (retired)' : ''}: "${m[0]}"`)
    }
  }
  console.log(`templates checked: ${(data ?? []).length}; matching: ${n}`)
}
main().then(() => process.exit(0), (e) => { console.error(e instanceof Error ? e.message : 'failed'); process.exit(1) })
