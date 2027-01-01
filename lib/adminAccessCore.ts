// lib/adminAccessCore.ts
//
// PURE admin access rules — no next/navigation, no Supabase, no server-only —
// so the whole access matrix is unit-testable and client-safe. lib/adminAuth
// imports and re-exports everything here; existing callers that import from
// '@/lib/adminAuth' are unaffected.
//
// The role tree (owner, 14 Sep 2026 + PR106-H2):
//   owner           everything, plus the Team screen and every approval
//                   (OWNER-ONLY APPROVALS below, owner 15 Oct 2026).
//   admin           everything except Team and approvals.
//   supervisor      (owner, 24 Oct 2026) every screen Operations opens, plus
//                   the tuition actions; SEES every staff member's lists in
//                   Applications, Follow-ups, Paid tutors and Tuitions (the
//                   Staff filter opens on All) but CHANGES only items on their
//                   own tuitions and in their own cities (supervisorScope).
//                   Owner-only actions stay owner-only.
//   operations      office staff: tuitions, assisting, marketing, SEO; views
//                   the verification queues (approvals are Owner only).
//   tuitions_staff  RESTRICTED: the Tuitions group (the board, Post a tuition,
//                   Paused tuitions, Duplicates, Applicants to forward, Team
//                   activity without its Verifications tab) and the two
//                   outreach lists, plus their own Two-factor page and sign
//                   out. Everything else is refused on
//                   the server, not just hidden.
//   backend_support (owner, 31 Oct 2026; widened 3 Nov 2026) works Follow-ups
//                   (Tutors and Parents), Applications and Paid tutors, replies
//                   in the Team inbox, views People and member pages, logs calls
//                   and notes, marks a receipt "checked", and approves a receipt
//                   ONLY when it is matched to a real bank credit
//                   (lib/staffReceiptCore). Since 3 Nov 2026 it also opens the
//                   Overview WITHOUT money (counts only — revenue, amounts,
//                   Finance and the bank reader stay hidden; Team overview too),
//                   posts tuitions like Tuitions staff, sees every tuition read
//                   only and edits only the tuitions it posted
//                   (backendSupportMayEditTuition), and carries a staff link
//                   (My sign-ups). Never Finance, revenue, bank details,
//                   gateways, merge/convert/erase/suspend/ban, settings, roles,
//                   staff, templates or CNIC numbers. Its write lists are
//                   explicit; a new screen is closed to it by default.
//   partner         EDITS TUTORS, PARENTS AND TUITIONS; EVERYTHING ELSE VIEW
//                   ONLY (owner, 13 Oct 2026, later the same day — this replaces
//                   the "full management" of migration 165). A Partner may OPEN
//                   every screen (roleSatisfies admits the role everywhere, so
//                   pages, the menu and GET routes are unchanged), but may only
//                   WRITE where the screen's list names 'partner'
//                   (roleMayWrite). checkAdminRole refuses any other write with
//                   403, whatever the route. Never the Owner account
//                   (ownerProtection / staffChangeProblem below, lib/ownerGuard).
//                   Two-factor is always required of a Partner. Since 15 Nov
//                   2026 a Partner also approves and rejects documents and
//                   approves bank-matched receipts (like Backend Support).
//
// 'owner' satisfies every check, so callers list the OTHER roles that qualify
// and never have to remember to add owner.

export type AdminRole = 'owner' | 'admin' | 'supervisor' | 'operations' | 'tuitions_staff' | 'partner' | 'backend_support'

/**
 * Screens ONLY the single Owner account may see, open or change (PR-31) — the
 * Project Managers too are kept out, although roleSatisfies admits them to
 * every other screen. The nav, the page (requireOwnerOnly) and the route
 * (refuseUnlessOwner) all read this.
 */
export const OWNER_ONLY_SCREENS: ReadonlySet<string> = new Set(['tuitionSettings', 'partnersLedger', 'onboardingSettings', 'seasonalThemes'])

/** May this role open this screen, counting the strictly Owner-only ones? */
export function screenOpenFor(actorRole: AdminRole, screen: string, allowed: AdminRole[]): boolean {
  if (OWNER_ONLY_SCREENS.has(screen)) return actorRole === 'owner'
  return roleSatisfies(actorRole, allowed)
}

export function roleSatisfies(actorRole: AdminRole, allowed: AdminRole[]): boolean {
  return actorRole === 'owner' || actorRole === 'partner' || allowed.includes(actorRole)
}

/**
 * May this role CHANGE things on a screen whose access list is `allowed`?
 * Everyone except the Partner: the same answer as roleSatisfies. The Partner:
 * only when the list names 'partner' — opening a screen and changing it are two
 * different questions for that role (owner, 13 Oct 2026).
 */
export function roleMayWrite(actorRole: AdminRole, allowed: AdminRole[]): boolean {
  if (actorRole === 'partner') return allowed.includes('partner')
  return roleSatisfies(actorRole, allowed)
}

/** The words a Partner sees when a write is refused. */
export const PARTNER_VIEW_ONLY = 'View only. Your account cannot change this.'

/**
 * The admin pages a Partner may CHANGE things on — presentation only (which
 * screens show their buttons). The control is roleMayWrite on the server.
 * Tutors, parents, People (and its outreach lists), Abandoned signups, the
 * tuition board and everything under it, Reports, Flagged messages, the Team
 * inbox, and the Overview work lists (not Unmet searches).
 */
