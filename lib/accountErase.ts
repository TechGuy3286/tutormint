// lib/accountErase.ts
//
// Close account and erase personal data (owner, 27 Oct 2026) — the I/O. Rules
// in lib/accountEraseCore.ts. Service role throughout; every caller checks who
// may ask first (the Owner: /api/admin/members/erase; the member themselves,
// after a code to their verified mobile: /api/account/delete).
//
//   scheduleErase()  — a row in account_erasures, due in 7 days (or now; then
//                      it runs at once)
//   cancelErase()    — until it has run
//   runErase()       — the erase itself
//   runDueErasures() — the daily cron
//
// The auth user is SCRUBBED, not deleted (migration 203, erase_auth_user): it
// is ON DELETE CASCADE into payments, applications, follow-ups, tuitions and the
// profile itself — the records the erase must keep.

import { createHash } from 'node:crypto'

import { createAdminClient } from '@/lib/supabase/admin'
import { logAdminAction } from '@/lib/auditLog'
import { deliverEmail } from '@/lib/notify'
import { recipientProblem, isSyntheticAddress } from '@/lib/notify/recipient'
import { loadSupportWhatsApp } from '@/lib/applicationTemplates'
import { deleteVideo, youtubeConfigured } from '@/lib/youtube'
import { revalidateLanding } from '@/lib/landingRevalidate'
import { recordErasedFingerprints } from '@/lib/eraseFingerprint'
import { eraseLeftoversOf, fileExists, listMemberFiles } from '@/lib/eraseCheck'
import {
  ERASE_CONFIRMATION,
  ERASE_STEPS,
  eraseFailedLine,
  isErasedEmail,
  stepsToRun,
  type EraseStep,
  eraseAuditLine,
  eraseDueAt,
  eraseIsDue,
  eraseTargetProblem,
  filesToRemove,
  maskNote,
  normaliseSlug,
  profileErasePatch,
  scrubPaymentRaw,
  tutorErasePatch,
  type EraseMode,
  type StoredFile,
} from '@/lib/accountEraseCore'
import type { AdminRole } from '@/lib/adminAccessCore'

type Admin = NonNullable<ReturnType<typeof createAdminClient>>

export type Erasure = {
  id: string
  member_id: string
  status: 'scheduled' | 'cancelled' | 'done' | 'failed'
  source: 'owner' | 'member'
  requested_by: string | null
  requested_by_name: string | null
  reason: string | null
  identity_check: string | null
  requested_at: string
  due_at: string
  done_at: string | null
  cancelled_at: string | null
  error: string | null
  /** PR-23: the step that failed last (null when none). */
  failed_step: string | null
  summary: Record<string, unknown>
}

const ERASURE_COLS = 'id, member_id, status, source, requested_by, requested_by_name, reason, identity_check, requested_at, due_at, done_at, cancelled_at, error, failed_step, summary'

export function slugHash(slug: string): string {
  return createHash('sha256').update(normaliseSlug(slug)).digest('hex')
}

