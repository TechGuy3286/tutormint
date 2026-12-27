// scripts/test-pr37.ts — npm run test:pr37
//
// PR-37 (owner, 27 Dec 2026):
//   A. the "Matching tutors" box on an open tuition's admin page — the order,
//      the ready WhatsApp message, the tracked link, strict gender, the area
//      order, access, and the wiring (the existing match rule reused, the send
//      recorded as a WhatsApp follow-up, the timeline sentence);
//   B. "Documents to approve" counts PAID tutors only — the shared rule, the
//      "Uploaded, not paid" chip, the "Reviewed after payment" note.
// Pure logic + source scans with invented data; nothing touches a database.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import {
  compareMatchRows,
  countsLine,
  MATCH_PAGE_SIZE,
  matchMessage,
  modeWord,
  pageOf,
  sameAreaMatch,
  sendAgainQuestion,
  shownArea,
  splitAndOrder,
  strictGenderBlocked,
  subjectsPhrase,
  trackedLink,
  type MatchRow,
} from '../lib/matchingTutorsCore'
import { SCREEN_ACCESS, roleSatisfies, type AdminRole } from '../lib/adminAccessCore'
import { DEFAULT_SPLIT } from '../lib/onboardingSettingsCore'
import {
  docsReadyForReview,
  docsUploadedNotPaid,
  pipelineStage,
  PIPE_STAGES,
  STAGE_PARTITION,
  UPLOADED_UNPAID,
  UPLOADED_UNPAID_LABEL,
  type DocState,
} from '../lib/tutorPipelineCore'
import { cardReadyForReview, cardUploadedNotPaid, pipeCardFrom, pipeTags, readyForReviewFrom } from '../lib/tutorPipelineCardCore'
import { peopleListQuery } from '../lib/peopleListQuery'
import { REVIEWED_AFTER_PAYMENT, reviewedAfterPaymentNote } from '../lib/tutorDocSummaryCore'
import { matchingTuitionSentence, timelineSentence } from '../lib/timelineText'
import { auditSentence } from '../lib/memberTimelineCore'
import { contactFromFollowUp, isRealFollowUp } from '../lib/conversionCreditCore'
import type { CardDocState } from '../lib/tutorDocQueueCore'

const read = (p: string) => readFileSync(p, 'utf8')
const T0 = Date.parse('2026-12-27T08:00:00Z')
const iso = (ms: number) => new Date(ms).toISOString()

const row = (o: Partial<MatchRow> & { tutorId: string }): MatchRow => ({
  name: o.tutorId,
  paid: true,
  badges: [],
  plan: 'verified',
  area: null,
  city: 'Faisalabad',
  sameArea: false,
  subjects: [],
  matchCount: 1,
  lastActiveAt: null,
  maskedPhone: '0300 •••• 123',
  hasNumber: true,
  sent: null,
  ...o,
})

// ---------------------------------------------------------------- A. box ---

test('A.2 gender is strict: a Female tuition lists female tutors only, no preference lists all', () => {
  assert.equal(strictGenderBlocked('female', 'female'), false)
  assert.equal(strictGenderBlocked('female', 'male'), true)
  assert.equal(strictGenderBlocked('female', null), true, 'no gender on file is left out of a Female tuition')
  assert.equal(strictGenderBlocked('male', 'Male'), false)
  assert.equal(strictGenderBlocked(null, 'male'), false)
  assert.equal(strictGenderBlocked(null, null), false)
})

test('A.2 area orders the list: a chosen area matches a comma part of the posted area', () => {
  assert.equal(sameAreaMatch('Gattwala Park, Paradise Valley phase2', ['gattwala park']), true)
  assert.equal(sameAreaMatch('Gulberg', ['Gulberg']), true)
  assert.equal(sameAreaMatch('Gulberg', ['Model Town']), false)
  assert.equal(sameAreaMatch(null, ['Gulberg']), false)
  assert.equal(shownArea('Gulberg', ['Model Town', 'Gulberg'], []), 'Gulberg')
  assert.equal(shownArea('Gulberg', ['Model Town'], []), 'Model Town')
  assert.equal(shownArea('Gulberg', [], ['Johar Town']), 'Johar Town')
})