const PARTNER_EDIT_PREFIXES = ['/admin/tutors', '/admin/parents', '/admin/users', '/admin/follow-ups', '/admin/signups', '/admin/orphans', '/admin/jobs', '/admin/reports', '/admin/flags', '/admin/inbox', '/admin/overview', '/admin/security', '/admin/whatsapp-updates']
const PARTNER_VIEW_PREFIXES = ['/admin/overview/todo-unmet']

export function partnerEditsPath(pathname: string | null | undefined): boolean {
  const p = (pathname ?? '').replace(/\/+$/, '') || '/admin'
  const under = (prefix: string) => p === prefix || p.startsWith(prefix + '/')
  if (PARTNER_VIEW_PREFIXES.some(under)) return false
  return PARTNER_EDIT_PREFIXES.some(under)
}

/**
 * A role that may change nothing ANYWHERE. No role is like that today: the
 * Partner changes some areas and views the rest (roleMayWrite). Kept so a
 * future fully view-only role is one line here.
 */
export function isReadOnlyRole(role: AdminRole | null | undefined): boolean {
  void role
  return false
}

/** Roles that must ALWAYS have two-factor on — no grace window, and no admin
 *  request is served to a session that has not passed it. Every staff role
 *  since 15 Oct 2026 (owner: "same flow as Partner"); it was the Partner only. */
export const STAFF_ROLES: AdminRole[] = ['owner', 'admin', 'supervisor', 'operations', 'tuitions_staff', 'partner', 'backend_support']
export function alwaysNeedsTwoFactor(role: AdminRole | null | undefined): boolean {
  return !!role && STAFF_ROLES.includes(role)
}

/** The Owner and the Project Managers manage the team boards; they carry no
 *  join link and are not rows on them. */
export const TEAM_MANAGER_ROLES: AdminRole[] = ['owner', 'partner']

/** Every staff role that does the work — earns sign-up credit and appears on
 *  Team activity, Team overview and the staff filters (owner, 4 Nov 2026).
 *  DERIVED from STAFF_ROLES, so a role added later appears automatically. */
export const WORKING_STAFF_ROLES: AdminRole[] = STAFF_ROLES.filter((r) => !TEAM_MANAGER_ROLES.includes(r))

// ---------------------------------------------------------------------------
// OWNER PROTECTION (owner, 13 Oct 2026). Pure rules; the server applies them in
// lib/ownerGuard and lib/staff. Hiding a button is never the control.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// OWNER-ONLY APPROVALS (owner, 15 Oct 2026). Only the Owner account may:
//   • approve / reject (re-upload) a tutor's or parent's CNIC, selfie, profile
//     photo, address or video, type or confirm a CNIC number (and read one
//     from the photo), rotate or crop a document or profile photo, and unlock
//     an approved CNIC or selfie;
//   • approve / reject a bank-transfer receipt;
//   • approve / reject a staff sign-up claim.
// Every other role (Project Manager, Admin, Operations, Tuitions staff) may
// still OPEN the queues and records — view only. The server refuses them with
// 403 (lib/ownerGuard refuseUnlessOwnerApproval, which also alerts the Owner),
// and the screens hide the controls (canApprove).
// ---------------------------------------------------------------------------

export const OWNER_ONLY_APPROVAL = 'Only the Owner can approve or reject. Your account can view this.'

/** Suspend, reinstate, ban, lift a ban, change a member's mobile: the Owner
 *  only (owner, 15 Nov 2026). The words every other role is refused with. */
export const OWNER_ONLY_MODERATION = 'Only the Owner can do this. Ask the Owner if it is needed.'

/** May this role suspend, reinstate, ban, lift a ban or change a mobile? */
export function canModerateAccounts(role: AdminRole | null | undefined): boolean {
  return role === 'owner'
}

/**
 * May this role clear a member's mobile verification? The Owner only (owner,
 * 16 Nov 2026): under the one-SMS-code-for-life rule, clearing can lock a
 * member out. "Verify mobile manually" is a different action and unchanged.
 */
export function canClearMobileVerification(role: AdminRole | null | undefined): boolean {
  return role === 'owner'
}

/** Every staff role — used where a route must SEE every caller so it can refuse
 *  the ones that are not allowed with the Owner's blocked-attempt alert. */
export const ALL_STAFF_ROLES: AdminRole[] = ['admin', 'supervisor', 'operations', 'tuitions_staff', 'partner', 'backend_support']

/** May this role make an approval decision? The Owner only. */
export function canApprove(role: AdminRole | null | undefined): boolean {
  return role === 'owner'
}

export const OWNER_PROTECTED = 'Only the Owner can change the Owner account.'
// SINGLE-OWNER LOCK (owner, 31 Oct 2026 — permanent): TutorMint has exactly one
// Owner, forever. Nobody — the Owner included — can make another account Owner,
// change the Owner's role, transfer ownership, or remove the Owner. The database
// refuses it too (migration 215, guard_single_owner), even for the service role.
export const OWNER_ONLY_OWNERSHIP = 'TutorMint has exactly one Owner. Ownership cannot be given, changed or transferred.'
export const OWNER_ROLE_FIXED = 'The Owner role cannot be changed or removed.'
export const PARTNER_PROTECTED = 'Only the account owner can change or remove a Project Manager.'

/**
 * May this actor change the TARGET account at all — edit it, pause, suspend,
 * warn, ban, change its password, email, mobile number or two-factor, or remove
 * it? Returns the refusal in words, or null when allowed. Nobody except the
 * Owner may touch the Owner account.
 */