/** The newest erasure row for a member (any status), or null. */
export async function loadErasure(memberId: string): Promise<Erasure | null> {
  const admin = createAdminClient()
  if (!admin) return null
  const { data } = await admin
    .from('account_erasures')
    .select(ERASURE_COLS)
    .eq('member_id', memberId)
    .order('requested_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return (data as Erasure | null) ?? null
}

/** The scheduled erase of a member, or null. */
export async function loadPendingErasure(memberId: string): Promise<Erasure | null> {
  const e = await loadErasure(memberId)
  return e && e.status === 'scheduled' ? e : null
}

type Requester = { kind: 'owner'; id: string; name: string; role: AdminRole; email: string | null } | { kind: 'member'; id: string }

export type ScheduleResult =
  | { ok: true; erasure: Erasure; ran: boolean; emailed?: boolean; confirmation?: string }
  | { ok: false; status: number; error: string }

export async function scheduleErase(args: {
  memberId: string
  by: Requester
  reason: string
  identityCheck: string
  mode: EraseMode
}): Promise<ScheduleResult> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now. Please try again in a few minutes.' }
  const { data: p } = await admin.from('profiles').select('id, role, admin_role, erased_at').eq('id', args.memberId).maybeSingle()
  const last = await loadErasure(args.memberId)
  const problem = eraseTargetProblem(p as never, { retry: last?.status === 'failed' })
  if (problem) return { ok: false, status: p ? 400 : 404, error: problem }
  const existing = await loadPendingErasure(args.memberId)
  if (existing && args.mode === 'later') return { ok: false, status: 409, error: 'An erase is already scheduled for this account.' }

  const due = eraseDueAt(Date.now(), args.mode).toISOString()
  let erasure: Erasure
  if (!existing && last?.status === 'failed') {
    // PR-23: a failed erase is RESUMED on its own request row — the steps
    // already done are kept (never a second email, never lost file names).
    const { data, error } = await admin
      .from('account_erasures')
      .update({ status: 'scheduled', due_at: due, reason: args.reason.trim() || last.reason, identity_check: args.identityCheck.trim() || last.identity_check })
      .eq('id', last.id)
      .select(ERASURE_COLS)
      .single()
    if (error || !data) return { ok: false, status: 400, error: 'That did not save. Please try again.' }
    erasure = data as Erasure
  } else if (existing) {
    // "Erase now" on an account already scheduled: bring the date forward.
    const { data, error } = await admin
      .from('account_erasures')
      .update({ due_at: due, reason: args.reason.trim(), identity_check: args.identityCheck.trim() })
      .eq('id', existing.id)
      .select(ERASURE_COLS)
      .single()
    if (error || !data) return { ok: false, status: 400, error: 'That did not save. Please try again.' }
    erasure = data as Erasure
  } else {
    const { data, error } = await admin
      .from('account_erasures')
      .insert({
        member_id: args.memberId,
        role: (p as { role: string }).role,
        status: 'scheduled',
        source: args.by.kind,
        requested_by: args.by.id,
        requested_by_name: args.by.kind === 'owner' ? args.by.name : 'The member',
        reason: args.reason.trim(),
        identity_check: args.identityCheck.trim(),
        due_at: due,
      })
      .select(ERASURE_COLS)
      .single()
    if (error || !data) return { ok: false, status: 400, error: 'That did not save. Please try again.' }
    erasure = data as Erasure
  }

  await logAdminAction({
    actorId: args.by.id,
    actorRole: (args.by.kind === 'owner' ? args.by.role : 'member') as AdminRole,
    actorEmail: args.by.kind === 'owner' ? args.by.email : null,
    action: 'member.erase_scheduled',
    targetType: 'profile',
    targetId: args.memberId,
    detail: { mode: args.mode, dueAt: due, source: args.by.kind, reason: args.reason.trim() },
  })

  if (args.mode === 'now') {
    const r = await runErase(erasure)
    if (!r.ok) return { ok: false, status: 500, error: r.error }
    await supersedeOlderFailed(admin, erasure)
    return { ok: true, erasure: { ...erasure, status: 'done' }, ran: true, emailed: r.emailed, confirmation: ERASE_CONFIRMATION }
  }
  // PR-04: out of every work list and count at once (never followed up).
  await (await import('@/lib/tutorPipeline')).setPeopleEraseRequested(args.memberId, erasure.due_at).catch(() => null)
  return { ok: true, erasure, ran: false }
}

