// scripts/test-pr28.ts — PR-28 (owner, 7 Dec 2026). Invented data only.
//   A  staff password reset / invite never asks for a 2FA code first; an
//      enrolled account is asked for the code AFTER; admin access still needs it.
//   B  Salman's access: the same per-account grants as Mohsin; still no
//      rupees, Finance, roles, Team or Owner-only actions.
//   C  conversion credit (referral → last real follow-up within 14 days →
//      organic), paid tutors only, the tracker's numbers, the shared counts.
//   D  "CV downloaded" in Insights → What people did.
//   E  "This is my number — please remove it" on every tuition.
//   F  school/academy voice for posts with no school name (school Mode only).
//   G  no app/api route is rendered at build time.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ToastProvider } from '../components/ui/Toast'
import RemoveMyNumber from '../components/RemoveMyNumber'
import {
  ENTER_CODE_FIRST,
  RESET_COOKIE,
  afterPasswordNext,
  linkStartsReset,
  makeResetTicket,
  passwordChangeMode,
  readResetTicket,
  showPasswordForm,
  staffPasswordCopy,
} from '../lib/passwordResetCore'
import { ALL_ROWS_KEY, INSIGHTS_GRANT_KEY, seesAllRowsFrom, seesInsightsFrom } from '../lib/staffAllRowsCore'
import { SCREEN_ACCESS, roleSatisfies } from '../lib/adminAccessCore'
import { mayManageTargets, targetScope } from '../lib/staffTargetsCore'
import {
  CREDIT_WINDOW_MS,
  contactFromCallLog,
  contactFromFollowUp,
  contactFromNote,
  foldFollowUps,
  isRealFollowUp,
  parseReassignReason,
  pickCredit,
  seesRealisticTarget,
  trackerFigures,
  weekSpan,
  type CreditContact,
} from '../lib/conversionCreditCore'
import { COUNT_DEFS, countRows, creditedByStaff, uncreditedPaid, type CountFacts } from '../lib/countsCore'
import { ACTION_GROUPS, INSIGHTS_DAY_VERSION, LOG_EVENT_ACTION, CV_DOWNLOADED_LABEL } from '../lib/insightsCore'
import {
  REMOVE_DONE,
  REMOVE_NUMBER_LABEL,
  numberMatches,
  ownerBellBody,
  tuitionsToPause,
  validDeviceId,
} from '../lib/numberRemovalCore'
import { normalisePkMobile } from '../lib/phone'
import { revoicePrompt, revoiceProblemUnnamed, unnamedSchoolCandidate } from '../lib/tuitionVoiceCore'
import { tuitionMode } from '../lib/tuitionModeCore'

const read = (p: string) => readFileSync(p, 'utf8')
/** The file without its comments — scans look at code, not at notes about it. */
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

const SECRET = 'test-secret-not-real'
const U1 = '11111111-2222-4333-8444-555555555555'
const U2 = '66666666-7777-4888-9999-aaaaaaaaaaaa'
const MOHSIN = '0a5687c8-5d5c-41bf-974e-a85a5fbee938'
const SALMAN = 'ec276792-7479-4fa3-94b7-a2087ee5e1ba'

// ------------------------------------------------------------------ A -----