export function ownerProtection(
  actorRole: AdminRole | null | undefined,
  targetRole: string | null | undefined,
): string | null {
  if (targetRole === 'owner' && actorRole !== 'owner') return OWNER_PROTECTED
  return null
}

/**
 * A change to a staff member's role, or their removal (`newRole` null). On top
 * of ownerProtection: nobody but the Owner hands out the Owner role, and a
 * Partner cannot demote, remove or reset another Partner.
 */
export function staffChangeProblem(
  actorRole: AdminRole | null | undefined,
  targetRole: string | null | undefined,
  newRole?: string | null,
): string | null {
  const owner = ownerProtection(actorRole, targetRole)
  if (owner) return owner
  // Single-Owner lock: nobody, the Owner included, hands out the Owner role,
  // and the Owner's own role is never changed or removed.
  if (newRole === 'owner') return OWNER_ONLY_OWNERSHIP
  // newRole undefined = not a role change (a two-factor reset); null = removal.
  if (targetRole === 'owner' && newRole !== undefined) return OWNER_ROLE_FIXED
  if (targetRole === 'partner' && actorRole !== 'owner') return PARTNER_PROTECTED
  return null
}

/** The owner and the Partner see the real staff roles; everyone else sees the
 *  one word "Admin" for every staff member (owner, 8 Oct 2026, item 2). */
export function seesRealRoles(viewer: AdminRole | null | undefined): boolean {
  return viewer === 'owner' || viewer === 'partner'
}

/** What the Owner and the Partner are both called, everywhere a role is shown
 *  (owner, 13 Oct 2026). A label only: the internal role names, the rights and
 *  Owner protection do not change. */
export const PROJECT_MANAGER = 'Project Manager'

/** The Partner's line in the Team role dropdown. */
export const PARTNER_ROLE_OPTION = 'Project Manager — edits tutors, parents and tuitions; can approve documents and bank-matched receipts; finance view only; two-factor required'

/** The real role, in words — for the owner and the Partner (Team page). */
export const ROLE_LABEL: Record<AdminRole, string> = {
  owner: PROJECT_MANAGER,
  partner: PROJECT_MANAGER,
  admin: 'Admin',
  supervisor: 'Manager',
  operations: 'Operations',
  tuitions_staff: 'Tuitions staff',
  backend_support: 'Backend Support',
}

/**
 * The badge a staff member wears (header, Overview, People pages). Owner and
 * Partner both show as "Project Manager"; Admin, Operations and Tuitions staff
 * all show as "Admin". The owner and the Partner see the real role of other
 * staff (pass their role as `viewer`); rights never depend on this word.
 */
export function roleBadge(role: string | null | undefined, viewer?: AdminRole | null): string {
  if (!role) return ''
  if (seesRealRoles(viewer ?? null)) return ROLE_LABEL[role as AdminRole] ?? role
  if (role === 'owner' || role === 'partner') return PROJECT_MANAGER
  // A Manager (internal 'supervisor', owner 27 Oct 2026) wears "Manager" for
  // every viewer — before this it showed "Admin", like every other staff role.
  if (role === 'supervisor') return ROLE_LABEL.supervisor
  // Backend Support (owner, 31 Oct 2026) wears its own name for every viewer.
  if (role === 'backend_support') return ROLE_LABEL.backend_support
  return 'Admin'
}

/**
 * Where a role lands when it opens /admin, and where a refused guard sends it.
 * Most roles' home is the Overview; tuitions_staff cannot see Overview figures,
 * so its home is the tuition board. requireAdminRole() redirects here on a
 * failed check, so a refused tuitions_staff never bounces to a screen it also
 * cannot open (which would loop).
 */
export function adminHomeFor(role: AdminRole): string {
  return role === 'tuitions_staff' ? '/admin/jobs' : '/admin'
}

/**
 * Which screen each role may open. Drives the nav and the guards.
 *
 * 'admin' has FULL ACCESS EVERYWHERE EXCEPT the Team screen — so every entry
 * except `team` includes 'admin'. 'operations' is office staff and holds the
 * day-to-day subset. `team`, `paymentsSwitches` and `cleanup` are `[]`, which
 * roleSatisfies() admits ONLY for the owner. 'tuitions_staff' appears ONLY in
 * jobs/jobsPost/jobsMutate and staffActivity (self-scoped in the page), so
 * every other screen's guard fails for it.
 */
