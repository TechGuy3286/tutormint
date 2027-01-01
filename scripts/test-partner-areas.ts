// npm run test:partnerareas — the Partner ("Project Manager") edits tutors,
// parents and tuitions; everything else is view only (owner, 13 Oct 2026).
//
// A route handler needs a live session, so the rule is proved in two halves:
//   1. the pure rule — roleMayWrite() and the checkAdminRole source that turns a
//      "may not write" into a 403 for every method except GET/HEAD;
//   2. EVERY /api/admin write route is listed below with what a Partner may do
//      there, and the list is checked against the access list the route itself
//      passes to checkAdminRole. A new route that is not listed fails the test.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

import {
  PARTNER_ROLE_OPTION,
  PROJECT_MANAGER,
  ROLE_LABEL,
  SCREEN_ACCESS,
  partnerEditsPath,
  roleBadge,
  roleMayWrite,
  roleSatisfies,
  roleWord,
  type AdminRole,
} from '../lib/adminAccessCore'

const read = (...p: string[]) => readFileSync(path.join(...p), 'utf8')
type Key = keyof typeof SCREEN_ACCESS

// What a Partner may CHANGE, by SCREEN_ACCESS key.
const EDIT: Key[] = [
  // usersView (owner, 31 Oct 2026): viewing People — the Partner edits People anyway.
  'blankPhotoClear',
  // Search words (PR-22): the Project Managers act too.
  'searchWords',
  'tutors', 'parents', 'users', 'usersView', 'signups', 'orphans', 'unpaidSignups', 'featuredWhatsapp',
  'jobs', 'jobsMutate', 'jobsPost', 'pausedTuitions', 'duplicates', 'duplicatesMerge', 'applicantForwards',
  // PR-29: My day — every staff role opens their own day (Partner too).
  'inbox', 'reports', 'tuitionPosting', 'myDay', 'tutorEdit', 'tutorSlug', 'videoVisibility', 'documentUnlock', 'documentRotate', 'cnicRead',
  // Tutor journey (owner, 23 Oct 2026): notes on the Activity tab; Paid tutors (read only, no write route).
  'memberActivity', 'paidTutors',
  // Send status image (Paid tutors rows, the member page) and the logged Show on
  // the member page header (owner, 26 Oct 2026).
  'statusImage', 'memberContactReveal',
  // Send welcome on a paid tutor's People card (owner, 9 Nov 2026).
  'paidWelcome',
  // People → WhatsApp updates (PR-06, owner 18 Nov 2026): the Project Manager sends.
  'waUpdates',
  // Parent interest inbox Send / Undo (PR-10, owner 19 Nov 2026): the Project Manager sends every row.
  'interestInbox', 'interestInboxAll',
  // Parent consent for listings (owner, 27 Oct 2026).
  'tuitionConsent',
  // Refresh the pre-calculated admin summary (owner, 1 Nov 2026): changes no data,
  // so the Partner may press it like admin and operations.
  'summaryRefresh',
  // A tutor's or parent's WhatsApp number on the Edit tab (owner, 4 Nov 2026).
  'memberWhatsappEdit',
  // People with Follow-ups merged in (owner, 8 Nov 2026): opening the page; each write keeps its own list.
  'people',
  // Staff rights clean-up (owner, 15 Nov 2026): the Project Manager decides
  // documents, approves bank-matched receipts, warns, verifies a mobile
  // manually and opens the full-size photo.
  'documentDecide', 'receiptStaffApprove', 'memberWarn', 'memberVerifyMobile', 'documentView',
  // PR-12: Applications "every row" + badge totals (the Partner by role).
  'applicationsAll',
  // PR-37: the Matching tutors box on a tuition — the Project Manager sends too.
  'matchingTutors',
]

test('the Partner may open every screen, and change only the tutor, parent and tuition areas', () => {
  for (const [key, roles] of Object.entries(SCREEN_ACCESS) as [Key, AdminRole[]][]) {
    assert.equal(roleSatisfies('partner', roles), true, `opens ${key}`)
    assert.equal(roleMayWrite('partner', roles), EDIT.includes(key), `changes ${key}`)
  }
})