export async function cancelErase(args: { memberId: string; by: Requester }): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now. Please try again in a few minutes.' }
  const pending = await loadPendingErasure(args.memberId)
  if (!pending) return { ok: false, status: 404, error: 'There is no scheduled deletion to cancel.' }
  const { error } = await admin
    .from('account_erasures')
    .update({ status: 'cancelled', cancelled_at: new Date().toISOString(), cancelled_by: args.by.id })
    .eq('id', pending.id)
    .eq('status', 'scheduled')
  if (error) return { ok: false, status: 400, error: 'That did not save. Please try again.' }
  await logAdminAction({
    actorId: args.by.id,
    actorRole: (args.by.kind === 'owner' ? args.by.role : 'member') as AdminRole,
    actorEmail: args.by.kind === 'owner' ? args.by.email : null,
    action: 'member.erase_cancelled',
    targetType: 'profile',
    targetId: args.memberId,
    detail: { source: args.by.kind },
  })
  // PR-04: back to their normal stage at once.
  await (await import('@/lib/tutorPipeline')).setPeopleEraseRequested(args.memberId, null).catch(() => null)
  return { ok: true }
}

// ------------------------------------------------------------------ the erase
//
// PR-23 (owner, 29 Nov 2026): ALL OR NOTHING, and resumable. Seen live: a
// tutor's erase stopped at "documents" (the PR-07 CNIC-address row pointed at
// the document — migration 248) after the name was already "Deleted user", so
// the CNIC row, the address read and the sign-in stayed. Now:
//   - the steps run in order (ERASE_STEPS) and each is stamped on
//     account_erasures.steps when it succeeds; a failure stamps failed_step
//     and the next run starts at the first step not done;
//   - every row change is ONE database transaction (erase_member_rows) —
//     nothing half-written;
//   - stored files found before the rows go are kept on the request
//     (account_erasures.files) so a retry still removes them;
//   - the last step re-reads the account (lib/eraseCheck) and fails if
//     anything personal is left. Only then is the erase 'done'.

async function removeFiles(admin: Admin, files: StoredFile[]): Promise<{ removed: number; failed: number }> {
  const byBucket = new Map<string, string[]>()
  for (const f of files) byBucket.set(f.bucket, [...(byBucket.get(f.bucket) ?? []), f.path])
  let removed = 0
  let failed = 0
  for (const [bucket, paths] of byBucket) {
    for (let i = 0; i < paths.length; i += 100) {
      const part = paths.slice(i, i + 100)
      const { data, error } = await admin.storage.from(bucket).remove(part)
      if (error) failed += part.length
      else removed += data?.length ?? 0
    }
  }
  return { removed, failed }
}

const dedupeFiles = (files: StoredFile[]): StoredFile[] => {
  const seen = new Set<string>()
  return files.filter((f) => (seen.has(`${f.bucket}:${f.path}`) ? false : (seen.add(`${f.bucket}:${f.path}`), true)))
}

export type RunResult = { ok: true; emailed: boolean } | { ok: false; error: string; step?: EraseStep }

class StepError extends Error {
  constructor(
    readonly step: EraseStep,
    message: string,
  ) {
    super(message)
  }
}

/**
 * Run (or resume) one erase. `repair`: an erase already marked done is run
 * again to clear leftovers (no email, no new "erased" audit line).
 */
