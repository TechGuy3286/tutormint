// lib/tuitionVoice.ts — PR-27 Part B.2 (owner, 2 Dec 2026). Server only.
//
// Re-voices the open school/academy tuitions whose AI-written description
// speaks as a parent ("our child", "my son"…): the DESCRIPTION only is
// rewritten as the institution ("We are hiring a STEM Teacher for Grade 3–5 at
// Step School…"); titles, numbers and every other field stay. Staff-typed text
// (not an AI fill and not the generator's opening) is left and counted.
//
// The AI never receives a phone number: a description with anything
// number-shaped left (lib/postRedactCore `hasNumberLeft`) is skipped and
// counted. Every change is one audit row (`job.description_revoiced`, no text in
// it), rebuilds the tuition's page and queues the Indexing API update.

import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import { complete, isConfigured } from '@/lib/ai/anthropic'
import { hasNumberLeft } from '@/lib/postRedactCore'
import { pageAll } from '@/lib/pageAll'
import { logAdminAction } from '@/lib/auditLog'
import { queueIndexingUpdate } from '@/lib/googleIndexing'
import {
  REVOICE_SYSTEM,
  hasParentVoice,
  institutionName,
  isAiWritten,
  isInstitutionPost,
  revoicePrompt,
  revoiceProblem,
  revoiceProblemUnnamed,
  unnamedSchoolCandidate,
} from '@/lib/tuitionVoiceCore'
import { tuitionMode } from '@/lib/tuitionModeCore'

type JobRow = { id: string; ref_id: string | null; title: string | null; description: string | null; teaching_mode: string | null; city: string | null; public_slug: string | null }

/** 'named' = PR-27 (posts naming the school); 'unnamed' = PR-28 Part F (teacher
 *  posts with no school name, in a school Mode only). */
export type RevoiceScope = 'named' | 'unnamed'

export type RevoiceReport = {
  scope: RevoiceScope
  open: number
  schoolPosts: number
  withSchoolName: number
  parentVoice: number
  /** PR-28: teacher posts with no school name in parent voice whose Mode is
   *  Home / Online / Home or Online — left unchanged. */
  homeOrOnlineLeft: number
  aiWritten: number
  staffWrittenLeft: string[]
  numberSkipped: string[]
  rewritten: { ref: string | null; description?: string }[]
  failed: { ref: string | null; reason: string }[]
  applied: boolean
}

async function revoiceOne(job: JobRow, school: string, scope: RevoiceScope = 'named'): Promise<{ text: string } | { reason: string }> {
  const before = job.description ?? ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await complete({
      system: REVOICE_SYSTEM,
      prompt: revoicePrompt({ jobType: job.teaching_mode ?? '', school, description: before }),
      maxTokens: 700,
      effort: 'low',
    })
    if (!r.ok) return { reason: 'ai unavailable' }
    const start = r.text.indexOf('{')
    const end = r.text.lastIndexOf('}')
    let text = ''
    try {
      text = String((JSON.parse(r.text.slice(start, end + 1)) as { description?: unknown }).description ?? '').trim()
    } catch {
      text = ''
    }
    const problem = scope === 'unnamed' ? revoiceProblemUnnamed(before, text) : revoiceProblem(before, text)
    if (!problem) return { text }
    if (attempt === 1) return { reason: problem }
  }
  return { reason: 'failed' }
}

/** Dry run (apply = false) returns the proposed text; apply writes it. */
export async function revoiceSchoolTuitions(opts: { apply: boolean; limit?: number; scope?: RevoiceScope }): Promise<RevoiceReport> {
  const scope: RevoiceScope = opts.scope ?? 'named'
  const admin = createAdminClient()
  if (!admin) throw new Error('no service-role client')
  if (!isConfigured()) throw new Error('AI is not configured')

  const jobs = await pageAll<JobRow>((from, to) =>
    admin
      .from('jobs')
      .select('id, ref_id, title, description, teaching_mode, city, public_slug')
      .eq('status', 'open')
      .order('id')
      .range(from, to),
  )
  const school = jobs.filter((j) => isInstitutionPost({ jobType: j.teaching_mode, title: j.title, city: j.city }))
  const named = school.filter((j) => institutionName({ jobType: j.teaching_mode, title: j.title, city: j.city }))
  const v = (j: JobRow) => ({ jobType: j.teaching_mode, title: j.title, city: j.city })
  const unnamedVoice = school.filter((j) => !institutionName(v(j)) && hasParentVoice(j.description))
  const bad =
    scope === 'named'
      ? named.filter((j) => hasParentVoice(j.description))
      : school.filter((j) => unnamedSchoolCandidate({ ...v(j), description: j.description, mode: tuitionMode(v(j)) }))

  const sources = new Map<string, 'ai' | 'manual'>()
  if (bad.length) {
    const { data } = await admin.from('tuition_post_sources').select('job_id, source').in('job_id', bad.map((j) => j.id))
    for (const s of data ?? []) sources.set(s.job_id as string, s.source as 'ai' | 'manual')
  }

  const report: RevoiceReport = {
    scope,
    open: jobs.length,
    schoolPosts: school.length,
    withSchoolName: named.length,
    parentVoice: scope === 'named' ? bad.length : unnamedVoice.length,
    homeOrOnlineLeft: scope === 'named' ? 0 : unnamedVoice.length - bad.length,
    aiWritten: 0,
    staffWrittenLeft: [],
    numberSkipped: [],
    rewritten: [],
    failed: [],
    applied: opts.apply,
  }

  let ownerId: string | null = null
  if (opts.apply) {
    const { data } = await admin.from('profiles').select('id').eq('role', 'admin').eq('admin_role', 'owner').limit(1).maybeSingle()
    ownerId = (data?.id as string | undefined) ?? null
    if (!ownerId) throw new Error('no Owner account found for the audit row')
  }

  const todo = bad.slice(0, opts.limit ?? bad.length)
  for (const job of todo) {
    if (!isAiWritten(job.description, sources.get(job.id) ?? null)) {
      report.staffWrittenLeft.push(job.ref_id ?? job.id)
      continue
    }
    report.aiWritten++
    if (hasNumberLeft(job.description ?? '')) {
      report.numberSkipped.push(job.ref_id ?? job.id)
      continue
    }
    const name = scope === 'named' ? (institutionName({ jobType: job.teaching_mode, title: job.title, city: job.city }) as string) : ''
    const out = await revoiceOne(job, name, scope)
    if ('reason' in out) {
      report.failed.push({ ref: job.ref_id, reason: out.reason })
      continue
    }
    if (!opts.apply) {
      report.rewritten.push({ ref: job.ref_id, description: out.text })
      continue
    }
    // Only if the text is still the one read (nobody edited it meanwhile).
    const { data: upd, error } = await admin
      .from('jobs')
      .update({ description: out.text })
      .eq('id', job.id)
      .eq('description', job.description ?? '')
      .select('id')
    if (error || !upd?.length) {
      report.failed.push({ ref: job.ref_id, reason: error ? 'write failed' : 'changed meanwhile' })
      continue
    }
    report.rewritten.push({ ref: job.ref_id })
    await logAdminAction({
      actorId: ownerId as string,
      actorRole: 'owner',
      action: 'job.description_revoiced',
      targetType: 'job',
      targetId: job.id,
      detail: { source: scope === 'named' ? 'pr27_school_voice' : 'pr28_school_voice_unnamed', ref: job.ref_id },
    })
    // Rebuilds the tuition's cached page and queues URL_UPDATED (an edit).
    queueIndexingUpdate({ public_slug: job.public_slug, city: job.city })
  }
  return report
}