test('every view-only area refuses a Partner write; the Owner is unaffected', () => {
  const VIEW: Key[] = [
    'finance', 'revenue', 'paymentAmounts', 'payments', 'paymentsApprove', 'paymentsRefund', 'paymentsSettings', 'paymentsSwitches',
    'paymentGateways', 'smsHealth', 'emailHealth', 'messaging', 'reconciliation', 'plans', 'plansMutate', 'subjectsCore', 'secondRole', 'team', 'audit', 'seo', 'unmetSearches',
    'ads', 'blockedSignups', 'social', 'cleanup', 'blog', 'blogPublish', 'blogApprove', 'blogQueue', 'blogGenerate', 'blogQueueDraft', 'contentQueueUpload', 'staffActivity', 'signupFunnel', 'usersExport', 'overview',
    'staffSignupsAll', 'staffSignupClaim', 'staffClaimsReview', 'mySignups', 'cityOwners', 'supportNumber',
    // Convert account type (owner, 23 Oct 2026): the site Owner only.
    'convertAccount',
    // The Owner's "Documents by staff" list (owner, 5 Nov 2026).
    'staffDocDecisions',
    // Suspend, ban, lift a ban and change a mobile: the Owner only (owner, 15 Nov 2026).
    'memberSuspendBan', 'memberMobileChange',
    // Held activity, Release / Keep held: the Owner only (PR-08).
    'heldActivity',
    // Team overview (owner, 24 Oct 2026): a read-only card.
    'teamOverview',
    // Merge duplicates / Not a duplicate / View as (owner, 26 Oct 2026): the site Owner only.
    'memberMerge',
    // Trust → Reviews (owner, 27 Oct 2026): decisions are the site Owner's.
    'reviews',
    // Trust → Withdraw a contact (owner, 27 Oct 2026): the site Owner only.
    'contactWithdraw',
    // Notification settings and Email usage (owner, 27 Oct 2026): Owner only.
    'notificationSettings', 'emailUsage',
    // Team inbox → Templates → Review new wording (owner, 28 Oct 2026): Owner only.
    'templateReview',
    // Receipt "Checked" and the Backend Support KPI card (owner, 31 Oct 2026).
    'receiptCheck', 'backendSupportKpi',
    // The paid sign-ups view (owner, 9 Nov 2026): counts to read, nothing to change.
    'paidSignups',
    // PR-12: Insights (read-only page) and a member's session pages (GET only).
    'insights', 'memberSessions',
    // PR-31: the tuition pause setting and Extend — the site Owner only (not even opened by a Partner).
    'tuitionSettings',
    // PR-32: the Partners' ledger — the site Owner only (not even opened by a Partner).
    'partnersLedger',
    // PR-35: Tutor onboarding settings — the site Owner only (not even opened by a Partner).
    'onboardingSettings',
    // PR-53: Seasonal themes — the site Owner only (not even opened by a Partner).
    'seasonalThemes',
  ]
  // 'Looks fine' on a blank-photo flag (owner, 10 Nov 2026) names the Partner: an edit area.
  assert.ok(EDIT.includes('blankPhotoClear'))
  for (const key of VIEW) {
    assert.equal(roleMayWrite('partner', SCREEN_ACCESS[key]), false, key)
    assert.equal(roleMayWrite('owner', SCREEN_ACCESS[key]), true, `owner ${key}`)
  }
  // Every key is classified one way or the other.
  assert.deepEqual([...EDIT, ...VIEW].sort(), Object.keys(SCREEN_ACCESS).sort())
  // Nobody else's rights moved: for every other role, writing is opening.
  for (const r of ['owner', 'admin', 'operations', 'tuitions_staff'] as AdminRole[]) {
    for (const roles of Object.values(SCREEN_ACCESS)) assert.equal(roleMayWrite(r, roles), roleSatisfies(r, roles))
  }
})

test('checkAdminRole turns "may not write" into 403 for every method but GET and HEAD', () => {
  const auth = read('lib', 'adminAuth.ts')
  assert.ok(auth.includes('(isReadOnlyRole(actor.adminRole) || !roleMayWrite(actor.adminRole, allowed)) && !opts.self'))
  assert.ok(auth.includes("if (!(await isReadRequest())) return { ok: false, status: 403, error: PARTNER_READ_ONLY }"))
  // The Partner still needs two-factor passed in the session.
  assert.ok(auth.includes('alwaysNeedsTwoFactor(actor.adminRole) && !opts.self'))
})

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