test('A.3 order: paid first; same area, more subjects, plan, recently active; sent rows last', () => {
  const rows = [
    row({ tutorId: 'u1', paid: false, sameArea: true }),
    row({ tutorId: 'p-city', matchCount: 3 }),
    row({ tutorId: 'p-area', sameArea: true }),
    row({ tutorId: 'p-featured', plan: 'featured', matchCount: 3 }),
    row({ tutorId: 'p-premium', plan: 'premium', matchCount: 3 }),
    row({ tutorId: 'p-recent', matchCount: 3, lastActiveAt: iso(T0) }),
    row({ tutorId: 'p-old', matchCount: 3, lastActiveAt: iso(T0 - 9e8) }),
    row({ tutorId: 'p-sent', sameArea: true, plan: 'featured', matchCount: 9, sent: { at: iso(T0), by: 'Sana' } }),
  ]
  const s = splitAndOrder(rows)
  assert.deepEqual(
    s.paid.map((r) => r.tutorId),
    ['p-area', 'p-featured', 'p-premium', 'p-recent', 'p-old', 'p-city', 'p-sent'],
  )
  assert.deepEqual(s.unpaid.map((r) => r.tutorId), ['u1'])
  assert.equal(countsLine(s), '7 paid · 1 not paid yet · 1 already sent')
  assert.ok(compareMatchRows(row({ tutorId: 'a' }), row({ tutorId: 'b', sent: { at: iso(T0), by: null } })) < 0)
})

test('A.7 20 a section with Load more', () => {
  const many = Array.from({ length: 45 }, (_, i) => i)
  assert.equal(MATCH_PAGE_SIZE, 20)
  assert.deepEqual(pageOf(many, 0).rows.length, 20)
  assert.equal(pageOf(many, 0).more, true)
  assert.equal(pageOf(many, 40).rows.length, 5)
  assert.equal(pageOf(many, 40).more, false)
})

test('A.5 the ready message: plain English, no number, no amount, no staff name', () => {
  const link = trackedLink('https://www.tutormint.org/tuitions/faisalabad/home-tutor-x', 'TM-4023')
  assert.equal(link, 'https://www.tutormint.org/tuitions/faisalabad/home-tutor-x?utm_source=whatsapp&utm_medium=staff_match&utm_campaign=TM-4023')
  const paid = matchMessage({ firstName: 'Sara', area: 'Gattwala Park', city: 'Faisalabad', genderPref: 'female', mode: 'home', subjects: ['Mathematics', 'Physics'], link, paid: true })
  assert.equal(paid, `Assalam o Alaikum Sara, a parent in Gattwala Park, Faisalabad needs a female home tutor for Mathematics and Physics. See details and apply here: ${link}`)
  const unpaid = matchMessage({ firstName: 'Sara', area: null, city: 'Lahore', genderPref: null, mode: 'online', subjects: ['A', 'B', 'C', 'D', 'E'], link, paid: false })
  assert.equal(unpaid, `Assalam o Alaikum Sara, a parent in Lahore needs an online tutor for A, B, C, D and more. Complete your TutorMint verification to apply: ${link}`)
  for (const m of [paid, unpaid]) {
    const text = m.replace(link, '')
    assert.ok(!/\d/.test(text), 'no digits outside the link')
    assert.ok(!/\bRs\b|rupee|PKR|budget/i.test(text), 'no amount')
  }
  // A place that holds a number is dropped, never sent.
  const odd = matchMessage({ firstName: '', area: 'Call 0300-1234567', city: 'Lahore', genderPref: 'male', mode: 'home', subjects: ['Urdu'], link, paid: true })
  assert.ok(!odd.includes('0300'))
  assert.ok(odd.startsWith('Assalam o Alaikum, a parent in Lahore needs a male home tutor for Urdu.'))
  assert.equal(subjectsPhrase(['Maths']), 'Maths')
  assert.equal(subjectsPhrase(['A', 'B', 'C', 'D']), 'A, B, C and D')
  assert.equal(modeWord('Home Tutor', false), 'home')
  assert.equal(modeWord('Online Tutor', true), 'online')
  assert.equal(modeWord('Physics Teacher', false), null)
  assert.equal(sendAgainQuestion({ at: iso(T0), by: 'Sana' }, '27 Dec 2026, 1:00 pm'), 'Already sent by Sana at 27 Dec 2026, 1:00 pm. Send again?')
})