test('A: the reset ticket — genuine, for this user, unexpired; forged / other user / expired refused', () => {
  const now = 1_800_000_000_000
  const t = makeResetTicket({ userId: U1, expiresAt: now + 60_000 }, SECRET)
  assert.deepEqual(readResetTicket(t, SECRET, U1, now), { userId: U1, expiresAt: now + 60_000 })
  assert.equal(readResetTicket(t, SECRET, U2, now), null, 'another account')
  assert.equal(readResetTicket(t, SECRET, U1, now + 60_001), null, 'expired')
  assert.equal(readResetTicket(t, 'other-secret', U1, now), null, 'wrong key')
  assert.equal(readResetTicket(t.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')), SECRET, U1, now), null, 'forged')
  assert.equal(readResetTicket(`${U1}.${now + 999_999}.x`, SECRET, U1, now), null, 'made-up mac')
  assert.equal(readResetTicket(null, SECRET, U1, now), null)
  assert.equal(RESET_COOKIE, 'tm_pw_reset')
})

test('A: invite and recovery links (and the reset form) open the password screen; other links do not', () => {
  assert.equal(linkStartsReset('recovery', '/account/password?next=/admin'), true, 'Resend invite / email reset')
  assert.equal(linkStartsReset('invite', '/account/password?next=/admin'), true, 'staff invite')
  assert.equal(linkStartsReset(null, '/account/password'), true, 'Forgot password by email (code exchange)')
  assert.equal(linkStartsReset('signup', null), false)
  assert.equal(linkStartsReset('magiclink', null), false)
  assert.equal(linkStartsReset('email_change', '/tutor/dashboard'), false)
  assert.equal(linkStartsReset(null, '/account/passwordX'), false)
})

test('A: the form shows for a reset link even when must_change_password is already cleared (the bug)', () => {
  assert.equal(showPasswordForm({ mustChange: false, ticket: true }), true, 'Salman: invite accepted earlier, then a reset link')
  assert.equal(showPasswordForm({ mustChange: true, ticket: false }), true, 'temporary / invite password')
  assert.equal(showPasswordForm({ mustChange: false, ticket: false }), false, 'nothing to change → moved on')
})

test('A: how the password is saved — no 2FA code needed in a reset; refused without one when enrolled', () => {
  // Staff without 2FA resetting: saved, then sent to set up 2FA on /admin.
  assert.equal(passwordChangeMode({ ticket: true, mustChange: false, hasFactor: false, aal2: false }), 'service')
  // Staff WITH 2FA resetting: saved without the code (Supabase would refuse AAL1) — the code is asked after.
  assert.equal(passwordChangeMode({ ticket: true, mustChange: false, hasFactor: true, aal2: false }), 'service')
  // Invited (temporary password): saved.
  assert.equal(passwordChangeMode({ ticket: false, mustChange: true, hasFactor: false, aal2: false }), 'service')
  // A stolen password alone cannot change the password of an enrolled account.
  assert.equal(passwordChangeMode({ ticket: false, mustChange: false, hasFactor: true, aal2: false }), 'refuse')
  assert.equal(passwordChangeMode({ ticket: false, mustChange: false, hasFactor: true, aal2: true }), 'session')
  assert.equal(passwordChangeMode({ ticket: false, mustChange: false, hasFactor: false, aal2: false }), 'session', 'a member')
  assert.match(ENTER_CODE_FIRST, /authenticator/)
})

test('A: invite → password → 2FA → admin; the words say what comes next', () => {
  assert.equal(afterPasswordNext({ isStaff: true, next: null, home: '/' }), '/admin')
  assert.equal(afterPasswordNext({ isStaff: true, next: '/tutor/dashboard', home: '/' }), '/admin', 'staff always to the 2FA gate')
  assert.equal(afterPasswordNext({ isStaff: false, next: '/x', home: '/' }), '/x')
  const invited = staffPasswordCopy({ firstPassword: true, hasFactor: false, roleLabel: 'Backend Support' })
  assert.equal(invited.heading, 'Welcome to the TutorMint team')
  assert.match(invited.subtext, /set up two-factor/)
  const enrolled = staffPasswordCopy({ firstPassword: false, hasFactor: true, roleLabel: 'Backend Support' })
  assert.equal(enrolled.heading, 'Choose a new password')
  assert.match(enrolled.subtext, /6-digit code from your authenticator app/)
  assert.doesNotMatch(enrolled.subtext, /set up/)
})

test('A: wiring — callback issues the ticket, the page and the API read it, the admin 2FA gate is unchanged', () => {
  const cb = code('app/api/auth/callback/route.ts')
  assert.match(cb, /linkStartsReset\(otpType \?\? rawType, safeExplicit\)/)
  assert.match(cb, /setResetTicket\(res, linkUser\.id\)/)
  const page = code('app/(site)/account/password/page.tsx')
  assert.match(page, /hasResetTicket\(session\.user\.id\)/)
  assert.match(page, /showPasswordForm\(\{ mustChange, ticket \}\)/)
  const api = code('app/api/account/password/route.ts')
  assert.match(api, /passwordChangeMode\(/)
  assert.match(api, /admin\.auth\.admin\.updateUserById\(user\.id, \{ password \}\)/)
  assert.match(api, /clearResetTicket\(res\)/)
  // Admin access itself still needs the code: the layout's gate is untouched.
  const layout = code('app/admin/layout.tsx')
  assert.match(layout, /if \(mfa === 'unverified'\) return <MfaGate mode="verify"/)
  assert.match(layout, /<MfaGate mode="setup"/)
  // "Resend invite" sends a recovery link to the same set-password → admin path;
  // "Reset two-factor" still deletes every factor.
  const staff = code('lib/staff.ts')
  assert.match(staff, /const INVITE_NEXT = '\/account\/password\?next=\/admin'/)
  assert.match(staff, /buildInviteUrl\(params\.origin, hashedToken, 'recovery'\)/)
  assert.match(code('app/api/admin/mfa/reset/route.ts'), /deleteAllFactors\(/)
})

// ------------------------------------------------------------------ B -----

test('B: Salman and Mohsin see every row and Insights; other Backend Support do not', () => {
  const granted = new Set([MOHSIN, SALMAN])
  const other = U1
  for (const [who, id, role, want] of [
    ['Owner', other, 'owner', true],
    ['Project Manager', other, 'partner', true],
    ['Mohsin', MOHSIN, 'backend_support', true],
    ['Salman', SALMAN, 'backend_support', true],
    ['other Backend Support', other, 'backend_support', false],
  ] as const) {
    assert.equal(seesAllRowsFrom({ id, adminRole: role }, [], granted), want, `${who} all rows`)
    assert.equal(seesInsightsFrom({ id, adminRole: role }, granted), want, `${who} Insights`)
  }
  assert.equal(seesAllRowsFrom({ id: SALMAN, adminRole: null }, [], granted), false, 'no longer staff → nothing')
  const mig = read('supabase/migrations/250_pr28_staff_credit_number_removal.sql')
  assert.ok(mig.includes(SALMAN))
  for (const k of [ALL_ROWS_KEY, INSIGHTS_GRANT_KEY]) assert.ok(mig.includes(`'${k}'`), k)
  assert.doesNotMatch(mig, /alerts\.otp_recipients/, 'the OTP-alert list is the Owner’s to tick')
  assert.doesNotMatch(mig, /\b(begin|commit)\b;/i)
})

test('B: Backend Support (Salman) — every sign-up screen, and still no rupees, Finance, roles, Team or Owner-only actions', () => {
  const bs = 'backend_support'
  for (const k of ['people', 'users', 'tutors', 'parents', 'documentDecide', 'unpaidSignups', 'signups', 'mySignups', 'memberContactReveal', 'paidTutors', 'tuitionPosting', 'waUpdates'] as const)
    assert.equal(roleSatisfies(bs, SCREEN_ACCESS[k]), true, k)
  for (const k of ['paymentAmounts', 'finance', 'revenue', 'team', 'memberSuspendBan', 'memberMobileChange', 'memberMerge', 'convertAccount', 'contactWithdraw', 'templateReview', 'notificationSettings', 'cityOwners', 'audit'] as const)
    assert.equal(roleSatisfies(bs, SCREEN_ACCESS[k]), false, k)
  assert.equal(mayManageTargets(bs), false, 'sets no targets')
  assert.equal(seesRealisticTarget(bs), false, 'never sees the realistic target')
  assert.equal(targetScope(bs, true), 'target_self', 'on the target list: own card only')
  assert.equal(seesRealisticTarget('owner'), true)
  assert.equal(seesRealisticTarget('partner'), false)
})

// ------------------------------------------------------------------ C -----

const PAID = '2026-12-20T10:00:00.000Z'
const before = (ms: number) => new Date(Date.parse(PAID) - ms).toISOString()
const fu = (staffId: string, at: string, extra: Partial<CreditContact> = {}): CreditContact => ({ staffId, at, kind: 'whatsapp', ...extra })

test('C: referral link first, then the last real follow-up within 14 days, else organic', () => {
  assert.deepEqual(pickCredit({ referralStaffId: U1, contacts: [fu(U2, before(3600_000))], paidAt: PAID }), { staffId: U1, rule: 'referral', followUpAt: null })
  const a = pickCredit({ referralStaffId: null, contacts: [fu(U1, before(5 * 86_400_000)), fu(U2, before(2 * 86_400_000))], paidAt: PAID })
  assert.equal(a.staffId, U2, 'the LAST follow-up wins')
  assert.equal(a.rule, 'last_follow_up')
  assert.deepEqual(pickCredit({ referralStaffId: null, contacts: [], paidAt: PAID }), { staffId: null, rule: 'organic', followUpAt: null })
})

test('C: the 14-day boundary — exactly 14 days counts, a moment more does not, after the payment never', () => {
  assert.equal(pickCredit({ referralStaffId: null, contacts: [fu(U1, before(CREDIT_WINDOW_MS))], paidAt: PAID }).staffId, U1)
  assert.equal(pickCredit({ referralStaffId: null, contacts: [fu(U1, before(CREDIT_WINDOW_MS + 1))], paidAt: PAID }).rule, 'organic')
  assert.equal(pickCredit({ referralStaffId: null, contacts: [fu(U1, new Date(Date.parse(PAID) + 1).toISOString())], paidAt: PAID }).rule, 'organic')
  assert.equal(pickCredit({ referralStaffId: null, contacts: [fu(U1, PAID)], paidAt: PAID }).staffId, U1, 'the same moment counts')
})

test('C: excluded actions — No answer, Wrong number, "I\'m on it" alone, email, welcome, parents, undone', () => {
  const t = before(86_400_000)
  for (const c of [
    fu(U1, t, { kind: 'call', attempt: 'no_answer' }),
    fu(U1, t, { kind: 'call', attempt: 'wrong_number' }),
    fu(U1, t, { kind: 'claim' }),
    fu(U1, t, { kind: 'email' }),
    fu(U1, t, { kind: 'welcome' }),
    fu(U1, t, { kind: 'parents' }),
    fu(U1, t, { undone: true }),
    { staffId: null, at: t, kind: 'whatsapp' } as CreditContact,
  ]) {
    assert.equal(isRealFollowUp(c), false, JSON.stringify(c))
    assert.equal(pickCredit({ referralStaffId: null, contacts: [c], paidAt: PAID }).rule, 'organic')
  }
  for (const k of ['whatsapp', 'voice', 'call', 'note'] as const) assert.equal(isRealFollowUp(fu(U1, t, { kind: k })), true, k)
  // A later No answer never steals the credit from an earlier real follow-up.
  const a = pickCredit({ referralStaffId: null, contacts: [fu(U1, before(3 * 86_400_000)), fu(U2, before(86_400_000), { kind: 'call', attempt: 'no_answer' })], paidAt: PAID })
  assert.equal(a.staffId, U1)
})

test('C: database rows → contacts (voice notes, calls, notes, "I\'m on it")', () => {
  const base = { staff_id: U1, created_at: PAID, template_key: null, source: 'unpaid', undone_at: null }
  assert.equal(contactFromFollowUp({ ...base, channel: 'whatsapp', template_key: 'pipe_approved_voice' }).kind, 'voice')
  assert.equal(contactFromFollowUp({ ...base, channel: 'whatsapp' }).kind, 'whatsapp')
  assert.equal(contactFromFollowUp({ ...base, channel: 'claim' }).kind, 'claim')
  assert.equal(contactFromFollowUp({ ...base, channel: 'email' }).kind, 'email')
  assert.equal(contactFromFollowUp({ ...base, channel: 'whatsapp', source: 'welcome' }).kind, 'welcome')
  assert.equal(contactFromFollowUp({ ...base, channel: 'whatsapp', undone_at: PAID }).undone, true)
  assert.equal(contactFromCallLog({ staff_id: U1, created_at: PAID, outcome: 'no_answer' }).attempt, 'no_answer')
  assert.equal(isRealFollowUp(contactFromCallLog({ staff_id: U1, created_at: PAID, outcome: 'reached' })), true)
  assert.equal(contactFromNote({ staff_id: U1, created_at: PAID, kind: 'general', withdrawn_at: null }), null)
  assert.equal(contactFromNote({ staff_id: U1, created_at: PAID, kind: 'call', withdrawn_at: null })?.kind, 'note')
  assert.equal(parseReassignReason('  ok  '), null)
  assert.equal(parseReassignReason('Tutor said Salman called'), 'Tutor said Salman called')
})

test('C: tracker numbers — today / week / month, average, projection, follow-ups, conversion', () => {
  // Wed 16 Dec 2026, 12:00 PKT. Month = Dec (31 days), counting from the 1st.
  const now = Date.parse('2026-12-16T07:00:00.000Z')
  const month = { start: Date.parse('2026-11-30T19:00:00.000Z'), end: Date.parse('2026-12-31T19:00:00.000Z') }
  const paid = [
    { at: '2026-12-16T05:00:00.000Z' }, // today
    { at: '2026-12-14T08:00:00.000Z' }, // Monday — this week
    { at: '2026-12-13T08:00:00.000Z' }, // Sunday — last week
    { at: '2026-12-02T08:00:00.000Z' },
    { at: '2026-11-29T08:00:00.000Z' }, // November
  ]
  const follows = [
    { staffId: U1, tutorId: 'a', at: '2026-12-10T05:00:00.000Z' },
    { staffId: U1, tutorId: 'a', at: '2026-12-10T09:00:00.000Z' }, // same PKT day → one
    { staffId: U1, tutorId: 'a', at: '2026-12-11T05:00:00.000Z' },
    { staffId: U1, tutorId: 'b', at: '2026-12-11T05:00:00.000Z' },
    { staffId: U1, tutorId: 'c', at: '2026-11-20T05:00:00.000Z' }, // November
  ]
  const f = trackerFigures({ paid, followUps: follows, month, nowMs: now, countedDays: 31, countedStarted: 16 })
  assert.equal(f.today, 1)
  assert.equal(f.week, 2)
  assert.equal(f.month, 4)
  assert.equal(f.dailyAverage, 0.3) // 4 ÷ 16 = 0.25 → one decimal
  assert.equal(f.projected, 8) // 4 ÷ 16 × 31 = 7.75
  assert.equal(f.followUps, 3)
  assert.equal(f.tutorsFollowed, 2)
  assert.equal(f.conversionPct, 200)
  assert.equal(foldFollowUps(follows).length, 4)
  const wk = weekSpan(now)
  assert.equal(new Date(wk.start).toISOString(), '2026-12-13T19:00:00.000Z', 'week starts Monday 00:00 PKT')
  // A past month: the projection is its total.
  const past = trackerFigures({ paid, followUps: [], month, nowMs: Date.parse('2027-01-05T00:00:00.000Z'), countedDays: 31, countedStarted: 31 })
  assert.deepEqual([past.today, past.week, past.month, past.projected], [0, 0, 4, 4])
  assert.equal(past.conversionPct, null, 'nobody followed up → no rate')
})

test('C: shared counts — credited + organic = Paid; per-staff rows; an uncredited payment is caught', () => {
  const span = { start: Date.parse('2026-12-01T00:00:00.000Z'), end: Date.parse('2027-01-01T00:00:00.000Z') }
  const m = (id: string) => ({ id, role: 'tutor' as const, createdAt: '2026-11-01T00:00:00.000Z', phoneVerifiedAt: null, onboardedAt: null, excluded: null })
  const facts: CountFacts = {
    members: [m('t1'), m('t2'), m('t3'), m('t4'), { ...m('t5'), excluded: 'test' as never }],
    feePaid: [
      { memberId: 't1', at: '2026-12-02T00:00:00.000Z', paymentId: 'p1' },
      { memberId: 't2', at: '2026-12-03T00:00:00.000Z', paymentId: 'p2' },
      { memberId: 't3', at: '2026-12-04T00:00:00.000Z', paymentId: 'p3' },
      { memberId: 't4', at: '2026-12-05T00:00:00.000Z', paymentId: 'p4' },
      { memberId: 't5', at: '2026-12-05T00:00:00.000Z', paymentId: 'p5' },
    ],
    credits: [
      { paymentId: 'p1', staffId: U1, rule: 'referral' },
      { paymentId: 'p2', staffId: U1, rule: 'last_follow_up' },
      { paymentId: 'p3', staffId: null, rule: 'organic' },
      { paymentId: 'p5', staffId: U2, rule: 'referral' },
    ],
    plans: [],
    jobs: [],
    applications: [],
    forwards: [],
    uploads: [],
    reveals: [],
  }
  assert.equal(countRows('paid_fee', facts, span).length, 4, 'test account out')
  assert.equal(countRows('paid_credited', facts, span).length, 2)
  assert.equal(countRows('paid_organic', facts, span).length, 1)
  assert.deepEqual(uncreditedPaid(facts, span).map((r) => r.memberId), ['t4'])
  const by = creditedByStaff(facts, span)
  assert.equal(by.get(U1)?.length, 2)
  assert.equal(by.has(U2), false, 'an excluded (test) tutor never counts')
  assert.match(COUNT_DEFS.paid_credited.what, /14 days/)
})

test('C: storage and wiring — service-role tables, activation credits at once, the cron catches up, Owner-only changes', () => {
  const mig = read('supabase/migrations/250_pr28_staff_credit_number_removal.sql')
  assert.match(mig, /create table if not exists public\.payment_credits/)
  assert.match(mig, /alter table public\.payment_credits enable row level security/)
  assert.match(mig, /alter table public\.staff_realistic_targets enable row level security/)
  assert.doesNotMatch(mig, /create policy/i, 'no policy: service role only')
  assert.match(code('lib/payments/activate.ts'), /await creditPayment\(payment\.id as string\)/)
  assert.match(code('app/api/cron/every-5-min/route.ts'), /creditMissingPayments\(\)/)
  const route = code('app/api/admin/team-activity/credits/route.ts')
  assert.match(route, /refuseUnlessOwnerTargets\(/)
  assert.match(code('lib/conversionCredit.ts'), /action: 'staff_credit\.reassign'/)
  // The board's pace counts credited paid tutors (shared counts), not referral sign-ups.
  const board = code('lib/staffTargets.ts')
  assert.match(board, /creditedPaidByStaff\(paidSpan\)/)
  assert.match(board, /cardFigures\(mineOf\(id\), month, targets\.get\(id\) \?\? null, nowMs, countingStarts, tense === 'current', paidOf\(id\)\)/)
  // check:counts compares the split and the tracker.
  assert.match(code('scripts/check-counts.ts'), /uncreditedPaidRows\(span\)/)
})

// ------------------------------------------------------------------ D -----

test('D: "CV downloaded" is in What people did, counted from the existing event, tappable', () => {
  const group = ACTION_GROUPS.find((g) => g.items.some((i) => i.key === 'cv_downloaded'))
  assert.ok(group, 'in a group')
  assert.equal(group!.items.find((i) => i.key === 'cv_downloaded')!.label, CV_DOWNLOADED_LABEL)
  assert.equal(LOG_EVENT_ACTION.cv_downloaded, 'cv_downloaded', 'drill-down list reads the same event')
  assert.equal(INSIGHTS_DAY_VERSION, 5, 'stored days rebuild with the new action')
  // The event is written once per download, with style choices only — no personal data.
  const cv = code('app/api/tutor/cv/pdf/route.tsx')
  assert.match(cv, /logActivity\(\{ userId: user\.id, event: 'cv_downloaded', meta: \{ template, accent, includeContact, includeFee, includePhoto \} \}\)/)
})

// ------------------------------------------------------------------ E -----

test('E: the number must be the tuition\'s, in any format; nothing about it is said back', () => {
  const own = [normalisePkMobile('0300 1234567') as string]
  for (const typed of ['03001234567', '+92 300 1234567', '923001234567', '0300-1234567'])
    assert.equal(numberMatches(normalisePkMobile(typed), own), true, typed)
  assert.equal(numberMatches(normalisePkMobile('03001234568'), own), false)
  assert.equal(numberMatches(normalisePkMobile('12'), own), false)
  assert.equal(numberMatches(null, own), false)
})

test('E: codes and limits — 10 minutes, 3 a number a day (lib/otp), 3 a day per device and address', () => {
  const otp = read('lib/otp.ts')
  assert.match(otp, /export type OtpPurpose = 'verify' \| 'reset' \| 'erase' \| 'number_removal'/)
  assert.match(otp, /return p === 'reset' \|\| p === 'erase' \|\| p === 'number_removal'/)
  assert.match(otp, /export const RESET_CODE_TTL_MS = 10 \* 60 \* 1000/)
  assert.match(otp, /export const RESET_DAILY_MAX = 3/)
  assert.match(code('lib/rateLimit.ts'), /number_removal: \{ windowSeconds: 86_400, max: 3 \}/)
  const route = code('app/api/tuitions/remove-number/route.ts')
  assert.match(route, /rateLimit\('number_removal', `ip:\$\{ip\}`\)/)
  assert.match(route, /rateLimit\('number_removal', `dev:\$\{device\}`\)/)
  assert.match(route, /rateLimit\('number_removal_verify'/)
  // A wrong code gets the plain reset wording; the server re-checks the number.
  const lib = code('lib/numberRemoval.ts')
  assert.match(lib, /RESET_MESSAGES\[kind\]\.en/)
  assert.match(lib, /if \(!numberMatches\(msisdn, await tuitionNumbers\(jobId\)\)\) return \{ ok: false, status: 400, error: REMOVE_NO_MATCH \}/)
  assert.equal(validDeviceId('abc'), null)
  assert.equal(validDeviceId('A'.repeat(24)), 'A'.repeat(24))
})

test('E: on success — every tuition with the number paused, the number on Do not use, the Owner belled (masked)', () => {
  const rows = [
    { id: '1', status: 'open', hidden_reason: null },
    { id: '2', status: 'paused', hidden_reason: null },
    { id: '3', status: 'hidden', hidden_reason: 'contact_complaint' },
    { id: '4', status: 'hidden', hidden_reason: 'contact_withdrawn' },
    { id: '5', status: 'hidden', hidden_reason: 'poster_hidden' },
  ]
  assert.deepEqual(tuitionsToPause(rows).map((r) => r.id), ['1', '2', '5'])
  const bell = ownerBellBody({ masked: '0300 •••• 567', paused: 2, alreadyListed: false })
  assert.match(bell, /0300 •••• 567 — 2 tuitions paused; added to Do not use/)
  assert.doesNotMatch(bell, /\d{7,}/, 'never a full number')
  const lib = code('lib/numberRemoval.ts')
  assert.match(lib, /pauseUpdate\(j, now\)/)
  assert.match(lib, /source: 'self_removed'/)
  assert.match(lib, /kind: 'owner_alert'/)
  assert.doesNotMatch(lib, /console\.(log|warn|error)\([^)]*msisdn/, 'never logs the number')
  assert.equal(REMOVE_DONE, 'Done. Your number has been removed from TutorMint.')
})

test('E: offered on EVERY tuition, to every visitor, in the cached page — no number in it', () => {
  const page = read('app/(site)/tuitions/[city]/[slug]/page.tsx')
  const i = page.indexOf('<RemoveMyNumber jobId={job.id} />')
  assert.ok(i > 0)
  // Not inside the signed-in report box or the team box (both conditional).
  const before = page.slice(Math.max(0, i - 400), i)
  assert.doesNotMatch(before, /posted_by_team &&|SignedInReport|TeamTuitionBox jobId[^\n]*\n\s*<RemoveMyNumber/)
  const html = renderToStaticMarkup(createElement(ToastProvider, null, createElement(RemoveMyNumber, { jobId: U1 })))
  assert.ok(html.includes(REMOVE_NUMBER_LABEL.replace('—', '—')))
  assert.doesNotMatch(html, /\d{7,}/)
  assert.match(html, /min-h-\[44px\]/)
})

// ------------------------------------------------------------------ F -----

test('F: only teacher posts with no school name, in a school Mode, speaking as a parent', () => {
  const desc = 'We are looking for a primary teacher for our child in Grade 2.'
  const base = { jobType: 'Primary Teacher', title: 'Primary Teacher | Grade 2 | Lahore', city: 'Lahore', description: desc }
  const mode = (p: { jobType: string; title: string; city: string }) => tuitionMode(p)
  assert.equal(mode(base), 'At school or academy')
  assert.equal(unnamedSchoolCandidate({ ...base, mode: mode(base) }), true)
  assert.equal(unnamedSchoolCandidate({ ...base, jobType: 'Home Tutor', mode: mode({ ...base, jobType: 'Home Tutor' }) }), false, 'Home left')
  assert.equal(unnamedSchoolCandidate({ ...base, jobType: 'both', mode: mode({ ...base, jobType: 'both' }) }), false, 'Home or Online left')
  assert.equal(unnamedSchoolCandidate({ ...base, jobType: 'Online Tutor', mode: 'Online' }), false, 'Online left')
  assert.equal(unnamedSchoolCandidate({ ...base, description: 'We are hiring a primary teacher for Grade 2.', mode: mode(base) }), false, 'already institution voice')
  assert.match(revoicePrompt({ jobType: 'Primary Teacher', school: '', description: desc }), /Do not invent a name/)
})

test('F: a rewrite that adds a number or invents a school name is refused', () => {
  const before = 'We are looking for a primary teacher for our child in Grade 2 in Johar Town, Lahore. Timing 9 to 1.'
  assert.equal(revoiceProblemUnnamed(before, 'We are hiring a Primary Teacher for Grade 2 in Johar Town, Lahore. Timing 9 to 1. Please apply with your teaching experience and availability.'), null)
  assert.equal(revoiceProblemUnnamed(before, 'We are hiring a Primary Teacher for Grade 2 at Bright Future School in Johar Town, Lahore. Timing 9 to 1. Please apply soon.'), 'invented name')
  assert.equal(revoiceProblemUnnamed(before, 'We are hiring a Primary Teacher for Grade 2 in Johar Town, Lahore. Timing 9 to 1. Salary 30000. Please apply with your experience.'), 'new number')
  assert.equal(revoiceProblemUnnamed(before, 'We need a teacher for our child in Grade 2 in Johar Town, Lahore. Timing 9 to 1. Please apply with your experience.'), 'parent voice')
  const lib = code('lib/tuitionVoice.ts')
  assert.match(lib, /scope === 'unnamed' \? revoiceProblemUnnamed\(before, text\)/)
  assert.match(code('app/api/internal/pr28-school-voice/route.ts'), /scope: 'unnamed'/)
})

// ------------------------------------------------------------------ G -----

function routes(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) routes(p, out)
    else if (/^route\.tsx?$/.test(n)) out.push(p)
  }
  return out
}

test('G: no app/api route is pre-rendered at build (no revalidate / force-static)', () => {
  const all = routes('app/api')
  assert.ok(all.length > 100)
  const bad = all.filter((p) => /export const revalidate\s*=|dynamic\s*=\s*'force-static'/.test(code(p)))
  assert.deepEqual(bad, [])
  assert.match(code('app/api/search/words/route.ts'), /export const dynamic = 'force-dynamic'/)
})