// Every /api/admin route with a write method → what a Partner may do there.
//   edit   the write succeeds (the route's access list names 'partner')
//   view   the write is refused with 403
//   owner  owner only by its own check
//   self   the staff member's own two-factor
// 'retired' (owner, 31 Oct 2026): the route answers 410 to everyone and changes nothing.
const ROUTES: Record<string, 'edit' | 'view' | 'owner' | 'self' | 'mixed' | 'retired'> = {
  'ads': 'retired',
  'applicant-forwards/forward': 'edit',
  'applicant-forwards/outcome': 'edit',
  // Application tracking (owner, 22 Oct 2026): a Partner changes stages on the
  // tuitions they own; reassigning is the Owner's alone.
  'applications/stage': 'mixed',
  'applications/owner': 'owner',
  // Applications v3 follow-ups (owner, 22 Oct 2026): every role that opens the page.
  'applications/follow-up': 'edit',
  'applications/seen': 'edit',
  'photos/looks-fine': 'edit',
  'applications/follow-up/undo': 'edit',
  'applications/tutor-update': 'edit',
  // POST since 27 Oct 2026: a parent's WhatsApp is a recorded follow-up.
  whatsapp: 'edit',
  // People → WhatsApp updates Send / Undo (PR-06).
  'whatsapp-updates': 'edit',
  // Parent interest inbox Send / Undo (PR-10).
  'interest-inbox': 'edit',
  // Team inbox → Contact form Show / Done (PR-20): same access as the inbox.
  'contact-messages': 'edit',
  // Held activity Release / Keep held (PR-08): the site Owner only.
  'held-activity': 'owner',
  // City owners (owner, 22 Oct 2026): the site Owner only.
  'city-owners': 'owner',
  // Withdraw a contact (owner, 27 Oct 2026): the site Owner only.
  'contact-withdraw/list': 'owner',
  'contact-withdraw/search': 'owner',
  'contact-withdraw/withdraw': 'owner',
  'templates/review': 'owner',
  'contact-withdraw/pause': 'owner',
  'contact-withdraw/unpause': 'owner',
  'blog/cover': 'view',
  'blog/generate-cover': 'view',
  'blog/generate': 'view',
  'blog/queue': 'view',
  'blog/queue/draft': 'view',
  'blog': 'view',
  'cleanup': 'view',
  'documents/read-cnic': 'edit',
  'documents/rotate': 'edit',
  'documents/unlock': 'edit',
  // Name doesn't match (owner, 5 Nov 2026): the view gate admits the Partner;
  // lib/docDecisionCore then refuses anyone but the Owner and Backend Support.
  'documents/name-mismatch': 'edit',
  // Documents by staff, Undo (owner, 5 Nov 2026): the Owner only.
  'documents/staff-decisions': 'owner',
  'blocked-signups': 'owner',
  // Search words (PR-22): Owner, Project Managers, the Insights grant.
  'search-words': 'edit',
  'flags': 'edit',
  'follow-ups': 'edit',
  // Check payment status on a Started payment card (owner, 20 Oct 2026):
  // checkAdminRole('partner') — the Owner and the Partner only.
  'follow-ups/payment-check': 'edit',
  // "Not interested" / undo on Follow-ups (owner, 21 Oct 2026): the list's own
  // access (unpaidSignups / signups), both of which name the Partner.
  'follow-ups/not-interested': 'edit',
  // Follow-ups → Tutors taps and the sender-only Undo (owner, 23 Oct 2026).
  'follow-ups/tutor': 'edit',
  // People → Tutors pipeline follow-ups (owner, 8 Nov 2026): the follow-up list's own access.
  'people/follow-up': 'edit',
  // PR-18: Start follow-ups (one tutor at a time) and I'm on it — the follow-up lists' access.
  'people/follow-up-mode': 'edit',
  // PR-48: the follow-up email (no number) — the follow-up lists' access.
  'people/follow-up-email': 'edit',
  // PR-51: the Call pop-up ("Reached them?") — the follow-up lists' access.
  'people/call': 'edit',
  'members/on-it': 'edit',
  'people/welcome': 'edit',
  // Log a call or note / withdraw a note on the Activity tab (owner, 23 Oct 2026).
  'members/notes': 'edit',
  // Follow-ups → Parents taps and Undo; Send status image; the header's Show
  // (owner, 26 Oct 2026).
  'follow-ups/parent': 'edit',
  'follow-ups/status-image': 'edit',
  // Send social links (owner, 31 Oct 2026), beside Send status image.
  'follow-ups/social-links': 'edit',
  'members/reveal-contact': 'edit',
  // Edit name (owner, 27 Oct 2026): tutorEdit / parents, both name the Partner;
  // a verified tutor's name is refused to anyone but the Owner inside the route.
  'members/name': 'edit',
  // WhatsApp number on the Edit tab (owner, 4 Nov 2026): memberWhatsappEdit names the Partner.
  'members/whatsapp': 'edit',
  'members/erase': 'owner',
  // Merge, Not a duplicate and View as (owner, 26 Oct 2026): refuseUnlessOwnerApproval.
  'members/merge': 'owner',
  'members/duplicates': 'owner',
  'view-as/start': 'owner',
  // Ends a View as: called by the member session it swapped in (no admin gate;
  // it only removes that session and puts the Owner's own back).
  'view-as/exit': 'self',
  // Convert account type (owner, 23 Oct 2026): refuseUnlessOwnerApproval — the site Owner only.
  'members/convert': 'owner',
  'members/restore-staff': 'owner',
  // Reply (POST) is an edit; editing a template (PUT) is refused inside the route.
  'inbox': 'mixed',
  'jobs/[id]/notify': 'edit',
  'jobs/[id]/matching-tutors/send': 'edit', // PR-37
  'jobs/[id]': 'edit',
  'jobs/action': 'edit',
  'jobs/contact-number': 'edit',
  // Parent consent (owner, 27 Oct 2026): "Parent agreed" on the consent chip.
  'jobs/create': 'edit',
  // Number first (owner, 31 Oct 2026): the check before the staff form opens.
  'jobs/number-check': 'edit',
  // PR-18: Paste a post (AI fill) and the live contact check — Post a tuition's own access.
  'jobs/ai-extract': 'edit',
  // Read from image (PR-20): same access as Paste a post.
  'jobs/ai-extract-image': 'edit',
  'jobs/contact-check': 'edit',
  // PR-31: Extend by 7 days — the site Owner only (refuseUnlessOwner).
  'jobs/extend-pause': 'view',
  'jobs/paused': 'edit',
  // "Add as new area" while posting is an edit; merging areas is Locations (view).
  'locations/area': 'mixed',
  // Undo an automatic merge (owner, 28 Oct 2026): Owner only, via refuseUnlessOwnerApproval.
  'locations/auto-merges': 'view',
  'locations': 'view',
  // Review added areas (owner, 16 Oct 2026): Owner-only decisions.
  'locations/run-review': 'view',
  // A WhatsApp tap on My sign-ups / Team activity lists only writes the log.
  'my-signups/whatsapp': 'edit',
  'members': 'edit',
  'mfa/backup-codes': 'self',
  'mfa/backup': 'self',
  'mfa/reset': 'view',
  'onboarding-mode': 'view',
  'orphans/create': 'edit',
  'outreach/contact': 'edit',
  'outreach/featured': 'retired',
  'parents/document-review': 'edit',
  'payments/alert-emails': 'view',
  'payments/bank-details': 'view',
  'payments/bank-link': 'view',
  // Finance alerts + the bank email reader switch (owner, 26 Oct 2026): Owner only.
  'finance/alerts': 'view',
  'finance/bank-reader': 'view',
  'finance/fee-range': 'view',
  'payments/refund-due': 'view',
  'payments/settlement/relabel': 'view',
  'payments/settlement/personal': 'view',
  // PR-03 (17 Nov 2026): the bank statement import and Reopen are Owner only; the
  // 10-second Undo belongs to whoever decided (the Partner approves bank-matched receipts).
  'finance/statement': 'view',
  'payments/reopen': 'view',
  'payments/undo-decision': 'edit',
  // The Project Manager approves bank-matched receipts (owner, 15 Nov 2026).
  'payments/decide': 'edit',
  'payments/gateways': 'view',
  'sms/test': 'view',
  // The support WhatsApp number (Applications v3.1): Owner only.
  'settings/support-whatsapp': 'view',
  // "Hide parent numbers when consent isn't recorded" — Owner only.
  'settings/email-types': 'view',
  // PR-18: Who gets OTP alerts — Notification settings, the Owner only (refused in the route).
  'settings/otp-alerts': 'view',
  // PR-31: Tuition postings — the site Owner only (refuseUnlessOwner).
  'settings/tuition-pause': 'view',
  // PR-41: Seasonal → Holiday snowfall — the site Owner only (refuseUnlessOwner).
  'settings/holiday-snowfall': 'view',
  // PR-50: Seasonal → Holiday fireworks — the site Owner only (refuseUnlessOwner).
  'settings/holiday-fireworks': 'view',
  // PR-51: Seasonal themes and the Owner's preview — the site Owner only (refuseUnlessOwner).
  'settings/seasonal-themes': 'view',
  'settings/seasonal-themes/preview': 'view',
  // PR-35: Tutor onboarding — the site Owner only (refuseUnlessOwner).
  'settings/tutor-onboarding': 'view',
  // PR-42: Documents due within ___ days — the site Owner only (refuseUnlessOwner).
  'settings/docs-due': 'view',
  'payments/reconciliation': 'view',
  'payments/refund': 'view',
  'payments/settlement/credits': 'view',
  'payments/settlement/links': 'view',
  'payments/settlement': 'view',
  'payments/switches': 'view',
  'paypro/test-order': 'owner',
  // Receipt "Checked" (Admin, Backend Support) and the Owner's undo of a staff approval (owner, 31 Oct 2026).
  'payments/receipt-check': 'view',
  'payments/staff-approvals': 'owner',
  'plans': 'view',
  'profile-photo/crop': 'edit',
  'profile-photo/rotate': 'edit',
  'reauth': 'self',
  'reports': 'edit',
  // Parent reviews (owner, 27 Oct 2026): approving / rejecting is the Owner's alone.
  'reviews/decide': 'owner',
  'summary/refresh': 'edit',
  'social': 'view',
  'staff-signups/claims': 'retired',
  // Monthly targets (owner, 16 Oct 2026): Owner only by its own check
  // (refuseUnlessOwnerTargets → 403 + the Owner is alerted).
  'team-activity/targets': 'owner',
  // PR-28: reassign a paid tutor's credit / private realistic target — Owner
  // only by its own check (refuseUnlessOwnerTargets → 403 + the Owner is alerted).
  'team-activity/credits': 'owner',
  'staff-signups/claims/decide': 'retired',
  'taxonomy/core': 'view',
  'team': 'view',
  'team/joined': 'view',
  // Owner only since 16 Nov 2026 (one SMS code for life — clearing can lock a member out).
  'tutors/clear-mobile': 'owner',
  'tutors/cnic-reveal': 'edit',
  // PR-07: the home address Show, like the CNIC number (reviewers; logged).
  'members/address-reveal': 'edit',
  'tutors/document-review': 'edit',
  'tutors/name-checked': 'edit',
  'tutors/edit': 'edit',
  'tutors/media': 'edit',
  'tutors/moderate': 'edit',
  'tutors/slug': 'edit',
  // PR-24: Owner only inside (refuseUnlessOwnerModeration).
  'tutors/fix-address': 'edit',
  'tutors/video-visibility': 'edit',
  'unmet-searches/done': 'view',
  'unmet-searches/search-word': 'view',
  'unmet-searches/subject': 'view',
  'users/second-role': 'view',
  // PR-32: the Partners' ledger — STRICTLY the single Owner (gateLedger → refuseUnlessOwner).
  'ledger/categories': 'owner',
  'ledger/close-year': 'owner', // PR-33
  'ledger/entries': 'owner',
  'ledger/entries/[id]': 'owner',
  'ledger/entries/[id]/receipt': 'owner',
  'ledger/entries/[id]/void': 'owner',
  'ledger/settings': 'owner',
}

