// lib/tutorPipelineRecord.ts
//
// Logging a People → Tutors follow-up, from ANY admin screen (owner, 15 Nov
// 2026): the pipeline card, the member page (WhatsApp, voice note, a call that
// reached them) and a Team inbox message sent to the tutor. One writer, so a
// contact counts the same wherever it was made and the card moves at once.
// Opening a card or a member page writes nothing.
//
// Also the call ATTEMPTS ("No answer", "Wrong number"): logged in
// tutor_contact_logs and on the member's file (Audit), never a follow-up.
//
// Service role; callers check SCREEN_ACCESS first. Never logs a phone or name.

import 'server-only'

import type { AdminActor } from '@/lib/adminAuth'
import { logAdminAction } from '@/lib/auditLog'
import { recordFollowUp } from '@/lib/followUps'
import { createAdminClient } from '@/lib/supabase/admin'
import { loadTutorDocSummaries } from '@/lib/tutorDocSummaries'
import { loadPipeContacts, pipeDocsOf, refreshPipelineRow, type PipelineRowUpdate } from '@/lib/tutorPipeline'
import { loadOnboardingSplit } from '@/lib/onboardingSettings'
import { followStageOf, NOT_INTERESTED_FIRST, planPipelineRecord } from '@/lib/callRecordCore'
import {
  followState,
  isFollowStage,
  pipeProgress,
  pipeTemplateKey,
  STAGE_LABEL,
  type CallAttempt,
  type FollowStage,
  type PipeKind,
  type PipeStage,
} from '@/lib/tutorPipelineCore'

const BUSY = 'This is not working right now. Please try again in a few minutes.'

type Fail = { ok: false; status: number; error: string }

type FollowFacts = {
  ok: true
  stage: PipeStage
  notInterested: boolean
  nextNumber: number | null
  nextKind: ReturnType<typeof followState>['nextKind'] | null
}

/**
 * The tutor's stage worked out again on the server — with the tutor's OWN
 * onboarding split (PR-49: splitForTutor via followStageOf, exactly as the
 * People card), never the Owner's global split alone.
 */
async function loadFollowFacts(memberId: string): Promise<FollowFacts | Fail> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: BUSY }
  const split = await loadOnboardingSplit()
  const [{ data: prof }, { data: tp }, { data: ni }, docs, contacts] = await Promise.all([
    admin.from('profiles').select('role, profile_completion, cnic_number, created_at').eq('id', memberId).maybeSingle(),
    admin.from('tutor_profiles').select('verified_fee_paid_at').eq('id', memberId).maybeSingle(),
    admin.from('follow_up_dismissals').select('id').eq('member_id', memberId).is('undone_at', null).limit(1),
    loadTutorDocSummaries([memberId], split),
    loadPipeContacts([memberId]),
  ])
  if (prof?.role !== 'tutor') return { ok: false, status: 404, error: 'That tutor was not found.' }
  const stage = followStageOf({
    docs: pipeDocsOf(docs.get(memberId)),
    feePaid: !!tp?.verified_fee_paid_at,
    completion: Number(prof?.profile_completion ?? 0) || 0,
    split,
    signedUpAt: (prof?.created_at as string | null) ?? null,
    cnicNumber: !!String(prof?.cnic_number ?? '').trim(),
  })
  const f = isFollowStage(stage) ? followState(stage, contacts.get(memberId) ?? [], Date.now()) : null
  return { ok: true, stage, notInterested: (ni ?? []).length > 0, nextNumber: f?.nextNumber ?? null, nextKind: f?.nextKind ?? null }
}

/** The tutor's current followed-up stage (refused when Not interested or in a
 *  stage with no follow-up) — the PR-48 follow-up email's check. */
export async function currentFollowStage(
  memberId: string,
): Promise<{ ok: true; stage: FollowStage; nextNumber: number; nextKind: ReturnType<typeof followState>['nextKind'] } | Fail> {
  const f = await loadFollowFacts(memberId)
  if (!f.ok) return f
  if (f.notInterested) return { ok: false, status: 409, error: NOT_INTERESTED_FIRST }
  if (!isFollowStage(f.stage) || f.nextNumber == null || f.nextKind == null) {
    return { ok: false, status: 409, error: `This tutor is now in “${STAGE_LABEL[f.stage]}”, which has no follow-up. Refresh the page.` }
  }
  return { ok: true, stage: f.stage, nextNumber: f.nextNumber, nextKind: f.nextKind }
}