test('A.1 access: Owner, Project Manager, Backend Support, Manager, Tuitions staff — nobody else', () => {
  const yes: AdminRole[] = ['owner', 'partner', 'backend_support', 'supervisor', 'tuitions_staff']
  const no: AdminRole[] = ['admin', 'operations']
  for (const r of yes) assert.ok(roleSatisfies(r, SCREEN_ACCESS.matchingTutors), r)
  for (const r of no) assert.ok(!roleSatisfies(r, SCREEN_ACCESS.matchingTutors), r)
  const get = read('app/api/admin/jobs/[id]/matching-tutors/route.ts')
  const send = read('app/api/admin/jobs/[id]/matching-tutors/send/route.ts')
  for (const src of [get, send]) {
    assert.match(src, /checkAdminRole\(\.\.\.SCREEN_ACCESS\.matchingTutors\)/)
    assert.match(src, /status: gate\.status/)
    assert.ok(!/export const (revalidate|dynamic = 'force-static')/.test(src), 'every admin route is dynamic')
  }
  assert.match(send, /refuseEraseRequestedContact/)
  const page = read('app/admin/jobs/[id]/page.tsx')
  assert.match(page, /roleSatisfies\(actor\.adminRole, SCREEN_ACCESS\.matchingTutors\)/)
  assert.ok(page.indexOf('<MatchingTutorsBox') > page.indexOf('Applicants ('), 'below Applicants')
  assert.match(page, /NOT_OPEN_LINE/, 'paused / closed: "This tuition is not open"')
})