/** The access lists a route passes to checkAdminRole, resolved to role lists. */
function gates(src: string): AdminRole[][] {
  const out: AdminRole[][] = []
  for (const m of src.matchAll(/checkAdminRole\(([^\n]*)\)/g)) {
    const arg = m[1]
    const keys = [...arg.matchAll(/SCREEN_ACCESS\.(\w+)/g)].map((k) => k[1] as Key)
    if (keys.length > 0) for (const k of keys) out.push(SCREEN_ACCESS[k])
    else out.push([...arg.matchAll(/'(\w+)'/g)].map((r) => r[1] as AdminRole))
  }
  return out
}

test('every admin write route is classified, and its own access list agrees', () => {
  const root = path.join('app', 'api', 'admin')
  const files = walk(root).filter((f) => /route\.tsx?$/.test(f))
  const seen = new Set<string>()
  for (const f of files) {
    const src = readFileSync(f, 'utf8')
    if (!/export (async )?function (POST|PUT|PATCH|DELETE)/.test(src)) continue
    const key = path.relative(root, path.dirname(f)).split(path.sep).join('/')
    seen.add(key)
    const want = ROUTES[key]
    assert.ok(want, `classify the new admin write route "${key}" in scripts/test-partner-areas.ts`)
    if (want === 'retired') {
      assert.match(src, /return retiredApi\(\)/, `${key} is retired`)
      continue
    }
    if (want === 'self' || want === 'owner') continue
    const g = gates(src)
    assert.ok(g.length > 0, `${key} calls checkAdminRole with a readable access list`)
    const anyWrite = g.some((roles) => roleMayWrite('partner', roles))
    const allWrite = g.every((roles) => roleMayWrite('partner', roles))
    if (want === 'edit') assert.ok(anyWrite, `${key}: a Partner write must succeed`)
    if (want === 'view') assert.ok(!anyWrite, `${key}: a Partner write must be refused (403)`)
    if (want === 'mixed') assert.ok(anyWrite, `${key}: the edit half must succeed`)
    void allWrite
  }
  assert.deepEqual([...seen].sort(), Object.keys(ROUTES).sort(), 'the list matches the routes that exist')
})

