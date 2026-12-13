/**
 * scripts/pr30-release-former-claims.ts — PR-30 Part B, one-time sweep.
 * Counts open claims ("I'm on it", follow-up mode holds) and other open
 * assignments (tuition owners, city owners, Featured items) still held by
 * former staff; with --apply it releases the claims back to unassigned
 * (reason former_staff, audited, as the Owner). Tuition and city owners are
 * already handed to the Owner when someone leaves (lib/staffHandover) — they
 * are counted here, never changed. Counts only — never a name or number.
 *
 *   npx tsx --conditions=react-server --env-file=.env.local scripts/pr30-release-former-claims.ts [--apply]
 */
async function main() {
  const apply = process.argv.includes('--apply')
  const { createAdminClient } = await import('../lib/supabase/admin')
  const { releaseFormerStaffClaims } = await import('../lib/activeStaff')
  const admin = createAdminClient()
  if (!admin) throw new Error('service role unavailable')
  const { data: former } = await admin.from('profiles').select('id').not('former_staff_at', 'is', null)
  const ids = (former ?? []).map((p) => p.id as string)
  const none = ['00000000-0000-0000-0000-000000000000']
  const list = ids.length ? ids : none
  const [claims, tuitions, cities, featured] = await Promise.all([
    admin.from('member_work_claims').select('id', { count: 'exact', head: true }).is('released_at', null).in('staff_id', list),
    admin.from('tuition_owners').select('job_id', { count: 'exact', head: true }).in('staff_id', list),
    admin.from('city_owners').select('city', { count: 'exact', head: true }).in('staff_id', list),
    admin.from('featured_match_items').select('id', { count: 'exact', head: true }).is('sent_at', null).in('assignee_id', list),
  ])
  console.log(`former staff: ${ids.length}`)
  console.log(`open claims held by former staff: ${claims.count ?? 0}`)
  console.log(`tuitions owned by former staff: ${tuitions.count ?? 0} · cities: ${cities.count ?? 0} · unsent Featured items: ${featured.error ? 'n/a' : (featured.count ?? 0)}`)
  if (!apply) return console.log('dry run — nothing changed')
  const { data: owner } = await admin.from('profiles').select('id').eq('admin_role', 'owner').maybeSingle()
  if (!owner) throw new Error('no owner')
  const n = await releaseFormerStaffClaims({ id: owner.id as string, adminRole: 'owner', email: null }, undefined)
  console.log(`released: ${n}`)
}
main().then(() => process.exit(0), (e) => { console.error(e instanceof Error ? e.message : 'failed'); process.exit(1) })

export {}