test('A.2/A.6/A.8 wiring: the existing match rule reused; the send is a WhatsApp follow-up; the box loads on its own', () => {
  const lib = read('lib/matchingTutors.ts')
  assert.match(lib, /jobMatches\(/, 'lib/tutorTeasersCore jobMatches — not a second copy')
  assert.match(lib, /loadTeaserTutors\(/, 'the eligibility shared with every WhatsApp update')
  assert.match(lib, /matchVisibilityCities/)
  assert.match(lib, /admin_matching_tutor_candidates/)
  assert.match(lib, /recordFollowUp\(\{[\s\S]{0,200}channel: 'whatsapp'[\s\S]{0,200}source: MATCH_SOURCE/)
  assert.match(lib, /tuition_match_sends/)
  assert.match(lib, /maskPhoneDisplay\(/)
  assert.ok(!/wa\.me\/|api\.whatsapp\.com/.test(lib), 'links only through lib/waLinkCore')
  assert.match(lib, /waSendHref\(/)
  // A box send counts as a real WhatsApp follow-up (Team activity, credit).
  const c = contactFromFollowUp({ staff_id: 's', created_at: iso(T0), channel: 'whatsapp', template_key: 'tuition_match', source: 'tuition_match', undone_at: null })
  assert.equal(c.kind, 'whatsapp')
  assert.ok(isRealFollowUp(c))
  // The box is a client component that fetches its own data.
  const box = read('components/admin/MatchingTutorsBox.tsx')
  assert.match(box, /^'use client'/)
  assert.match(box, /\/matching-tutors`/)
  assert.match(box, /window\.open\('about:blank'/)
  assert.match(box, /min-h-\[44px\]/)
  const sql = read('supabase/migrations/259_pr37_matching_tutors.sql')
  assert.match(sql, /'tuition_match'\)\);/)
  assert.match(sql, /enable row level security/)
  assert.match(sql, /revoke all on function public\.admin_matching_tutor_candidates\(uuid, text\) from public, anon, authenticated/)
  assert.ok(!/\bbegin;|\bcommit;/i.test(sql))
})

test('A.6 the member timeline reads "Sent a matching tuition on WhatsApp (TM-…)"', () => {
  assert.equal(matchingTuitionSentence('TM-4023'), 'Sent a matching tuition on WhatsApp (TM-4023)')
  assert.equal(matchingTuitionSentence('<b>'), 'Sent a matching tuition on WhatsApp')
  assert.equal(timelineSentence('follow_up_sent', { channel: 'whatsapp', source: 'tuition_match', ref: 'TM-4023' }), 'Sent a matching tuition on WhatsApp (TM-4023)')
  assert.equal(auditSentence('member.follow_up', { source: 'tuition_match', ref: 'TM-4022' }), 'Sent a matching tuition on WhatsApp (TM-4022)')
  assert.equal(auditSentence('member.follow_up', { source: 'stuck' }), 'Followed up')
})

// ------------------------------------------------------- B. paid only ---

const S = (c: DocState, p: DocState, s: DocState) => ({ cnic: c, photo: p, selfie: s })
const cs = (d: DocState): CardDocState =>
  d === 'approved' ? { status: 'approved', reason: null, hasUpload: true }
  : d === 'waiting' ? { status: 'pending', reason: null, hasUpload: true }
  : d === 'rejected' ? { status: 'rejected', reason: 'blurry', hasUpload: true }
  : { status: 'none', reason: null, hasUpload: false }
const card = (c: DocState, p: DocState, s: DocState, feePaid: boolean) =>
  pipeCardFrom({ name: 'Invented Tutor', feePaid, completion: 90, docs: { statuses: { cnic: cs(c), profilePic: cs(p), selfie: cs(s) }, oldestUploadAt: null }, contacts: [], notInterested: false, paused: false, lastActiveAt: null, support: null, nowMs: T0, split: DEFAULT_SPLIT, cnicNumber: true })

test('B.1 Documents to approve = paid tutors only; an unpaid upload is "Uploaded, not paid"', () => {
  const states: DocState[] = ['approved', 'waiting', 'rejected', 'none']
  for (const c of states) for (const p of states) for (const s of states) {
    const d = S(c, p, s)
    assert.equal(docsReadyForReview(d, DEFAULT_SPLIT, false), false, 'never an unpaid tutor')
    // The two sides of the fee never overlap, and cover the same uploads.
    assert.equal(docsReadyForReview(d, DEFAULT_SPLIT, true), docsUploadedNotPaid(d, DEFAULT_SPLIT, false))
    for (const feePaid of [false, true]) {
      const k = card(c, p, s, feePaid)
      const tags = pipeTags(k, T0).stages
      // Each tutor is in exactly one partition stage; 'waiting' is never one.
      assert.equal(tags.filter((t) => (STAGE_PARTITION as readonly string[]).includes(t)).length, 1)
      assert.notEqual(k.stage, 'waiting')
      assert.equal(tags.includes('waiting'), feePaid && cardReadyForReview(k))
      assert.equal(tags.includes(UPLOADED_UNPAID), !feePaid && cardUploadedNotPaid(k))
      assert.ok(!(tags.includes('waiting') && tags.includes(UPLOADED_UNPAID)))
    }
  }
  // B.2 the same upload joins the queue the moment the tutor pays.
  assert.equal(readyForReviewFrom({ statuses: { cnic: cs('waiting'), profilePic: cs('none'), selfie: cs('none') }, oldestUploadAt: null }, 90, DEFAULT_SPLIT, false), false)
  assert.equal(readyForReviewFrom({ statuses: { cnic: cs('waiting'), profilePic: cs('none'), selfie: cs('none') }, oldestUploadAt: null }, 90, DEFAULT_SPLIT, true), true)
  // An unpaid waiting upload falls to Approved, fee pending (owner's choice).
  assert.equal(pipelineStage({ ...S('waiting', 'none', 'none'), feePaid: false, completion: 90, split: DEFAULT_SPLIT, cnicNumber: true }), 'approved')
})

test('B.3 the People stage row: "Uploaded, not paid" last, low priority', () => {
  const lq = peopleListQuery('tutors', { tab: 'tutors', stage: 'all' }, { showAll: false, showDeleted: false })
  const stage = lq.rows.find((r) => r.param === 'stage')!
  const keys = stage.options.map((o) => o.key)
  assert.equal(keys[keys.length - 1], UPLOADED_UNPAID)
  assert.equal(stage.options[stage.options.length - 1].label, UPLOADED_UNPAID_LABEL)
  assert.ok(PIPE_STAGES.includes('waiting'), 'the Waiting for approval chip stays (the Overview link opens it)')
  assert.match(read('lib/peopleDirectoryCore.ts'), /'todo-docs': peopleHref\('tutors', \{ stage: 'waiting' \}\)/)
})

test('B.4 the unpaid card keeps "Waiting for approval" with "Reviewed after payment"', () => {
  assert.equal(REVIEWED_AFTER_PAYMENT, 'Reviewed after payment')
  assert.equal(reviewedAfterPaymentNote('waiting', false), true)
  assert.equal(reviewedAfterPaymentNote('waiting', true), false)
  assert.equal(reviewedAfterPaymentNote('approved', false), false)
  assert.equal(reviewedAfterPaymentNote('waiting', null), false, 'a parent card (no fee) never shows it')
  assert.match(read('components/admin/OverviewCardGrid.tsx'), /reviewedAfterPaymentNote\(docs\.kind, paid\)/)
})

test('B.5 the Overview, the badge and the People count read the paid-only rule', () => {
  for (const f of ['lib/overviewItems.ts', 'lib/adminSummary.ts', 'lib/peopleDirectory.ts']) {
    assert.match(read(f), /readyForReviewFrom\(docs\.get\((t|p)\.id\), (t|p)\.completion, split, !!(t|p)\.feePaidAt\)/, f)
  }
  assert.match(read('lib/pipelineRowUpdateCore.ts'), /cardReadyForReview/)
  assert.match(read('scripts/report-people-counts-check.ts'), /STAGE_PARTITION/)
})
