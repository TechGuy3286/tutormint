/**
 * scripts/test-pr106h2.ts  —  npm run test:pr106h2
 *
 * PR106-H2 restricted "tuitions_staff" role. The access matrix is unit-tested
 * from the pure core (lib/adminAccessCore); the server enforcement (redirects /
 * 403s / self-scope / no-unguarded-route / silent role change) is proven by
 * source scans of the guards that run on every request. No browser/DB/network.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { roleSatisfies, adminHomeFor, SCREEN_ACCESS, type AdminRole } from '../lib/adminAccessCore'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')

type Key = keyof typeof SCREEN_ACCESS
const KEYS = Object.keys(SCREEN_ACCESS) as Key[]
const satisfiedKeys = (role: AdminRole) => KEYS.filter((k) => roleSatisfies(role, SCREEN_ACCESS[k])).sort()

// -------------------------------------------- the access matrix (STEP 1) ----
// Owner, 8 Oct 2026: Tuitions staff also work the two People outreach tabs
// (Unpaid signups, Featured WhatsApp) — the owner named all four roles.
test('tuitions_staff may open ONLY the Tuitions group and the two outreach tabs', () => {
  // Paused tuitions (owner, 8 Oct 2026): every role that can post tuitions.
  // Applicants to forward (owner, 10 Oct 2026): tuitions staff act there too.
  // Paid tutors and a tutor's Activity tab (owner, 23 Oct 2026): Tuitions staff
  // open both — Paid tutors is in the Tuitions group and opens the Activity tab.
  // statusImage (owner, 26 Oct 2026): "Send status image" sits on the Paid tutors rows Tuitions staff work.
  assert.deepEqual(satisfiedKeys('tuitions_staff'), ['applicantForwards', 'duplicates', 'featuredWhatsapp', 'interestInbox', 'jobs', 'jobsMutate', 'jobsPost', 'matchingTutors', 'memberActivity', 'myDay', 'mySignups', 'paidTutors', 'paidWelcome', 'pausedTuitions', 'people', 'staffSignupClaim', 'tuitionConsent', 'tuitionPosting', 'unpaidSignups'])
})

test('every other screen is refused for tuitions_staff', () => {
  const refused: Key[] = [
    'overview', 'tutors', 'parents', 'plans', 'plansMutate', 'payments',
    'paymentsApprove', 'paymentsSettings', 'paymentsSwitches', 'team', 'reports',
    'inbox', 'users', 'orphans', 'signups', 'usersExport', 'audit', 'seo',
    'videoVisibility', 'tutorSlug', 'tutorEdit', 'ads', 'social',
    'cleanup', 'blog', 'blogPublish', 'blogQueue', 'blogGenerate',
    // Staff activity: the Owner, Project Managers and Admin (owner, 15 Oct 2026).
    'staffActivity',
  ]
  for (const k of refused) {
    assert.equal(roleSatisfies('tuitions_staff', SCREEN_ACCESS[k]), false, `tuitions_staff must NOT satisfy ${k}`)
  }
})

test('tuitions_staff can act on tuitions: post (jobsPost), close/reopen (jobsMutate)', () => {
  assert.ok(roleSatisfies('tuitions_staff', SCREEN_ACCESS.jobs))
  assert.ok(roleSatisfies('tuitions_staff', SCREEN_ACCESS.jobsPost))
  assert.ok(roleSatisfies('tuitions_staff', SCREEN_ACCESS.jobsMutate))
})

test('the restriction does not widen operations or admin', () => {
  // operations is unchanged (no tuitions-mutate, no money, no team).
  assert.equal(roleSatisfies('operations', SCREEN_ACCESS.jobsMutate), false)
  // Operations sees payment STATUS since 8 Oct 2026 (item 3) — never amounts.
  assert.equal(roleSatisfies('operations', SCREEN_ACCESS.paymentAmounts), false)
  assert.equal(roleSatisfies('operations', SCREEN_ACCESS.team), false)
  // admin keeps everything except team; owner keeps everything.
  assert.equal(roleSatisfies('admin', SCREEN_ACCESS.team), false)
  for (const k of KEYS) assert.ok(roleSatisfies('owner', SCREEN_ACCESS[k]), `owner must satisfy ${k}`)
})

test('the role home breaks the redirect loop', () => {
  assert.equal(adminHomeFor('tuitions_staff'), '/admin/jobs') // a screen it CAN open
  assert.equal(adminHomeFor('operations'), '/admin')
  assert.equal(adminHomeFor('admin'), '/admin')
  assert.equal(adminHomeFor('owner'), '/admin')
})

// -------------------------------------------- server enforcement (scans) ----
test('requireAdminRole redirects a refused role to its own home with the denied flag', () => {
  const a = read('lib/adminAuth.ts')
  assert.match(a, /redirect\(`\$\{adminHomeFor\(actor\.adminRole\)\}\?denied=1`\)/, 'refused → role home + ?denied')
  assert.match(a, /checkAdminRole[^]*status: 403/, 'route handlers answer 403, not a redirect')
})

test('Overview figures are gated and the denied notice is shown on both homes', () => {
  const home = read('app/admin/page.tsx')
  assert.match(home, /requireAdminRole\(\.\.\.SCREEN_ACCESS\.overview\)/, 'overview is role-gated (refuses tuitions_staff)')
  assert.match(home, /denied && <AccessDeniedNotice/, 'notice on /admin')
  const jobs = read('app/admin/jobs/page.tsx')
  assert.match(jobs, /denied && <AccessDeniedNotice/, 'notice on /admin/jobs (the role home)')
})

// Superseded again (owner, 15 Oct 2026): Staff activity and Tuition posting
// activity merged into Team activity. Tuitions staff open it without the
// Verifications & messages tab; the old Staff activity pages are redirects.
test('Team activity for tuitions_staff: no Verifications tab; old Staff activity pages redirect', () => {
  const list = read('app/admin/staff-activity/page.tsx')
  assert.ok(list.includes('redirect(staffActivityRedirect())'), 'old list redirects')
  const detail = read('app/admin/staff-activity/[id]/page.tsx')
  assert.ok(detail.includes('redirect(withQuery('), 'old detail redirects')
  const moved = read('app/admin/team-activity/[id]/page.tsx')
  assert.ok(moved.includes('requireAdminRole(...SCREEN_ACCESS.staffActivity)'), 'detail is Owner/PM/Admin only')
  const lib = read('lib/staffActivity.ts')
  assert.ok(lib.includes(".in('action', [...TUITION_ACTIVITY_ACTIONS])"), 'the tuition-only loader stays bounded')
})

test('no admin route is left without a role check (the one gap is closed)', () => {
  const orphans = read('app/admin/orphans/page.tsx')
  assert.match(orphans, /requireAdminRole\(\.\.\.SCREEN_ACCESS\.signups\)/, 'orphans redirect is now gated')
  // self-service 2FA admits every staff role (was owner-only) so the role’s
  // Two-factor page works.
  for (const f of ['app/api/admin/mfa/backup/route.ts', 'app/api/admin/mfa/backup-codes/route.ts']) {
    // checkAdminSelf (8 Oct 2026): every staff role, the Partner included, may
    // manage its OWN two-factor.
    assert.match(read(f), /checkAdminSelf\('admin', 'supervisor', 'operations', 'tuitions_staff'\)/, `${f} admits all staff`)
  }
})

// -------------------------------------------- Team + notification (STEP 2/3) -
test('tuitions_staff is assignable in Team, everywhere the role list is read', () => {
  assert.match(read('lib/staff.ts'), /ASSIGNABLE_ROLES: AdminRole\[\] = \['admin', 'supervisor', 'operations', 'tuitions_staff', 'backend_support', 'partner'\]/)
  assert.match(read('app/api/admin/team/route.ts'), /z\.enum\(\['owner', 'admin', 'supervisor', 'operations', 'tuitions_staff', 'partner', 'backend_support']\)/)
  const client = read('app/admin/team/TeamClient.tsx')
  assert.match(client, /code: 'tuitions_staff', label: 'Tuitions staff'/, 'selectable with a plain label')
  assert.match(client, /'owner' \| 'admin' \| 'supervisor' \| 'operations' \| 'tuitions_staff' \| 'partner'/, 'the row type allows it')
})

test('a role change stays SILENT — no email, no in-app notification (STEP 2)', () => {
  const staff = read('lib/staff.ts')
  const fn = staff.slice(staff.indexOf('export async function changeStaffRole'))
  const body = fn.slice(0, fn.indexOf('\n}\n') + 2)
  assert.ok(!/deliverEmail\(/.test(body), 'changeStaffRole sends no email')
  assert.ok(!/\bnotify\(/.test(body), 'changeStaffRole fires no in-app notification')
  assert.match(body, /logAdminAction\([^]*staff\.role_change/, 'it is still audited (one entry)')
})

test('the migration lets the DB store the new role', () => {
  const m = read('supabase/migrations/100_tuitions_staff_role.sql')
  assert.match(m, /array\['owner', 'admin', 'operations', 'tuitions_staff'\]/, 'CHECK widened')
  assert.match(m, /drop constraint if exists profiles_admin_role_check/, 'drops the old constraint first')
})

test('the Overview nav item is gated so tuitions_staff never sees it', () => {
  assert.match(read('lib/adminNav.ts'), /label: 'Overview', icon: 'gauge', screen: 'overview'/)
})
