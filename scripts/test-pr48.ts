/**
 * scripts/test-pr48.ts — PR-48 (owner, 31 Dec 2026):
 *   A. Every staff WhatsApp uses ONE number rule (lib/staffContactCore): the
 *      saved WhatsApp number, else the OTP-verified mobile ("Using mobile"),
 *      else no button; the WhatsApp-updates opt-out stays where it was.
 *   B. A member with no number but an email gets "Email" (server-sent through
 *      lib/email/send, counted as a follow-up, at most one every 3 days, never
 *      held at the daily limit — "Email limit reached for today. Try
 *      tomorrow."); neither → "No contact details — can't follow up".
 *   C. The Roman-Urdu FAQ answer on Basic / Premium per month is gone from the
 *      page and the FAQPage JSON-LD; every other Roman-Urdu item is unchanged.
 *   npm run test:pr48
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import {
  DAILY_LIMIT_SKIP,
  decideAll,
  NEVER_HELD_TEMPLATES,
  NO_FACTS,
  criticalOnlyFrom,
} from '../lib/email/policyCore'
import {
  EMAIL_GAP_MS,
  EMAIL_LIMIT_LINE,
  emailAllowed,
  emailedLabel,
  emailFollowState,
  FOLLOW_UP_EMAIL_SUBJECT,
  FOLLOW_UP_EMAIL_TEMPLATE,
  FOLLOW_UP_EMAIL_TIMELINE,
  followUpEmailLink,
  followUpEmailText,
  isDailyLimitFailure,
  isFollowUpEmailKey,
  NO_CONTACT_LINE,
  realEmail,
  staffWhatsAppNumber,
  usableEmail,
  usedRawNumber,
  USING_MOBILE_TAG,
} from '../lib/staffContactCore'
import { pickTutorNumber } from '../lib/matchingTutorsCore'
import { contactFromFollowUp, isRealFollowUp } from '../lib/conversionCreditCore'
import { timelineSentence } from '../lib/timelineText'
import { FAQ_GROUPS, FAQ_ITEMS } from '../lib/faqContent'
import { faqJsonLd } from '../lib/seo'
import { kindAllowed, kindOfTemplateKey, KIND_LABEL } from '../lib/tutorPipelineCore'

const read = (p: string) => readFileSync(p, 'utf8')
/** Source without comments. */
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

const WA = '0300 1234567'
const MOB = '0321 7654321'
const T0 = Date.parse('2026-12-31T06:00:00.000Z')
const DAY = 86_400_000

// ------------------------------------------------------------- Part A ---

test('A1: the saved WhatsApp number first, else the VERIFIED mobile, else none', () => {
  assert.deepEqual(staffWhatsAppNumber({ whatsapp: WA, mobile: MOB, mobileVerified: true }), { source: 'whatsapp', msisdn: '923001234567' })
  assert.deepEqual(staffWhatsAppNumber({ whatsapp: WA, mobile: MOB, mobileVerified: false }), { source: 'whatsapp', msisdn: '923001234567' })
  assert.deepEqual(staffWhatsAppNumber({ whatsapp: null, mobile: MOB, mobileVerified: true }), { source: 'mobile', msisdn: '923217654321' })
  // An empty string is "no WhatsApp" (the old `whatsapp ?? phone` missed this).
  assert.deepEqual(staffWhatsAppNumber({ whatsapp: '', mobile: MOB, mobileVerified: true }), { source: 'mobile', msisdn: '923217654321' })
  // An unverified mobile is never used.
  assert.deepEqual(staffWhatsAppNumber({ whatsapp: null, mobile: MOB, mobileVerified: false }), { source: null, msisdn: null })
  assert.deepEqual(staffWhatsAppNumber({ whatsapp: 'not a number', mobile: null, mobileVerified: true }), { source: null, msisdn: null })
  // The legacy tutor_profiles.whatsapp_number counts as a saved WhatsApp.
  assert.deepEqual(staffWhatsAppNumber({ whatsapp: null, whatsappNumber: WA, mobile: MOB, mobileVerified: true }), { source: 'whatsapp', msisdn: '923001234567' })
  assert.equal(usedRawNumber({ whatsapp: null, mobile: MOB, mobileVerified: true }, 'mobile'), MOB)
  assert.equal(usedRawNumber({ whatsapp: null, mobile: MOB, mobileVerified: false }, null), null)
})