export async function runErase(erasure: Erasure, opts: { repair?: boolean } = {}): Promise<RunResult> {
  const admin = createAdminClient()
  if (!admin) return { ok: false, error: 'service role unavailable' }
  const id = erasure.member_id

  const { data: p } = await admin.from('profiles').select('id, role, admin_role, erased_at, email, avatar_url, city, phone_number, whatsapp, secondary_phone, cnic_number').eq('id', id).maybeSingle()
  const problem = eraseTargetProblem(p as never, { retry: true })
  if (problem) {
    await admin.from('account_erasures').update({ status: 'failed', error: problem }).eq('id', erasure.id)
    return { ok: false, error: problem }
  }
  const prof = p as { role: string; erased_at: string | null; email: string | null; avatar_url: string | null; city: string | null; phone_number: string | null; whatsapp: string | null; secondary_phone: string | null; cnic_number: string | null }

  // The request row as stored now — its steps, files and carried facts.
  const { data: row } = await admin.from('account_erasures').select('steps, files, slug_hashes, city, summary').eq('id', erasure.id).maybeSingle()
  const steps: Record<string, unknown> = { ...((row?.steps as Record<string, unknown> | null) ?? {}) }
  const summary: Record<string, unknown> = { ...((row?.summary as Record<string, unknown> | null) ?? {}) }
  let files: StoredFile[] = ((row?.files as StoredFile[] | null) ?? []).filter((f) => f && f.bucket && f.path)
  // A repair re-runs everything but the email.
  if (opts.repair) for (const s of ERASE_STEPS) if (s !== 'email') delete steps[s]
  // The erase's own clock: the first run's time, kept on a resume.
  const now = (steps.started as string | undefined) ?? new Date().toISOString()
  steps.started = now

  const stamp = async (step: EraseStep, extra: Record<string, unknown> = {}) => {
    steps[step] = new Date().toISOString()
    Object.assign(summary, extra)
    const { error } = await admin.from('account_erasures').update({ steps, summary, failed_step: null }).eq('id', erasure.id)
    if (error) throw new StepError(step, `could not record the step: ${error.message}`)
  }
  const todo = new Set(stepsToRun(steps))
  const email = (prof.email ?? '').trim()

  try {
    // 1 — the confirmation email, BEFORE the address is erased (once only).
    if (todo.has('email')) {
      let emailed = false
      if (!opts.repair && email && !isSyntheticAddress(email) && !recipientProblem(email)) {
        const r = await deliverEmail({ email }, { id: 'account_erased', supportWhatsapp: await loadSupportWhatsApp(admin) }).catch(() => null)
        emailed = !!r?.ok
      }
      await stamp('email', { emailed })
    }

    // 2 — every stored file, the slug hashes (for the 301) and the video id,
    // kept on the request BEFORE any row that names them changes.
    if (todo.has('collect')) {
      const { data: tp } = await admin
        .from('tutor_profiles')
        .select('id, slug, city, video_youtube_id, avatar_url, cover_image_url, cnic_front_url, cnic_back_url, selfie_url, video_intro_url, experience_letter_url')
        .eq('id', id)
        .maybeSingle()
      const t = (tp ?? {}) as Record<string, string | null>
      const [{ data: docs }, { data: pays }, { data: atts }, { data: rot }, { data: pend }] = await Promise.all([
        admin.from('user_documents').select('original_path, preview_path').eq('user_id', id),
        admin.from('payments').select('screenshot_path, refund_proof_path').eq('user_id', id),
        admin.from('messages').select('attachment_path').eq('sender_id', id).not('attachment_path', 'is', null),
        admin.from('avatar_rotations').select('original_url, rotated_url').eq('user_id', id).maybeSingle(),
        admin.from('profiles').select('avatar_pending_url').eq('id', id).maybeSingle(),
      ])
      const found = filesToRemove({
        documents: (docs ?? []) as never,
        receipts: (pays ?? []) as never,
        messageAttachments: (atts ?? []).map((a) => a.attachment_path as string | null),
        publicUrls: [prof.avatar_url, (pend?.avatar_pending_url as string | null) ?? null, t.avatar_url, t.cover_image_url, t.cnic_front_url, t.cnic_back_url, t.selfie_url, t.video_intro_url, t.experience_letter_url, rot?.original_url ?? null, rot?.rotated_url ?? null],
      })
      files = dedupeFiles([...files, ...found, ...(await listMemberFiles(admin, id))])

      const slugs = new Set<string>()
      if (t.slug) slugs.add(t.slug)
      const { data: hist } = await admin.from('slug_history').select('old_slug').eq('tutor_id', id)
      for (const h of hist ?? []) if ((h as { old_slug?: string }).old_slug) slugs.add((h as { old_slug: string }).old_slug)
      const hashes = [...new Set([...(((row?.slug_hashes as string[] | null) ?? [])), ...[...slugs].filter((s) => !s.startsWith('deleted-')).map(slugHash)])]
      const keptCity = (row?.city as string | null) ?? (t.city as string | null) ?? prof.city ?? null
      const youtubeId = (summary.youtubeId as string | undefined) ?? t.video_youtube_id ?? null
      const { error } = await admin.from('account_erasures').update({ files, slug_hashes: hashes, city: keptCity }).eq('id', erasure.id)
      if (error) throw new StepError('collect', error.message)
      await stamp('collect', { youtubeId })
    }

    // 3 — the re-sign-up block (PR-11): keyed fingerprints of every mobile and
    // the CNIC number, BEFORE they are cleared. Every source is read: the
    // profile, the tutor profile, the sign-in phone and a CNIC number read from
    // the photo. Without ERASE_FINGERPRINT_SECRET it is skipped and noted (the
    // erase never fails for it).
    if (todo.has('fingerprints')) {
      const { data: tp } = await admin.from('tutor_profiles').select('phone_number, whatsapp_number').eq('id', id).maybeSingle()
      const { data: au } = await admin.auth.admin.getUserById(id)
      const { data: reads } = await admin.from('user_documents').select('cnic_read_number').eq('user_id', id).eq('kind', 'cnic').not('cnic_read_number', 'is', null)
      const mobiles = [prof.phone_number, prof.whatsapp, prof.secondary_phone, (tp?.phone_number as string | null) ?? null, (tp?.whatsapp_number as string | null) ?? null, au?.user?.phone ?? null]
      const cnics = [prof.cnic_number, ...(reads ?? []).map((r) => r.cnic_read_number as string | null)].filter((v): v is string => !!v)
      let stored = 0
      let note: string | null = null
      for (const cnic of cnics.length ? [...new Set(cnics)] : [null]) {
        const fp = await recordErasedFingerprints(admin, { memberId: id, erasureId: erasure.id, erasedAtIso: now, mobiles: stored === 0 ? mobiles : [], cnic })
        stored += fp.stored
        note = note ?? fp.note
      }
      await stamp('fingerprints', { fingerprints: note ?? (Number(summary.fingerprints ?? 0) || 0) + stored })
    }

    // 4 — every row, in ONE transaction (migration 248).
    if (todo.has('rows')) {
      const texts: Record<string, unknown[]> = { member_notes: [], tutor_contact_logs: [], applications: [], jobs: [], payments: [] }
      const [{ data: notes }, { data: logs }, { data: apps }, { data: jobs }, { data: pays }] = await Promise.all([
        admin.from('member_notes').select('id, body').eq('member_id', id),
        admin.from('tutor_contact_logs').select('id, note').eq('tutor_id', id).not('note', 'is', null),
        admin.from('applications').select('id, message').eq('tutor_id', id).not('message', 'is', null),
        admin.from('jobs').select('id, description').eq('parent_id', id).not('description', 'is', null),
        admin.from('payments').select('id, raw').eq('user_id', id),
      ])
      for (const n of notes ?? []) {
        const v = maskNote(n.body as string)
        if (v !== n.body) texts.member_notes.push({ id: n.id, v })
      }
      for (const l of logs ?? []) {
        const v = maskNote(l.note as string)
        if (v !== l.note) texts.tutor_contact_logs.push({ id: l.id, v })
      }
      for (const a of apps ?? []) {
        const v = maskNote(a.message as string)
        if (v !== a.message) texts.applications.push({ id: a.id, v })
      }
      for (const j of jobs ?? []) {
        const v = maskNote(j.description as string)
        if (v !== j.description) texts.jobs.push({ id: j.id, v })
      }
      for (const y of pays ?? []) texts.payments.push({ id: y.id, raw: scrubPaymentRaw(y.raw ?? {}) })
      await admin.rpc('revoke_user_sessions', { uid: id })
      const { error } = await admin.rpc('erase_member_rows', {
        p_uid: id,
        p_profile: profileErasePatch(id, prof.erased_at ?? now),
        p_tutor: tutorErasePatch(id),
        p_texts: texts,
        p_email: email && !isErasedEmail(email) ? email : null,
      })
      if (error) throw new StepError('rows', error.message)
      await stamp('rows')
    }

    // 5 — the stored files: what was found before, and anything under the
    // member's folders now. Every one must be gone.
    if (todo.has('storage')) {
      const all = dedupeFiles([...files, ...(await listMemberFiles(admin, id))])
      const r = await removeFiles(admin, all)
      const left: StoredFile[] = []
      for (const f of all) if (await fileExists(admin, f)) left.push(f)
      if (left.length > 0 || r.failed > 0) throw new StepError('storage', `${left.length} stored file(s) could not be removed`)
      await stamp('storage', { files: Number(summary.files ?? 0) + r.removed, filesFailed: 0 })
    }

    // 6 — the intro video on YouTube.
    if (todo.has('youtube')) {
      const vid = (summary.youtubeId as string | null | undefined) ?? null
      let youtube: 'none' | 'deleted' = 'none'
      if (vid) {
        if (!youtubeConfigured()) throw new StepError('youtube', 'YouTube is not configured here')
        if (!(await deleteVideo(vid)).ok) throw new StepError('youtube', 'the intro video could not be deleted')
        youtube = 'deleted'
      }
      await stamp('youtube', { youtube, youtubeId: null })
    }

    // 7 — the final check: nothing personal is left anywhere.
    if (todo.has('verify')) {
      const left = await eraseLeftoversOf(admin, id, files)
      if (left.length > 0) throw new StepError('verify', `still held: ${left.join(', ')}`)
      await stamp('verify')
    }
  } catch (e) {
    const step = e instanceof StepError ? e.step : (ERASE_STEPS.find((s) => !steps[s]) ?? 'verify')
    const msg = e instanceof Error ? e.message : 'unknown'
    await admin.from('account_erasures').update({ status: 'failed', failed_step: step, error: `${step}: ${msg}`.slice(0, 300), steps, summary }).eq('id', erasure.id)
    console.error(`[erase] stopped at ${step} for one account`)
    return { ok: false, error: eraseFailedLine(step), step }
  }

  // Done — every step succeeded.
  const doneAt = (steps.verify as string) ?? new Date().toISOString()
  const byName = erasure.source === 'member' ? 'the member' : erasure.requested_by_name || 'Owner'
  const line = eraseAuditLine({ reason: erasure.reason ?? 'Requested by the member', byName, at: now })
  const { error: de } = await admin
    .from('account_erasures')
    .update({ status: 'done', done_at: erasure.done_at ?? doneAt, error: null, failed_step: null, steps, summary: { ...summary, role: prof.role } })
    .eq('id', erasure.id)
  if (de) return { ok: false, error: eraseFailedLine('verify'), step: 'verify' }
  await logAdminAction({
    actorId: erasure.requested_by ?? id,
    actorRole: (erasure.source === 'member' ? 'member' : 'owner') as AdminRole,
    action: opts.repair ? 'member.erase_repaired' : 'member.erase',
    targetType: 'profile',
    targetId: id,
    detail: { line, reason: erasure.reason, identityCheck: erasure.identity_check, source: erasure.source, files: summary.files ?? 0, emailed: summary.emailed ?? false, youtube: summary.youtube ?? 'none', fingerprints: summary.fingerprints ?? 0 },
  })
  try {
    revalidateLanding()
  } catch {
    /* the cached directory catches up on its own */
  }
  // Out of every stored People list at once.
  await (await import('@/lib/tutorPipeline')).setPeopleEraseRequested(id, null).catch(() => null)
  return { ok: true, emailed: summary.emailed === true }
}