export const SCREEN_ACCESS = withSupervisor({
  // The Overview landing and its figures. Every full role sees it; the
  // restricted tuitions_staff does NOT (its figures are refused), so this key
  // keeps it out of that role's nav and redirects it away from /admin.
  overview: ['admin', 'operations', 'backend_support'] as AdminRole[],
  // Refresh the pre-calculated Overview figures and badges (owner, 1 Nov 2026):
  // not a change to any data, so the Partner may press it too.
  summaryRefresh: ['admin', 'operations', 'partner', 'backend_support'] as AdminRole[],
  // The tutor and parent verification queues: open to these roles; the
  // approve / reject decisions themselves are the Owner's alone (canApprove).
  // Backend Support joined the tutor and parent screens (owner, 20 Nov 2026 —
  // PR-12: "full actions on the tutor/parent screens, never rupees"). The
  // Owner-only decisions inside them stay refused by lib/ownerGuard.
  tutors: ['admin', 'operations', 'partner', 'backend_support'] as AdminRole[],
  // Staff who decide identity documents besides the Owner (owner, 5 Nov 2026,
  // lib/docDecisionCore). The review routes admit these on top of tutors /
  // parents; what they may decide is lib/docDecisionCore staffDocRefusal.
  documentDecide: ['backend_support', 'partner'] as AdminRole[],
  // OPENING a member's identity images full size (owner, 15 Nov 2026): every
  // staff role that reviews documents — the Owner, the Project Managers and
  // Backend Support — plus Admin, Manager and Operations, who already opened
  // the review cards. The images stay staff-only, private and unsigned.
  documentView: ['admin', 'operations', 'partner', 'backend_support'] as AdminRole[],
  // The Owner's "Documents approved by staff" list with Undo (Owner; the
  // Partner views).
  staffDocDecisions: [] as AdminRole[],
  // "Blocked re-sign-ups" (owner, 20 Nov 2026 — PR-11): numbers of erased
  // accounts refused at sign-up. The Owner allows / keeps blocked; the Partner views.
  blockedSignups: [] as AdminRole[],
  parents: ['admin', 'operations', 'partner', 'backend_support'] as AdminRole[],
  // OWNER AND PARTNER AREAS (owner, 8 Oct 2026, item 3; Partner full rights
  // from 13 Oct): `[]` = the owner and the Partner (roleSatisfies admits both),
  // everyone else gets 403 and no menu item. Finance, the Overview revenue figure, payment amounts and
  // totals, Plans and prices, Payment gateways + the settlement check, Team and
  // the Audit log.
  finance: [] as AdminRole[],
  revenue: [] as AdminRole[],
  paymentAmounts: [] as AdminRole[],
  plans: [] as AdminRole[],
  plansMutate: [] as AdminRole[],
  // Payments: admin and operations see each payment's STATUS (to help tutors),
  // never an amount or a total — the amounts are removed on the server.
  // Backend Support sees payment STATUS too (amounts removed), to mark a receipt
  // checked and approve a matched one (owner, 31 Oct 2026).
  payments: ['admin', 'operations', 'backend_support'] as AdminRole[],
  // "Checked for the owner" on a bank-transfer receipt (owner, 31 Oct 2026).
  receiptCheck: ['admin', 'backend_support'] as AdminRole[],
  // The Backend Support KPI card (owner, 31 Oct 2026): the role itself, and the
  // Owner and the Partner (roleSatisfies admits both).
  backendSupportKpi: ['backend_support'] as AdminRole[],
  // Approving or rejecting a bank-transfer receipt: owner, admin and operations
  // (owner, 11 Oct 2026). The Partner views; the server refuses their POST.
  paymentsApprove: ['admin', 'operations'] as AdminRole[],
  // Approving a receipt MATCHED to a bank credit (lib/staffReceiptCore):
  // Backend Support (31 Oct 2026) and the Project Managers (owner, 15 Nov
  // 2026). Logged, in the Owner's daily list, with the Owner's Undo. Rejecting
  // any receipt, and approving one with no matching credit, stay Owner-only.
  receiptStaffApprove: ['backend_support', 'partner'] as AdminRole[],
  // Marking a payment refunded is money in rupees: owner only.
  paymentsRefund: [] as AdminRole[],
  paymentsSettings: ['admin'] as AdminRole[],
  // PayPro reconciliation moved into Payment gateways → Settlement check
  // (owner, 6 Oct 2026): owner only, like that screen. `[]` = owner only.
  reconciliation: [] as AdminRole[],
  // The Duplicates view and its one-tap merge (owner, 6 Oct 2026).
  // Tuitions staff open it too since it joined the Tuitions group (owner,
  // 15 Oct 2026); merging stays admin + Partner.
  duplicates: ['admin', 'operations', 'tuitions_staff', 'partner'] as AdminRole[],
  duplicatesMerge: ['admin', 'partner'] as AdminRole[],
  // Opening checkout to ALL members is an owner decision. `[]` = owner only.
  paymentsSwitches: [] as AdminRole[],
  // Admin → Settings → Payment gateways (owner, 6 Oct 2026, item 19): owner
  // ONLY, enforced on the server (an admin or staff role gets 403).
  paymentGateways: [] as AdminRole[],
  // The support WhatsApp number every Applications message ends with
  // (app_settings 'support.whatsapp'; owner, 23 Oct 2026): Owner only.
  supportNumber: [] as AdminRole[],
  // Admin → Settings → SMS (owner, 15 Oct 2026): Owner only; the Partner views
  // (roleSatisfies admits them) but cannot send a test (roleMayWrite is false).
  smsHealth: [] as AdminRole[],
  // Admin → Settings → Email (owner, 16 Oct 2026): the send log and failed
  // emails. Owner and admin; the Partner views. Read only — no write route.
  emailHealth: ['admin'] as AdminRole[],
  // Admin → Settings → Messaging (owner, 31 Oct 2026): Email, Email usage and
  // SMS on one page. The page opens to emailHealth's roles; the usage and SMS
  // sections show only to the roles in their own lists (emailUsage, smsHealth).
  messaging: ['admin'] as AdminRole[],
  // Admin → Settings → Subjects (owner, 7 Oct 2026): which subjects are a
  // level's "Main subjects". Owner and admin only, enforced on the server.
  subjectsCore: ['admin'] as AdminRole[],
  // A second-role account for a member, created by support (owner, 8 Oct 2026):
  // owner and Admin only.
  // Backend Support may create a PARENT account for a tutor (owner, 15 Nov
  // 2026; the route refuses it any other kind).
  secondRole: ['admin', 'backend_support'] as AdminRole[],
  // Staff management is the ONE thing an Admin does not get. `[]` = owner only.
  team: [] as AdminRole[],
  reports: ['admin', 'operations', 'partner'] as AdminRole[],
  // Trust → Reviews (owner, 27 Oct 2026): parent reviews waiting for approval.
  // Staff may READ the queue; only the Owner approves or rejects
  // (refuseUnlessOwnerApproval in /api/admin/reviews/decide).
  reviews: ['admin', 'operations'] as AdminRole[],
  inbox: ['admin', 'operations', 'partner', 'backend_support'] as AdminRole[],
  // The tuition board. Operations and the restricted tuitions_staff work it
  // day-to-day. MUTATE is close / pause / resume / unfeature — nothing is
  // deleted (PR49 §4), so it is safe for tuitions_staff too (the role's whole
  // job is managing tuitions, which the owner's spec grants close/reopen).
  // Backend Support (owner, 3 Nov 2026) sees every tuition read only and posts
  // like Tuitions staff; it edits only the tuitions it posted
  // (backendSupportMayEditTuition, lib/supervisorScope) and is NOT in
  // jobsMutate, so it never closes, pauses or resumes anyone's tuition.
  jobs: ['admin', 'operations', 'tuitions_staff', 'partner', 'backend_support'] as AdminRole[],
  jobsMutate: ['admin', 'tuitions_staff', 'partner'] as AdminRole[],
  jobsPost: ['admin', 'operations', 'tuitions_staff', 'partner', 'backend_support'] as AdminRole[],
  // Marketplace → Paused tuitions (owner, 8 Oct 2026): every role that can post
  // tuitions sees the auto-paused list and may Resume (one or many).
  pausedTuitions: ['admin', 'operations', 'tuitions_staff', 'partner'] as AdminRole[],
  // Marketplace → Applicants to forward (owner, 10 Oct 2026): tell a tuition's
  // parent which paid tutors applied. Owner, admin, operations and tuitions
  // staff act; the Partner views (refused on every write by checkAdminRole).
  applicantForwards: ['admin', 'operations', 'tuitions_staff', 'partner', 'backend_support'] as AdminRole[],
  // Parent consent for listings (owner, 27 Oct 2026): record "Parent agreed"
  // and "Ask parent" on WhatsApp — every role that posts tuitions.
  tuitionConsent: ['admin', 'operations', 'tuitions_staff', 'partner'] as AdminRole[],
  // Notification settings and Email usage (owner, 27 Oct 2026): Owner only; the
  // Partner views.
  notificationSettings: [] as AdminRole[],
  /** Settings → Tuition postings (PR-31): STRICTLY the single Owner — the
   *  Project Managers too are refused (OWNER_ONLY_SCREENS, refuseUnlessOwner). */
  tuitionSettings: [] as AdminRole[],
  /** Settings → Tutor onboarding (PR-35): STRICTLY the single Owner — which
   *  steps are Before fee / After fee (OWNER_ONLY_SCREENS, refuseUnlessOwner). */
  onboardingSettings: [] as AdminRole[],
  /** Seasonal themes (PR-51; its own page since PR-53): STRICTLY the single
   *  Owner — theme dates, button colours, the everyday pair, greeting strips,
   *  effects and Preview (OWNER_ONLY_SCREENS, refuseUnlessOwner). */
  seasonalThemes: [] as AdminRole[],
  /** Finance → Partners' ledger (PR-32): STRICTLY the single Owner — the page,
   *  its PDF, CSV, receipts and API; nobody else, the Project Managers included. */
  partnersLedger: [] as AdminRole[],
  emailUsage: [] as AdminRole[],
  // Tuitions → City owners (owner, 22 Oct 2026): only the site Owner edits;
  // the Partner views (roleMayWrite refuses them, the list names nobody).
  cityOwners: [] as AdminRole[],
  users: ['admin', 'operations', 'partner', 'backend_support'] as AdminRole[],
  // VIEWING People and member pages (owner, 31 Oct 2026): `users` plus Backend
  // Support. Every member ACTION route stays on `users`, so Backend Support can
  // open a member and never warn, suspend, ban or change a number.
  usersView: ['admin', 'operations', 'partner', 'backend_support'] as AdminRole[],
  // People with Follow-ups merged in (owner, 8 Nov 2026): every role that
  // opened either page. Each tab keeps its own list (lib/peopleTabsCore), so
  // Tuitions staff see the Tutors tab only, as they saw Follow-ups → Tutors.
  people: ['admin', 'operations', 'partner', 'backend_support', 'tuitions_staff'] as AdminRole[],
  // The Activity tab on a member's admin page (owner, 23 Oct 2026): every role
  // that works tutors — Tuitions staff too, because Paid tutors opens it — and
  // "Log a call or note" (the Partner may write here).
  memberActivity: ['admin', 'operations', 'tuitions_staff', 'partner', 'backend_support'] as AdminRole[],
  // Tuitions → Paid tutors (owner, 23 Oct 2026): has every paid tutor been served?
  paidTutors: ['admin', 'operations', 'tuitions_staff', 'partner', 'backend_support'] as AdminRole[],
  // Convert account type, Parent ↔ Tutor (owner, 23 Oct 2026): the site Owner
  // ONLY. `[]` lets the Partner view the page (roleSatisfies) but the route
  // refuses everyone but the Owner (refuseUnlessOwnerApproval).
  convertAccount: [] as AdminRole[],
  // Trust → Withdraw a contact and the Do not use list (owner, 27 Oct 2026): the
  // site Owner ONLY. The page redirects anyone else; every route refuses
  // everyone but the Owner (refuseUnlessOwnerApproval).
  contactWithdraw: [] as AdminRole[],
  // Team inbox → Templates → Review new wording (owner, 28 Oct 2026): the Owner
  // approves, edits-then-approves, keeps or restores; the Partner views.
  templateReview: [] as AdminRole[],
  // Team activity → "Verifications & messages" tab, its API and the per-staff
  // detail pages: the Owner, the Project Managers and Admin, view only (owner,
  // 15 Oct 2026). Operations and Tuitions staff are refused (403 on the API).
  staffActivity: ['admin', 'supervisor'] as AdminRole[],
  // Team activity → "Paid sign-ups" (owner, 15 Oct 2026). The tab opens for
  // every role on tuitionPosting; who sees EVERY row
  // and the Team total is staffSignupsAll (Owner, Project Managers, Admin) —
  // everyone else sees only their own row and lists (lib/staffSignupsCore).
  staffSignupsAll: ['admin', 'supervisor'] as AdminRole[],
  // Claiming a sign-up that came without a link: the participants (Tuitions
  // staff, Operations, Admin). The Owner passes this list but carries no link,
  // so the server refuses; the Partner is refused by roleMayWrite.
  staffSignupClaim: ['admin', 'operations', 'tuitions_staff'] as AdminRole[],
  // Tuitions → My sign-ups (owner, 16 Oct 2026): every staff member with a join
  // link sees ONLY the people credited to them (lib/mySignups). The Owner and
  // the Project Managers pass this list but carry no link; the page says so.
  mySignups: ['admin', 'operations', 'tuitions_staff', 'backend_support'] as AdminRole[],
  // Claims to review: the Owner and Admin approve or reject; the Project
  // Managers view (roleMayWrite refuses their POST).
  staffClaimsReview: ['admin'] as AdminRole[],
  // Tuitions → Team activity (owner, 15 Oct 2026; it merged Tuition posting
  // activity and Staff activity): every role that posts tuitions — Tuitions
  // staff, Operations, Admin, the Project Managers. Opens the page and the
  // "Paid sign-ups" and "Tuitions posted" tabs; the third tab is staffActivity.
  tuitionPosting: ['admin', 'operations', 'tuitions_staff', 'partner', 'backend_support'] as AdminRole[],
  // Admin → My day (PR-29, owner 8 Dec 2026): EVERY staff role opens their own
  // (Managers too — withSupervisor adds them). Who may pick another staff
  // member's day is lib/myDayCore mayPickStaff (the Owner, and accounts on the
  // 'staff.all_rows' grant). The actions on it keep their own access lists.
  myDay: ['admin', 'operations', 'tuitions_staff', 'partner', 'backend_support'] as AdminRole[],
  // The daily sign-up funnel and "Where sign-ups came from" on Overview (owner,
  // 15 Oct 2026): the Owner and the Project Managers; Backend Support too
  // (owner, 3 Nov 2026 — counts only, no money).
  signupFunnel: ['backend_support'] as AdminRole[],
  // Staff outreach under People (owner, 8 Oct 2026): Unpaid signups (call /
  // WhatsApp new tutors who have not paid) and Featured WhatsApp (send Featured
  // tutors their new matches). Owner, admin, Operations AND Tuitions staff — the
  // owner named all four. These are the only People screens tuitions_staff opens.
  unpaidSignups: ['admin', 'operations', 'tuitions_staff', 'partner', 'backend_support'] as AdminRole[],
  featuredWhatsapp: ['admin', 'operations', 'tuitions_staff', 'partner', 'backend_support'] as AdminRole[],
  orphans: ['admin', 'operations', 'partner', 'backend_support'] as AdminRole[],
  signups: ['admin', 'operations', 'partner', 'backend_support'] as AdminRole[],
  usersExport: ['admin'] as AdminRole[],
  // The audit log is owner-only (owner, 8 Oct 2026, item 3).
  audit: [] as AdminRole[],
  seo: ['admin', 'operations'] as AdminRole[],
  // Overview → Unmet searches (owner, 11 Oct 2026): add a Search word, copy a
  // hiring post, mark done. The roles that could already open the list; the
  // Partner views and changes nothing.
  unmetSearches: ['admin', 'operations'] as AdminRole[],
  videoVisibility: ['admin', 'partner', 'backend_support'] as AdminRole[],
  tutorSlug: ['admin', 'partner', 'backend_support'] as AdminRole[],
  // A member's session pages on the Activity tab (PR-12): was 'admin' in the
  // route; Backend Support works the member pages too.
  memberSessions: ['admin', 'backend_support'] as AdminRole[],
  // Backend Support edits a member's name, documents and subjects too (owner,
  // 15 Nov 2026); the mobile and the CNIC number stay Owner-only in the route.
  tutorEdit: ['admin', 'operations', 'partner', 'backend_support'] as AdminRole[],
  // MEMBER-PAGE MODERATION (owner, 15 Nov 2026). Warn: every role that works
  // members, Backend Support included. Verify a mobile manually (the SMS code
  // failed — it only marks the number on file as verified, never changes it):
  // Project Manager, Manager, Admin, Operations and Backend Support. Suspend,
  // reinstate, ban, lift a ban and change a member's mobile: the Owner ONLY,
  // refused on the server with the blocked-attempt alert (lib/ownerGuard
  // refuseUnlessOwnerModeration).
  memberWarn: ['admin', 'operations', 'partner', 'backend_support'] as AdminRole[],
  memberVerifyMobile: ['admin', 'operations', 'partner', 'backend_support'] as AdminRole[],
  memberSuspendBan: [] as AdminRole[],
  memberMobileChange: [] as AdminRole[],
  // A tutor's or parent's WhatsApp number on the member page's Edit tab
  // (owner, 4 Nov 2026): the Edit-tab roles plus Backend Support (and Managers
  // through withSupervisor). Tuitions staff cannot.
  memberWhatsappEdit: ['admin', 'operations', 'partner', 'backend_support'] as AdminRole[],
  // Unlock an approved, locked CNIC / selfie for ONE re-upload (owner, 9 Oct
  // 2026). Owner, admin and operations; a Partner is refused by checkAdminRole.
  documentUnlock: ['admin', 'operations', 'partner'] as AdminRole[],
  // Save a document's display rotation, and read a CNIC number from the photo
  // (owner, 10 Oct 2026). Owner, admin and operations; a Partner is refused by
  // checkAdminRole (both are POSTs).
  documentRotate: ['admin', 'operations', 'partner'] as AdminRole[],
  cnicRead: ['admin', 'operations', 'partner'] as AdminRole[],
  ads: ['admin', 'operations'] as AdminRole[],
  social: ['admin', 'operations'] as AdminRole[],
  // Permanent junk-account deletion — the one admin action with no undo — is
  // OWNER ONLY. `[]` = owner and nobody else.
  cleanup: [] as AdminRole[],
  blog: ['admin', 'operations'] as AdminRole[],
  // Publish / schedule / unpublish / delete: manager (admin) + owner ONLY
  // (owner, 5 Oct 2026). Operations drafts and ticks Reviewed; approval and
  // publishing stop at a manager. tuitions_staff is in none of these.
  blogPublish: ['admin'] as AdminRole[],
  // Approve a post for publishing (and tick "Numbers checked"): manager + owner.
  blogApprove: ['admin'] as AdminRole[],
  blogQueue: ['admin', 'operations'] as AdminRole[],
  blogGenerate: ['admin', 'operations'] as AdminRole[],
  // Content queue → "Draft this post" (owner, 28 Oct 2026): Claude writes a
  // draft from a topic. Owner and Managers (and Admin, who holds every blog right).
  blogQueueDraft: ['admin', 'supervisor'] as AdminRole[],
  // Upload a Search Console Queries CSV on the Content queue: the Owner only.
  contentQueueUpload: [] as AdminRole[],
  // The Team overview card (owner, 24 Oct 2026): per staff member, overdue
  // Applications, red Paid tutors and follow-ups sent. The Owner (and so the
  // Partner) and Supervisors.
  teamOverview: ['supervisor'] as AdminRole[],
  // "Send status image" on a tutor's admin page and Paid tutors row (owner,
  // 26 Oct 2026): every staff role that works tutors, and the Owner.
  // Backend Support joined on 9 Nov 2026: the "Status image" button on paid
  // People cards (it works the paid sign-ups target).
  // PR-35: the roles that send the welcome and the status image — Owner,
  // Project Manager, Backend Support; every other role gets 403.
  statusImage: ['partner', 'backend_support'] as AdminRole[],
  // "Send welcome" on a paid tutor's People card and the "Paid, not welcomed"
  // to-do row (owner, 9 Nov 2026): the roles that work People → Tutors.
  // People → WhatsApp updates (PR-06, owner 18 Nov 2026): the Owner, the
  // Project Manager (Partner — may send) and Backend Support. Nobody else.
  waUpdates: ['partner', 'backend_support'] as AdminRole[],
  // People → WhatsApp updates → Parent interest (PR-10, owner 19 Nov 2026):
  // the inbox, the parent page's Parent interest panel and their Send/Undo.
  // City owners (Manager, Tuitions staff) open it for their OWN rows only —
  // every route refuses another staff member's row. interestInboxAll = the
  // roles that see and send every row (and choose the staff filter).
  interestInbox: ['partner', 'backend_support', 'supervisor', 'tuitions_staff'] as AdminRole[],
  // PR-37 (owner, 27 Dec 2026): the "Matching tutors" box on an open tuition's
  // admin page, its API and its "WhatsApp tutor" send — the Owner, Project
  // Manager, Backend Support, Manager and Tuitions staff. Everyone else 403.
  matchingTutors: ['partner', 'backend_support', 'supervisor', 'tuitions_staff'] as AdminRole[],
  // PR-12 (owner, 20 Nov 2026): every row is the Owner's and the Project
  // Managers' by role, and named accounts' by grant (lib/staffAllRows —
  // 'staff.all_rows'; Mohsin). Other Backend Support staff see their own rows.
  interestInboxAll: ['partner'] as AdminRole[],
  // Applications "every row" + its badge total: the same rule (PR-12).
  applicationsAll: ['partner', 'supervisor'] as AdminRole[],
  // "Held activity" (PR-08, owner 18 Nov 2026): parent accounts the burst check
  // held from teasers; Release / Keep held. The Owner only.
  heldActivity: [] as AdminRole[],
  paidWelcome: ['admin', 'operations', 'tuitions_staff', 'partner', 'backend_support'] as AdminRole[],
  // 'Looks fine' on a blank-photo flag, and its Undo (owner, 10 Nov 2026):
  // the roles that see the flag on People cards and Review.
  blankPhotoClear: ['admin', 'operations', 'partner', 'backend_support'] as AdminRole[],
  // The paid sign-ups view behind the Overview "Paid" card (owner, 9 Nov
  // 2026): counts only, no rupees, so Backend Support sees it.
  paidSignups: ['admin', 'operations', 'backend_support'] as AdminRole[],
  // Merge duplicates and "Not a duplicate" (owner, 26 Oct 2026): the site Owner
  // ONLY — `[]` lets the Partner view; every route also calls
  // refuseUnlessOwnerApproval.
  memberMerge: [] as AdminRole[],
  // "Show" on the masked phone / email in a member page's header (owner, 26 Oct
  // 2026) — the roles that open the member page; every Show is in Audit.
  memberContactReveal: ['admin', 'operations', 'partner', 'backend_support'] as AdminRole[],
  // Admin → Insights (owner, 20 Nov 2026 — PR-12): the Owner and the Project
  // Managers (roleSatisfies admits both for `[]`). Read-only page.
  insights: [] as AdminRole[],
  // Admin → Growth → Search words (owner, 24 Nov 2026 — PR-22): the Owner and
  // the Project Managers, and Backend Support to READ; the actions ("Means the
  // same as…", "Real demand", Undo) are the Owner, the Project Managers and the
  // account on the 'staff.insights' grant (Mohsin) — lib/staffAllRows
  // mayEditSearchWords, checked again by the route.
  searchWords: ['partner', 'backend_support'] as AdminRole[],
})