test('A1: the Matching tutors box uses the very same rule', () => {
  for (const n of [
    { whatsapp: WA, mobile: MOB, mobileVerified: false },
    { whatsapp: null, mobile: MOB, mobileVerified: true },
    { whatsapp: null, mobile: MOB, mobileVerified: false },
  ]) assert.deepEqual(pickTutorNumber(n), staffWhatsAppNumber(n))
  assert.match(code('lib/matchingTutorsCore.ts'), /return staffWhatsAppNumber\(n\)/)
})

test('A1: People cards show "Using mobile" under WhatsApp when the number is the mobile', () => {
  assert.equal(USING_MOBILE_TAG, 'Using mobile')
  const cards = code('lib/overviewCards.ts')
  assert.match(cards, /staffWhatsAppNumber\(/)
  assert.match(cards, /usingMobile: n\.source === 'mobile'/)
  assert.match(cards, /phone_verified_at/)
  const people = code('app/admin/users/PeopleTabs.tsx')
  assert.match(people, /usingMobile: !!m\?\.usingMobile/)
  const pipe = code('components/admin/PipelineActions.tsx')
  assert.match(pipe, /links\.usingMobile && \(/)
  assert.match(pipe, /\{USING_MOBILE_TAG\}/)
  const grid = code('components/admin/OverviewCardGrid.tsx')
  assert.match(grid, /m\.msisdn && m\.usingMobile/)
  assert.match(code('app/admin/users/[id]/MemberActions.tsx'), /whatsappMsisdn && whatsappUsingMobile/)
})

test('A1: every staff WhatsApp action reads the shared rule (no `whatsapp ?? phone` pickers left)', () => {
  const files = [
    'app/api/admin/follow-ups/status-image/route.ts',
    'app/api/admin/follow-ups/social-links/route.ts',
    'app/api/admin/tutors/rereview-whatsapp/route.ts',
    'lib/paidWelcome.ts',
    'lib/documentsApproved.ts',
    'lib/adminMessaging.ts',
    'lib/adminWhatsApp.ts',
    'lib/staffOutreach.ts',
    'lib/parentFollowUps.ts',
    'lib/mySignups.ts',
    'lib/followUpMode.ts',
    'lib/tutorTeasers.ts',
    'lib/applicationFollowUps.ts',
    'lib/overviewCards.ts',
    'app/admin/users/[id]/page.tsx',
  ]
  for (const f of files) {
    const c = code(f)
    assert.match(c, /staffWhatsAppNumber|loadStaffWhatsApp/, `${f} uses the shared rule`)
    assert.doesNotMatch(c, /whatsapp as string \| null\)\s*(\?\?|\|\|)\s*\(?p\??\.phone_number/, `${f} has no old picker`)
  }
})

test('A3: a display / action fallback only — nothing writes a number', () => {
  for (const f of ['lib/staffContactCore.ts', 'lib/staffContact.ts', 'lib/followUpEmail.ts']) {
    assert.doesNotMatch(code(f), /\.update\(|\.upsert\(/, `${f} writes nothing to profiles`)
  }
})

test('A4: the WhatsApp-updates opt-out is respected exactly as before', () => {
  assert.match(code('lib/matchingTutors.ts'), /optedOut: !t\.whatsappUpdates/)
  assert.match(code('lib/waUpdates.ts'), /optedIn: t\.whatsappUpdates/)
  assert.match(code('lib/interestInbox.ts'), /eligible\.filter\(\(t\) => t\.whatsappUpdates\)/)
  assert.match(code('lib/featuredMatches.ts'), /t\.whatsappUpdates && !!normalisePkMobile\(t\.rawNumber\)/)
  // The rule feeds the same rawNumber those screens filter on.
  assert.match(code('lib/tutorTeasers.ts'), /rawNumber: usedRawNumber\(waFacts\(p\), staffWhatsAppNumber\(waFacts\(p\)\)\.source\)/)
})

// ------------------------------------------------------------- Part B ---

test('B1: Email only when there is no number and a usable email; else "No contact details"', () => {
  assert.deepEqual(emailFollowState({ reachable: true, hasEmail: true, lastEmailedAt: null }, T0), { kind: 'none' })
  assert.deepEqual(emailFollowState({ reachable: false, hasEmail: true, lastEmailedAt: null }, T0), { kind: 'email', emailedAt: null, nextAt: null })
  assert.deepEqual(emailFollowState({ reachable: false, hasEmail: false, lastEmailedAt: null }, T0), { kind: 'no_contact' })
  assert.equal(NO_CONTACT_LINE, "No contact details — can't follow up")
  assert.equal(realEmail('sara@example.com'), true)
  assert.equal(realEmail('923001234567@users.tutormint.org'), false, 'never the synthetic sign-in address')
  assert.equal(realEmail('not-an-email'), false)
  assert.equal(usableEmail('sara@example.com', true), false, 'an unconfirmed address gets only its confirmation link')
  assert.equal(usableEmail('sara@example.com', false), true)
})

test('B1: the cards show Email / No contact details from that state', () => {
  const pipe = code('components/admin/PipelineActions.tsx')
  assert.match(pipe, /const reachable = !!\(links\.waHref \|\| links\.chatHref \|\| links\.telHref\)/)
  assert.match(pipe, /<FollowUpEmailButton/)
  assert.match(pipe, /NO_CONTACT_LINE/)
  const grid = code('components/admin/OverviewCardGrid.tsx')
  assert.match(grid, /!m\.msisdn && it\.memberId && it\.emailFollow\?\.email && \(\s*<FollowUpEmailButton/)
  assert.match(grid, /\{NO_CONTACT_LINE\}/)
  const people = code('app/admin/users/PeopleTabs.tsx')
  assert.match(people, /email: msisdn \? null : emailFor\(id\)/)
  assert.match(people, /emailFollow: mayFollow && !msisdn \? \{ email: emailFor\(id\) \} : null/)
})

test('B2: the email is the Owner\'s wording, sent by the server through lib/email/send', () => {
  assert.equal(FOLLOW_UP_EMAIL_SUBJECT, 'Finish your TutorMint sign-up')
  const link = followUpEmailLink('https://www.tutormint.org', 'tutor')
  assert.equal(link, 'https://www.tutormint.org/login?next=%2Ftutor%2Fonboarding')
  assert.equal(
    followUpEmailText({ firstName: 'Sara', link, supportWhatsapp: '0321 5872222' }),
    `Assalam o Alaikum Sara, your TutorMint profile is almost ready. Please verify your mobile number to continue: ${link}. If you need help, message us on WhatsApp: 0321 5872222.`,
  )
  assert.match(followUpEmailLink('https://www.tutormint.org', 'parent'), /next=%2Fparent%2Fdashboard%2Fsettings%3Fopen%3Dmobile$/)
  const lib = code('lib/followUpEmail.ts')
  assert.match(lib, /sendOne\(/)
  assert.doesNotMatch(lib, /api\.resend\.com|fetch\(/, 'only lib/email/send talks to Resend')
  assert.match(lib, /loadSupportWhatsApp\(admin\)/, 'the support number comes from the setting')
  assert.doesNotMatch(lib, /console\./, 'nothing logged')
  // Staff never see the address: the route answers ids and times only.
  const route = code('app/api/admin/people/follow-up-email/route.ts')
  assert.doesNotMatch(route, /email:/)
  assert.match(route, /refuseEraseRequestedContact/)
  assert.match(route, /refuseSupervisorMember/)
  assert.match(route, /checkAdminRole\(/)
  // The card carries booleans and dates only, never the address.
  assert.match(code('lib/overviewCards.ts'), /realEmail: usableEmail\(/)
  assert.doesNotMatch(code('lib/overviewCards.ts'), /email: p\.email/)
})

test('B3: counts as a follow-up by the WhatsApp rules (timeline, Team activity, stage)', () => {
  assert.equal(isFollowUpEmailKey('pipe_missing_email'), true)
  assert.equal(isFollowUpEmailKey(FOLLOW_UP_EMAIL_TEMPLATE), true)
  assert.equal(isFollowUpEmailKey('pipe_missing_inbox'), false)
  // The stage follow-up: its own kind, always allowed, informs a rejected tutor.
  assert.equal(kindOfTemplateKey('pipe_approved_email'), 'email')
  assert.equal(KIND_LABEL.email, 'Email')
  assert.equal(kindAllowed('voice', 'email'), true)
  // Team activity / conversion credit: a real follow-up — a Team inbox email is still not.
  const row = (template_key: string) => ({ staff_id: 's1', created_at: '2026-12-30T10:00:00.000Z', channel: 'email', template_key, source: 'unpaid', undone_at: null })
  assert.equal(isRealFollowUp(contactFromFollowUp(row('pipe_missing_email'))), true)
  assert.equal(isRealFollowUp(contactFromFollowUp(row('pipe_missing_inbox'))), false)
  assert.equal(isRealFollowUp(contactFromFollowUp({ ...row('pipe_missing_email'), undone_at: '2026-12-30T10:00:05.000Z' })), false)
  // The timeline line.
  assert.equal(FOLLOW_UP_EMAIL_TIMELINE, 'Sent a follow-up email')
  assert.equal(timelineSentence('follow_up_sent', { channel: 'email', templateKey: 'pipe_missing_email', source: 'unpaid' }), 'Sent a follow-up email')
  assert.equal(timelineSentence('follow_up_sent', { channel: 'email', templateKey: 'pipe_missing_inbox', source: 'unpaid' }), 'Followed up by staff by email')
  // Recorded through the shared writers.
  const lib = code('lib/followUpEmail.ts')
  assert.match(lib, /recordPipelineFollowUp\(\{ memberId, kind: 'email'/)
  assert.match(lib, /recordFollowUp\(\{/)
})

test('B3: at most one email every 3 days — "Emailed <date>", disabled until then', () => {
  const last = new Date(T0 - 2 * DAY).toISOString()
  const st = emailFollowState({ reachable: false, hasEmail: true, lastEmailedAt: last }, T0)
  assert.deepEqual(st, { kind: 'email', emailedAt: last, nextAt: new Date(Date.parse(last) + EMAIL_GAP_MS).toISOString() })
  assert.equal(emailAllowed(last, T0), false)
  const old = new Date(T0 - 3 * DAY).toISOString()
  assert.deepEqual(emailFollowState({ reachable: false, hasEmail: true, lastEmailedAt: old }, T0), { kind: 'email', emailedAt: old, nextAt: null })
  assert.equal(emailAllowed(old, T0), true)
  assert.equal(emailedLabel(last, () => '29 Dec'), 'Emailed 29 Dec')
  const btn = code('components/admin/FollowUpEmailButton.tsx')
  assert.match(btn, /disabled=\{busy \|\| waiting\}/)
  assert.match(btn, /emailedLabel\(lastAt, formatDayMonth\)/)
  // The server checks the 3 days again.
  assert.match(code('lib/followUpEmail.ts'), /if \(state\.nextAt\)/)
})

test('B4: at the daily limit nothing is sent (never held) and staff read the plain line', () => {
  assert.equal(EMAIL_LIMIT_LINE, 'Email limit reached for today. Try tomorrow.')
  assert.ok(NEVER_HELD_TEMPLATES.has(FOLLOW_UP_EMAIL_TEMPLATE))
  const msg = [{ to: 'sara@example.com', template: FOLLOW_UP_EMAIL_TEMPLATE }]
  const limit = 100
  const at = criticalOnlyFrom(limit)
  assert.deepEqual(decideAll(msg, { ...NO_FACTS, sentToday: at, limit }), [{ action: 'skip', reason: DAILY_LIMIT_SKIP }])
  assert.deepEqual(decideAll(msg, { ...NO_FACTS, sentToday: at - 1, limit }), [{ action: 'send' }])
  assert.equal(isDailyLimitFailure(DAILY_LIMIT_SKIP), true)
  assert.equal(isDailyLimitFailure('Resend 429: daily_quota_exceeded (gave up after 5 attempts)'), true)
  assert.equal(isDailyLimitFailure('Resend 422: invalid to address'), false)
  assert.match(code('lib/followUpEmail.ts'), /isDailyLimitFailure\(reason\)\) return \{ ok: false, status: 429, error: EMAIL_LIMIT_LINE \}/)
  // Every failure answers in words (never silent): the button toasts the error.
  assert.match(code('components/admin/FollowUpEmailButton.tsx'), /toast\.error\(data\?\.error \?\?/)
})

// ------------------------------------------------------------- Part C ---

const REMOVED_Q = 'Verified hone se tutor ko kya milta hai?'

test('C1: the Roman-Urdu answer on Basic / Premium per month is gone', () => {
  assert.ok(!FAQ_ITEMS.some((i) => i.q === REMOVED_Q))
  for (const i of FAQ_ITEMS) {
    assert.doesNotMatch(i.a, /mahine mein das tuitions/)
    assert.doesNotMatch(i.a, /mahine mein 100 applications/)
  }
})

test('C2: every other Roman-Urdu question and answer is unchanged', () => {
  const ur = FAQ_ITEMS.filter((i) => i.lang === 'ur')
  assert.equal(ur.length, 8)
  const verified = ur.find((i) => i.q === 'Verified badge ka kya matlab hai?')
  assert.equal(verified?.a, 'Verified ka matlab hai tutor ne Verification Fee ada ki aur apna CNIC number diya. Yeh service ki guarantee nahi hai.')
  for (const q of [
    'TutorMint aap se kya paise leta hai?',
    'Job post karne se pehle kya chahiye?',
    'Message to kar sakta hoon, hire kyun nahi?',
    'Kya paise wapas milte hain?',
    'Mera profile search mein kyun nahi aa raha?',
  ]) assert.ok(ur.some((i) => i.q === q), q)
  // Only that one item left the file.
  assert.equal(FAQ_GROUPS.flatMap((g) => g.items).length, FAQ_ITEMS.length)
})

test('C3: the FAQPage structured data drops it too and stays valid', () => {
  const ld = faqJsonLd(FAQ_ITEMS)
  const round = JSON.parse(JSON.stringify(ld))
  assert.equal(round['@type'], 'FAQPage')
  assert.equal(round.mainEntity.length, FAQ_ITEMS.length)
  for (const q of round.mainEntity) {
    assert.equal(q['@type'], 'Question')
    assert.ok(typeof q.name === 'string' && q.name.trim())
    assert.equal(q.acceptedAnswer['@type'], 'Answer')
    assert.ok(typeof q.acceptedAnswer.text === 'string' && q.acceptedAnswer.text.trim())
  }
  assert.ok(!round.mainEntity.some((q: { name: string }) => q.name === REMOVED_Q))
  const names = round.mainEntity.map((q: { name: string }) => q.name)
  assert.equal(new Set(names).size, names.length, 'no duplicate questions')
})