test('the mixed routes refuse their view-only half inside the route', () => {
  // Team inbox: reply is an edit; editing the shared templates is not.
  const inbox = read('app', 'api', 'admin', 'inbox', 'route.ts')
  assert.ok(inbox.includes("if (!roleMayWrite(gate.actor.adminRole, ['admin']))"))
  assert.equal(roleMayWrite('partner', ['admin']), false)
  // Areas: adding one while posting is allowed; merging is Locations.
  const area = read('app', 'api', 'admin', 'locations', 'area', 'route.ts')
  assert.ok(area.includes("action === 'add' ? SCREEN_ACCESS.jobsPost : SCREEN_ACCESS.seo"))
  assert.ok(area.includes('refuseUnlessOwnerApproval('), 'merges are Owner-only')
  assert.equal(roleMayWrite('partner', SCREEN_ACCESS.seo), false)
  assert.equal(roleMayWrite('partner', SCREEN_ACCESS.jobsPost), true)
  // Suspend, ban, lift a ban and change a mobile are the Owner's alone (owner,
  // 15 Nov 2026); a Partner warns and verifies a mobile manually.
  const members = read('app', 'api', 'admin', 'members', 'route.ts')
  assert.ok(members.includes('refuseUnlessOwnerModeration(actor'))
  assert.ok(members.includes('memberActionAllowed(actor.adminRole'))
  assert.equal(roleMayWrite('partner', SCREEN_ACCESS.memberSuspendBan), false)
  assert.equal(roleMayWrite('owner', SCREEN_ACCESS.memberSuspendBan), true)
  assert.equal(roleMayWrite('partner', SCREEN_ACCESS.memberWarn), true)
  assert.equal(roleMayWrite('partner', SCREEN_ACCESS.memberVerifyMobile), true)
  // The member page reads the same rule, and both are audited.
  assert.ok(read('app', 'admin', 'users', '[id]', 'page.tsx').includes('canSuspendBan={pageActs.suspendBan}'))
  const moderation = read('lib', 'moderation.ts')
  assert.ok(moderation.includes("action: 'member.unban'") && moderation.includes("action: 'member.ban'"))
  assert.equal(roleMayWrite('partner', []), false)
  // Owner protection is still applied to every member change.
  assert.ok(members.includes('refuseOwnerTarget('))
})

