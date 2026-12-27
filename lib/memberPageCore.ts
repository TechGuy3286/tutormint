// lib/memberPageCore.ts
//
// The admin member page's top section in plain words (owner, 20 Oct 2026).
// PURE — unit-tested by scripts/test-admin-cleanup.ts.

import { DOC_KIND_TONE, type DocSummaryKind } from '@/lib/tutorDocSummaryCore'
import { NOT_VERIFIED_LABEL, type NotVerifiedReason } from '@/lib/badgeRule'
import type { PipeStage } from '@/lib/tutorPipelineCore'

// ── Documents: the same words and colours as the Documents row on tutor cards.

export const DOC_KIND_WORD: Record<DocSummaryKind, string> = {
  approved: 'Approved',
  waiting: 'Waiting for approval',
  partial: 'Partly approved',
  rejected: 'Rejected',
  // PR-25: the CNIC (tutor) / both items (parent) not uploaded.
  none: 'Missing',
  // PR-36: no After-fee document uploaded (CNIC photos set to After fee).
  not_needed: 'Not needed',
}

/** PR-23: an erased member's documents read "Erased" — never a status of a file that no longer exists. */
export const ERASED_DOC_WORD = 'Erased'

export function documentsFact(kind: DocSummaryKind, opts: { erased?: boolean } = {}): { text: string; tone: string } {
  if (opts.erased) return { text: ERASED_DOC_WORD, tone: 'text-gray-600' }
  return { text: DOC_KIND_WORD[kind], tone: DOC_KIND_TONE[kind] }
}

type ItemStatus = { status: 'none' | 'pending' | 'approved' | 'rejected'; hasUpload: boolean }

/** A parent's two items (CNIC, typed address) → one combined kind, with the
 *  tutor card's precedence: Rejected, Waiting, Partly approved, Not uploaded. */
export function parentDocKind(items: ItemStatus[]): DocSummaryKind {
  const state = (s: ItemStatus) =>
    s.status === 'rejected' ? 'rejected' : s.status === 'approved' ? 'approved' : s.status === 'pending' && s.hasUpload ? 'waiting' : 'none'
  const st = items.map(state)
  if (st.includes('rejected')) return 'rejected'
  if (st.includes('waiting')) return 'waiting'
  if (st.length > 0 && st.every((s) => s === 'approved')) return 'approved'
  if (st.includes('approved')) return 'partial'
  return 'none'
}

// ── Video: one line ─────────────────────────────────────────────────────

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)

/** "None", or "Uploaded · Private" / "Approved · Public". */
export function videoFact(status: string | null | undefined, visibility: string | null | undefined): string {
  const s = (status ?? '').trim().toLowerCase()
  if (!s || s === 'none') return 'None'
  return `${cap(s)} · ${cap((visibility ?? 'private').trim().toLowerCase() || 'private')}`
}

// ── Tutor status, with why it is pending ────────────────────────────────

/**
 * The Tutor status line. PR-36 (owner, 27 Dec 2026): it reads the SAME rules
 * as the public site — never the CNIC photos on their own:
 *   `verified` (the public Verified badge, lib/badgeRule via
 *   lib/tutorDocSummaryCore adminTutorVerified)            → "Verified"
 *   fee paid, no badge → "Pending: <why>" (lib/badgeRule notVerifiedReason —
 *                         CNIC waiting / rejected, photo rejected, Before-fee
 *                         steps missing)
 *   fee not paid → the People stage, which follows the Owner's Tutor
 *                  onboarding settings (lib/tutorPipelineCore pipelineStage):
 *                  "Approved, fee pending", or "Pending: fee not paid · …"
 *                  with the Before-fee documents missing / waiting / rejected.
 * tutor_profiles.verification_status stays 'pending' after the fee and the
 * documents are done (only the video review sets 'verified').
 */
export function tutorStatusFact(
  status: string | null | undefined,
  f: { feePaid: boolean; verified: boolean; notVerified: NotVerifiedReason | null; stage: PipeStage; missing: readonly string[] },
): string {
  const s = (status ?? '').trim().toLowerCase()
  if (!s) return '—'
  if (s !== 'pending') return cap(s)
  if (f.verified) return 'Verified'
  if (f.feePaid) return `Pending: ${NOT_VERIFIED_LABEL[f.notVerified ?? 'steps_missing']}`
  if (f.stage === 'approved') return APPROVED_FEE_PENDING
  const why = ['fee not paid']
  if (f.stage === 'rejected') why.push('documents rejected')
  else if (f.stage === 'missing') why.push(f.missing.length ? `${f.missing.join(', ')} missing` : 'documents missing')
  else if (f.stage === 'waiting') why.push('documents waiting')
  return `Pending: ${why.join(' · ')}`
}

/** The People stage's own words (lib/tutorPipelineCore STAGE_LABEL.approved). */
export const APPROVED_FEE_PENDING = 'Approved, fee pending'

// ── Empty boxes on one grey line ────────────────────────────────────────

export type MemberBox = 'jobs' | 'applications' | 'payments' | 'subscriptions' | 'reportsAbout' | 'reportsBy' | 'penalties' | 'flags'

const BOX_WORD: Record<MemberBox, string> = {
  jobs: 'jobs',
  applications: 'applications',
  payments: 'payments',
  subscriptions: 'subscriptions',
  reportsAbout: 'reports about them',
  reportsBy: 'reports they filed',
  penalties: 'penalties',
  flags: 'flags',
}

const ORDER: MemberBox[] = ['jobs', 'applications', 'payments', 'subscriptions', 'reportsAbout', 'reportsBy', 'penalties', 'flags']

/** "No jobs, applications, subscriptions, reports, penalties or flags." — or
 *  null when every box has something. Both report boxes empty read "reports". */
export function emptySectionsLine(empty: MemberBox[]): string | null {
  const set = new Set(empty)
  const words: string[] = []
  for (const b of ORDER) {
    if (!set.has(b)) continue
    if (b === 'reportsAbout' && set.has('reportsBy')) {
      words.push('reports')
      continue
    }
    if (b === 'reportsBy' && set.has('reportsAbout')) continue
    words.push(BOX_WORD[b])
  }
  if (words.length === 0) return null
  if (words.length === 1) return `No ${words[0]}.`
  return `No ${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}.`
}
