/**
 * scripts/test-pr49.ts — PR-49 (owner, 1 Jan 2027): saving a call never
 * depends on the member's documents, stage, plan or the document period.
 *
 * The bug: the server re-worked the tutor's stage with the Owner's GLOBAL
 * onboarding split, while the People card uses the tutor's own split
 * (splitForTutor — 1 Jan 2027 sign-ups give the CNIC after the fee). For those
 * sign-ups every Call / WhatsApp / voice / email save was refused with "This
 * tutor moved to “Documents missing”…" and nothing was saved.
 *
 * Pure tests (invented data only; nothing touches a database) plus static
 * scans of the save paths. npm run test:pr49
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { followStageOf, NOT_INTERESTED_FIRST, planPipelineRecord } from '../lib/callRecordCore'
import { contactFromCallLog, contactFromFollowUp, contactFromNote, isRealFollowUp } from '../lib/conversionCreditCore'
import { DOC_PERIOD_COHORT_START } from '../lib/docPeriodCore'
import { noteProblem } from '../lib/journeyCore'
import { DEFAULT_SPLIT } from '../lib/onboardingSettingsCore'
import { timelineSentence } from '../lib/timelineText'
import {
  followState,
  kindOfTemplateKey,
  pipelineStage,
  pipeProgress,
  pipeTemplateKey,
  stageOfProgress,
  type FollowStage,
  type PipeContact,
  type PipeDocs,
} from '../lib/tutorPipelineCore'

const read = (p: string) => readFileSync(p, 'utf8')

const NONE: PipeDocs = { cnic: 'none', photo: 'none', selfie: 'none' }
const EARLIER = '2026-12-20T10:00:00.000Z' // signed up before the 1 Jan 2027 group
const NEW_SIGNUP = '2027-01-01T04:00:00.000Z' // 09:00 PKT, 1 Jan 2027
const NOW = Date.parse('2027-01-01T10:00:00.000Z')

// ── The stage: the server reads it exactly as the card ────────────────────────

test('the cause: a 1 Jan 2027 sign-up with no CNIC number was "Documents missing" under the Owner split, "Approved, fee pending" on the card', () => {
  assert.ok(Date.parse(NEW_SIGNUP) >= Date.parse(DOC_PERIOD_COHORT_START))
  // The old server check (global split) — the refusal staff saw:
  assert.equal(pipelineStage({ ...NONE, feePaid: false, completion: 40, split: DEFAULT_SPLIT, cnicNumber: false }), 'missing')
  // The card and now the server:
  assert.equal(followStageOf({ docs: NONE, feePaid: false, completion: 40, split: DEFAULT_SPLIT, signedUpAt: NEW_SIGNUP, cnicNumber: false }), 'approved')
})

test('earlier sign-ups keep their own rules (CNIC number still Before fee)', () => {
  assert.equal(followStageOf({ docs: NONE, feePaid: false, completion: 40, split: DEFAULT_SPLIT, signedUpAt: EARLIER, cnicNumber: false }), 'missing')
  assert.equal(followStageOf({ docs: NONE, feePaid: false, completion: 40, split: DEFAULT_SPLIT, signedUpAt: EARLIER, cnicNumber: true }), 'approved')
})

test('a paid tutor is Paid whatever the documents or period', () => {
  for (const signedUpAt of [EARLIER, NEW_SIGNUP]) {
    assert.equal(followStageOf({ docs: NONE, feePaid: true, completion: 10, split: DEFAULT_SPLIT, signedUpAt, cnicNumber: false }), 'paid')
  }
})

// ── A call always saves ──────────────────────────────────────────────────────

const callPlan = (over: Partial<Parameters<typeof planPipelineRecord>[0]>) =>
  planPipelineRecord({ kind: 'call', stage: 'approved', notInterested: false, expectStage: 'approved', strict: true, nextKind: 'whatsapp', nextNumber: 1, ...over })

test('unpaid tutor: the call is the stage follow-up', () => {
  assert.deepEqual(callPlan({}), { kind: 'stage', stage: 'approved' })
  assert.deepEqual(callPlan({ stage: 'missing', expectStage: 'missing' }), { kind: 'stage', stage: 'missing' })
  assert.deepEqual(callPlan({ stage: 'rejected', expectStage: 'rejected', nextKind: 'voice' }), { kind: 'stage', stage: 'rejected' })
})

test('new 1 Jan 2027 sign-up: the card stage and the server agree, the call saves', () => {
  const stage = followStageOf({ docs: NONE, feePaid: false, completion: 40, split: DEFAULT_SPLIT, signedUpAt: NEW_SIGNUP, cnicNumber: false })
  assert.deepEqual(callPlan({ stage, expectStage: 'approved' }), { kind: 'stage', stage: 'approved' })
})

test('a stale screen never blocks a call: saved at the stage as it is now', () => {
  assert.deepEqual(callPlan({ stage: 'missing', expectStage: 'approved' }), { kind: 'stage', stage: 'missing' })
})

test('paid tutor, "Documents due" (document period), locked account: saved as a plain call', () => {
  // Paid (incl. a 2027 sign-up in its document period, due or paused/locked): stage 'paid'.
  assert.deepEqual(callPlan({ stage: 'paid', expectStage: 'approved', nextKind: null, nextNumber: null }), { kind: 'plain' })
  assert.deepEqual(callPlan({ stage: 'waiting', expectStage: null, nextKind: null, nextNumber: null }), { kind: 'plain' })
})

test('Not interested: a call still saves (plain), other kinds are refused with the real reason', () => {
  assert.deepEqual(callPlan({ notInterested: true }), { kind: 'plain' })
  const wa = planPipelineRecord({ kind: 'whatsapp', stage: 'approved', notInterested: true, expectStage: 'approved', strict: true, nextKind: 'whatsapp', nextNumber: 1 })
  assert.deepEqual(wa, { kind: 'refuse', status: 409, error: NOT_INTERESTED_FIRST })
})

test('WhatsApp / voice / email: saved for a 2027 sign-up; refusals name the real problem', () => {
  const stage = followStageOf({ docs: NONE, feePaid: false, completion: 40, split: DEFAULT_SPLIT, signedUpAt: NEW_SIGNUP, cnicNumber: false })
  for (const kind of ['whatsapp', 'email'] as const) {
    assert.deepEqual(planPipelineRecord({ kind, stage, notInterested: false, expectStage: 'approved', strict: true, nextKind: 'whatsapp', nextNumber: 1 }), { kind: 'stage', stage: 'approved' })
  }
  assert.deepEqual(planPipelineRecord({ kind: 'voice', stage, notInterested: false, expectStage: 'approved', strict: true, nextKind: 'voice', nextNumber: 2 }), { kind: 'stage', stage: 'approved' })
  const wrongKind = planPipelineRecord({ kind: 'voice', stage, notInterested: false, expectStage: 'approved', strict: true, nextKind: 'whatsapp', nextNumber: 1 })
  assert.equal(wrongKind.kind, 'refuse')
  assert.equal((wrongKind as { error: string }).error, 'Follow-up 1 is a WhatsApp message.')
  const paid = planPipelineRecord({ kind: 'whatsapp', stage: 'paid', notInterested: false, expectStage: 'approved', strict: false, nextKind: null, nextNumber: null })
  assert.equal(paid.kind, 'refuse')
  assert.match((paid as { error: string }).error, /“Paid”/)
  assert.doesNotMatch((paid as { error: string }).error, /Documents missing/)
})

// ── The effects of a saved call: timeline, stage, Team activity ───────────────

function savedCall(stage: FollowStage): PipeContact {
  const key = pipeTemplateKey(stage, 'call')
  return {
    at: new Date(NOW - 60_000).toISOString(),
    kind: kindOfTemplateKey(key) ?? 'call',
    stage: stageOfProgress(pipeProgress(stage)),
    docsApproved: null,
    staffName: 'Staff A',
  }
}

test('stage: the saved call moves the card to Followed up, next due in 3 days', () => {
  const before = followState('approved', [], NOW)
  assert.equal(before.section, 'not')
  const after = followState('approved', [savedCall('approved')], NOW)
  assert.equal(after.sent, 1)
  assert.equal(after.section, 'done')
  assert.ok(after.dueAt && Date.parse(after.dueAt) > NOW)
})

test('No answer: an attempt only — stays Not followed up, due again (tomorrow)', () => {
  const attempt: PipeContact = { ...savedCall('approved'), attempt: 'no_answer' }
  const st = followState('approved', [attempt], NOW)
  assert.equal(st.sent, 0)
  assert.equal(st.lastAttempt?.outcome, 'no_answer')
})

test('Team activity / staff credit: a call that reached them counts; No answer / Wrong number do not', () => {
  const row = (template_key: string | null) => ({ staff_id: 'staff-1', created_at: '2027-01-01T05:00:00.000Z', channel: 'call', template_key, source: 'unpaid', undone_at: null })
  assert.ok(isRealFollowUp(contactFromFollowUp(row(pipeTemplateKey('approved', 'call')))))
  assert.ok(isRealFollowUp(contactFromFollowUp(row(null)))) // a plain call (paid / locked / Not interested)
  assert.ok(!isRealFollowUp(contactFromFollowUp({ ...row(null), undone_at: '2027-01-01T05:00:05.000Z' })))
  for (const outcome of ['no_answer', 'wrong_number']) {
    assert.ok(!isRealFollowUp(contactFromCallLog({ staff_id: 'staff-1', created_at: '2027-01-01T05:00:00.000Z', outcome })))
  }
})

test('timeline: the saved call reads "by call"', () => {
  const s = timelineSentence('follow_up_sent', { channel: 'call', templateKey: pipeTemplateKey('approved', 'call'), source: 'unpaid', reason: 'approved' })
  assert.match(s, /by call/)
  assert.match(timelineSentence('follow_up_sent', { channel: 'call', templateKey: null, source: 'unpaid' }), /by call/)
})

test('parent: "Log a call or note" saves a call with remarks — no documents, stage or period check', () => {
  assert.equal(noteProblem('Called, the parent will post the tuition tomorrow.'), null)
  const c = contactFromNote({ staff_id: 'staff-1', created_at: '2027-01-01T05:00:00.000Z', kind: 'call', withdrawn_at: null })
  assert.ok(c && isRealFollowUp(c))
  const journey = read('lib/journey.ts')
  const body = journey.slice(journey.indexOf('export async function logNote'), journey.indexOf('export async function withdrawNote'))
  assert.doesNotMatch(body, /split|pipelineStage|cnic|docPeriod|verified_fee/i)
})

// ── Static: the save paths ─────────────────────────────────────────────────

test('the save path reads the tutor\'s own split and never refuses a call over documents', () => {
  const rec = read('lib/tutorPipelineRecord.ts')
  assert.match(rec, /followStageOf\(/)
  assert.match(rec, /created_at/)
  assert.doesNotMatch(rec, /\bpipelineStage\(/)
  assert.match(rec, /planPipelineRecord\(/)
  const core = read('lib/callRecordCore.ts')
  assert.match(core, /splitForTutor\(a\.split, a\.signedUpAt\)/)
  // The attempt path checks only that the member is a tutor.
  const attempt = rec.slice(rec.indexOf('export async function recordCallAttempt'))
  assert.doesNotMatch(attempt, /split|Stage\(|docs/)
})

test('the route shows no invented document error', () => {
  const route = read('app/api/admin/people/follow-up/route.ts')
  assert.doesNotMatch(route, /[Dd]ocuments missing/)
  const ui = read('components/admin/PipeContactButtons.tsx')
  assert.match(ui, /data\.number \?/) // a plain call toasts "Call logged"
})

test('Not interested, Send welcome and the email follow-up never read the Owner split for a stage', () => {
  for (const f of ['app/api/admin/follow-ups/not-interested/route.ts', 'lib/followUpDismissals.ts', 'app/api/admin/people/welcome/route.ts']) {
    assert.doesNotMatch(read(f), /loadOnboardingSplit|pipelineStage\(/, f)
  }
  // The email follow-up checks the stage through currentFollowStage (the fixed reader).
  assert.match(read('lib/followUpEmail.ts'), /currentFollowStage\(/)
})

test('message pickers use the tutor\'s own split (no "send your CNIC" text to a 2027 sign-up before the fee)', () => {
  for (const f of ['lib/adminWhatsApp.ts', 'lib/tutorFollowUps.ts', 'lib/mySignups.ts']) assert.match(read(f), /splitForTutor\(/, f)
})