test('which admin pages show their buttons to a Partner', () => {
  for (const p of ['/admin/tutors', '/admin/tutors/abc', '/admin/parents', '/admin/users', '/admin/users/abc', '/admin/users/unpaid-signups', '/admin/users/featured-whatsapp', '/admin/signups', '/admin/jobs', '/admin/jobs/new', '/admin/jobs/abc/edit', '/admin/jobs/paused', '/admin/jobs/duplicates', '/admin/jobs/applicants', '/admin/inbox', '/admin/reports', '/admin/flags', '/admin/overview/todo-stuck', '/admin/overview/todo-docs', '/admin/security']) {
    assert.equal(partnerEditsPath(p), true, p)
  }
  for (const p of ['/admin', '/admin/finance', '/admin/finance/settlement', '/admin/payments', '/admin/payments/settings/gateways', '/admin/payments/bank-details', '/admin/plans', '/admin/settings/subjects', '/admin/seo/locations', '/admin/seo/landing', '/admin/seo/indexing', '/admin/blog', '/admin/blog/new', '/admin/blog/queue', '/admin/social', '/admin/ads', '/admin/team', '/admin/audit', '/admin/staff-activity', '/admin/overview/todo-unmet', '/admin/usersx']) {
    assert.equal(partnerEditsPath(p), false, p)
  }
})