/** The daily cron: every scheduled erase whose 7 days are up, and every failed
 *  one (PR-23: resumed from the step that failed). */
export async function runDueErasures(): Promise<{ due: number; done: number; failed: number }> {
  const admin = createAdminClient()
  if (!admin) return { due: 0, done: 0, failed: 0 }
  const { data } = await admin.from('account_erasures').select(ERASURE_COLS).eq('status', 'scheduled').lte('due_at', new Date().toISOString()).limit(50)
  const { data: stuck } = await admin.from('account_erasures').select(ERASURE_COLS).eq('status', 'failed').limit(50)
  let done = 0
  let failed = 0
  const now = Date.now()
  const due = ((data ?? []) as Erasure[]).filter((e) => eraseIsDue({ status: e.status, dueAtMs: new Date(e.due_at).getTime() }, now))
  // One resume per member: the newest failed row (older ones are superseded).
  const resume = latestPerMember((stuck ?? []) as Erasure[]).filter((e) => !due.some((d) => d.member_id === e.member_id))
  for (const e of [...due, ...resume]) {
    const r = await runErase(e)
    if (r.ok) {
      done++
      await supersedeOlderFailed(admin, e)
    } else failed++
  }
  return { due: due.length + resume.length, done, failed }
}

function latestPerMember(rows: Erasure[]): Erasure[] {
  const by = new Map<string, Erasure>()
  for (const r of rows) {
    const cur = by.get(r.member_id)
    if (!cur || r.requested_at > cur.requested_at) by.set(r.member_id, r)
  }
  return [...by.values()]
}