/**
 * The Supervisor role (owner, 24 Oct 2026) opens every screen Operations
 * opens — added here once rather than in each list — and the tuition actions
 * (close / pause / resume), which it may use on its OWN tuitions only.
 */
function withSupervisor<T extends Record<string, AdminRole[]>>(lists: T): T {
  const out = {} as Record<string, AdminRole[]>
  for (const [key, roles] of Object.entries(lists)) {
    out[key] = roles.includes('operations') || key === 'jobsMutate' ? [...roles, 'supervisor'] : roles
  }
  return out as T
}

// ---------------------------------------------------------------------------
// SUPERVISOR SCOPE (owner, 24 Oct 2026). A Supervisor SEES every staff
// member's lists; they CHANGE only what is theirs — a tuition they own
// (tuition_owners.staff_id) or a tutor in a city they own (city_owners).
// ---------------------------------------------------------------------------

/** Roles whose Staff filters open on "All" (every staff member's lists). */
export function seesAllStaffLists(role: AdminRole | null | undefined): boolean {
  return role === 'owner' || role === 'partner' || role === 'supervisor'
}

/** A Supervisor may change a tuition only when they own it; every other role
 *  keeps the rule its own screen already applies. */
export function supervisorMayChangeTuition(actor: { id: string; adminRole: AdminRole | null | undefined }, ownerId: string | null | undefined): boolean {
  if (actor.adminRole !== 'supervisor') return true
  return !!ownerId && ownerId === actor.id
}