test('"Project Manager" is a label only: Owner and Partner both read it; roles are unchanged', () => {
  assert.equal(PROJECT_MANAGER, 'Project Manager')
  assert.equal(roleBadge('owner'), 'Project Manager')
  assert.equal(roleBadge('partner'), 'Project Manager')
  assert.equal(ROLE_LABEL.owner, 'Project Manager')
  assert.equal(ROLE_LABEL.partner, 'Project Manager')
  assert.equal(roleWord('owner'), 'Project Manager')
  assert.equal(roleWord('partner'), 'Project Manager')
  assert.equal(roleWord('operations'), 'Operations')
  assert.equal(roleWord('system'), 'system')
  for (const r of ['admin', 'operations', 'tuitions_staff']) assert.equal(roleBadge(r), 'Admin')
  // Approvals are the Owner's alone (owner, 15 Oct 2026).
  assert.equal(PARTNER_ROLE_OPTION, 'Project Manager — edits tutors, parents and tuitions; can approve documents and bank-matched receipts; finance view only; two-factor required')
  const team = read('app', 'admin', 'team', 'TeamClient.tsx')
  assert.ok(team.includes("label: 'Project Manager', blurb: 'edits tutors, parents and tuitions; can approve documents and bank-matched receipts; finance view only; two-factor required'"))
  // Only the Owner, on their own card, sees "(account owner)".
  assert.ok(team.includes("s.isMe && s.adminRole === 'owner' && viewerRole === 'owner'"))
  assert.ok(team.includes('(account owner)'))
  // The stored role names did not change.
  assert.ok(read('lib', 'staff.ts').includes("ASSIGNABLE_ROLES: AdminRole[] = ['admin', 'supervisor', 'operations', 'tuitions_staff', 'backend_support', 'partner']"))
})

test('the database keeps a Partner out of the view-only tables (migration 170)', () => {
  const sql = read('supabase', 'migrations', '170_partner_edit_areas_one_off_emails.sql')
  assert.ok(sql.includes('create or replace function public.is_admin_full_writer()'))
  assert.ok(sql.includes("p.admin_role is distinct from 'partner'"))
  for (const t of ['profiles', 'tutor_profiles', 'tutor_subjects', 'user_documents', 'children', 'jobs', 'job_subjects', 'applications', 'demo_requests']) {
    assert.ok(sql.includes(`'${t}'`), `${t} stays editable`)
  }
  assert.ok(!/begin;|commit;/i.test(sql), 'the runner owns the transaction')
})