/** Once a member's erase is done, their older failed attempts are marked done
 *  too (they describe the same erase) — so no request reads "failed" forever. */
async function supersedeOlderFailed(admin: Admin, e: Erasure): Promise<void> {
  await admin
    .from('account_erasures')
    .update({ status: 'done', done_at: new Date().toISOString(), error: null, failed_step: null, summary: { supersededBy: e.id } })
    .eq('member_id', e.member_id)
    .eq('status', 'failed')
    .neq('id', e.id)
}

/**
 * PR-23: finish every failed erase, and repair every account already marked
 * erased that still holds something personal. The internal route and the
 * daily cron call it. Counts only.
 */
export async function finishAndRepairErasures(): Promise<{ resumed: number; resumedDone: number; checked: number; withLeftovers: number; repaired: number; stillFailing: number }> {
  const admin = createAdminClient()
  if (!admin) return { resumed: 0, resumedDone: 0, checked: 0, withLeftovers: 0, repaired: 0, stillFailing: 0 }
  const out = { resumed: 0, resumedDone: 0, checked: 0, withLeftovers: 0, repaired: 0, stillFailing: 0 }
  const { data: stuck } = await admin.from('account_erasures').select(ERASURE_COLS).eq('status', 'failed').limit(200)
  for (const e of latestPerMember((stuck ?? []) as Erasure[])) {
    out.resumed++
    const r = await runErase(e)
    if (r.ok) {
      out.resumedDone++
      await supersedeOlderFailed(admin, e)
    } else out.stillFailing++
  }
  const { data: done } = await admin.from('account_erasures').select(ERASURE_COLS).eq('status', 'done').limit(1000)
  const { data: erasedProfiles } = await admin.from('profiles').select('id').not('erased_at', 'is', null).limit(1000)
  const doneBy = new Map(latestPerMember(((done ?? []) as Erasure[]).filter((e) => !(e.summary as { supersededBy?: string } | null)?.supersededBy)).map((e) => [e.member_id, e]))
  for (const p of erasedProfiles ?? []) {
    const memberId = p.id as string
    out.checked++
    const e = doneBy.get(memberId)
    const { data: row } = e ? await admin.from('account_erasures').select('files').eq('id', e.id).maybeSingle() : { data: null }
    const left = await eraseLeftoversOf(admin, memberId, ((row?.files as StoredFile[] | null) ?? [])).catch(() => ['(check failed)'])
    if (left.length === 0) continue
    out.withLeftovers++
    if (!e) {
      out.stillFailing++
      continue
    }
    const r = await runErase(e, { repair: true })
    if (r.ok) out.repaired++
    else out.stillFailing++
  }
  return out
}