/**
 * Log one follow-up. `expectStage` = the stage the screen showed (a stale
 * screen is refused — except for a call, PR-49). `strict` = the pipeline card:
 * only the kind that is due (a call and a Team inbox message always count).
 * The member page and the Team inbox are not strict — any contact there is the
 * next follow-up. A call is never refused over the stage, documents, plan or
 * document period (lib/callRecordCore planPipelineRecord): in a followed-up
 * stage it is that stage's follow-up, otherwise a plain call (number null).
 */
export async function recordPipelineFollowUp(a: {
  memberId: string
  kind: PipeKind
  actor: AdminActor
  expectStage?: FollowStage | null
  strict: boolean
  /** PR-51: a call's optional remarks (already checked — lib/callRemarksCore). */
  remarks?: string | null
}): Promise<{ ok: true; id: string; number: number | null; stage: PipeStage; moved: PipelineRowUpdate | null } | Fail> {
  const cur = await loadFollowFacts(a.memberId)
  if (!cur.ok) return cur
  const plan = planPipelineRecord({
    kind: a.kind,
    stage: cur.stage,
    notInterested: cur.notInterested,
    expectStage: a.expectStage,
    strict: a.strict,
    nextKind: cur.nextKind,
    nextNumber: cur.nextNumber,
  })
  if (plan.kind === 'refuse') return { ok: false, status: plan.status, error: plan.error }
  const res =
    plan.kind === 'stage'
      ? await recordFollowUp({
          memberId: a.memberId,
          channel: a.kind === 'call' ? 'call' : a.kind === 'inbox' || a.kind === 'email' ? 'email' : a.kind === 'claim' ? 'claim' : 'whatsapp',
          templateKey: pipeTemplateKey(plan.stage, a.kind),
          source: 'unpaid',
          reason: plan.stage,
          progress: pipeProgress(plan.stage),
          actor: a.actor,
          remarks: a.kind === 'call' ? (a.remarks ?? null) : null,
        })
      : await recordFollowUp({ memberId: a.memberId, channel: 'call', templateKey: null, source: 'unpaid', actor: a.actor, remarks: a.remarks ?? null })
  if (!res.ok) return res
  const moved = await refreshPipelineRow(a.memberId)
  return { ok: true, id: res.id, number: plan.kind === 'stage' ? cur.nextNumber : null, stage: cur.stage, moved }
}

/** A Team inbox message to a tutor in a followed-up stage is a follow-up.
 *  Best effort: never blocks or fails the send. */
export async function recordInboxFollowUp(memberId: string, actor: AdminActor, kind: 'inbox' | 'whatsapp' = 'inbox'): Promise<void> {
  try {
    // Refused quietly when they are not a tutor, not due a follow-up stage, or Not interested.
    await recordPipelineFollowUp({ memberId, kind, actor, strict: false })
  } catch {
    /* the message is sent either way */
  }
}

/** "No answer" or "Wrong number" — logged as an attempt only (owner, 15 Nov 2026). */
export async function recordCallAttempt(
  memberId: string,
  outcome: CallAttempt,
  actor: AdminActor,
  /** PR-51: optional remarks (already checked), kept in the row's note — never in Audit. */
  remarks: string | null = null,
): Promise<{ ok: true; moved: PipelineRowUpdate | null } | Fail> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: BUSY }
  const { data: prof } = await admin.from('profiles').select('role').eq('id', memberId).maybeSingle()
  if (prof?.role !== 'tutor') return { ok: false, status: 404, error: 'That tutor was not found.' }
  const { data: row, error } = await admin
    .from('tutor_contact_logs')
    .insert({
      tutor_id: memberId,
      outcome,
      note: remarks,
      staff_id: actor.id,
      staff_email: actor.email ?? null,
    })
    .select('id')
    .single()
  if (error || !row) return { ok: false, status: 500, error: 'That did not save. Please try again.' }
  await logAdminAction({
    actorId: actor.id,
    actorRole: actor.adminRole,
    actorEmail: actor.email ?? null,
    action: 'member.call_attempt',
    targetType: 'profile',
    targetId: memberId,
    // PR-51: the row id lets the timeline show the remarks (never the words here).
    detail: { outcome, contactLogId: row.id as string, ...(remarks ? { remarks: true } : {}) },
  })
  const moved = await refreshPipelineRow(memberId)
  return { ok: true, moved }
}