/** A Supervisor may change a tutor's follow-ups only in a city they own. */
export function supervisorMayChangeCity(actor: { id: string; adminRole: AdminRole | null | undefined }, cityOwnerId: string | null | undefined): boolean {
  if (actor.adminRole !== 'supervisor') return true
  return !!cityOwnerId && cityOwnerId === actor.id
}

// ---------------------------------------------------------------------------
// BACKEND SUPPORT POSTS (owner, 3 Nov 2026). Backend Support posts tuitions
// and sees every tuition, but edits only a tuition IT posted
// (tuition_owners.posted_by). Every other role keeps its own rule.
// ---------------------------------------------------------------------------

export const BACKEND_SUPPORT_OWN_POSTS = 'Backend Support can edit only the tuitions they posted.'

export function backendSupportMayEditTuition(actor: { id: string; adminRole: AdminRole | null | undefined }, postedBy: string | null | undefined): boolean {
  if (actor.adminRole !== 'backend_support') return true
  return !!postedBy && postedBy === actor.id
}

export const SUPERVISOR_OWN_ONLY = 'Managers can change only their own tuitions and the tutors in their own cities.'

/** A stored role (an Audit row's actor_role, a staff row) in the words a screen
 *  shows: the Owner and the Partner both read "Project Manager"; anything that
 *  is not a staff role ("system", "member") is shown as stored. */
export function roleWord(raw: string | null | undefined): string {
  if (!raw) return '—'
  return ROLE_LABEL[raw as AdminRole] ?? raw
}

/** Working staff roles that can post tuitions — every one of them is a row on
 *  Team activity → Tuitions posted, even at zero (owner, 4 Nov 2026). Derived
 *  from SCREEN_ACCESS.jobsPost, so a new role that may post appears there. */
export const POSTING_STAFF_ROLES: AdminRole[] = WORKING_STAFF_ROLES.filter((r) =>
  (SCREEN_ACCESS.jobsPost as readonly AdminRole[]).includes(r),
)
