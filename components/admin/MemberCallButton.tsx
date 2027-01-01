'use client'

// The one staff "Call" button — PR-51 (owner, 1 Jan 2027). Used on People cards
// (tutors in every stage, parents), Overview cards and the admin member page.
//
// PART B — phone or computer:
//   • a PHONE (touch, no hover, a mobile browser — lib/callRemarksCore
//     canDialHere) keeps the tel: link: the dialler opens, and the outcome
//     question ("Reached them?") is waiting when staff come back;
//   • anything else — and whenever we are not sure — never follows tel: (that
//     is Chrome's "Open Pick an app?" prompt). Call opens the same pop-up with
//     the FULL number (the member page's logged "Show": member.contact_reveal,
//     same route, same permissions), a Copy button and "Dial this number from
//     your phone", then the outcome buttons.
// PART A — the outcome, with optional Remarks (≤ 300, no phone / CNIC / email):
//   Yes, talked  → a follow-up (tutors: PR-49 rules; parents: a parent follow-up)
//                  with the same 10-second Undo;
//   No answer    → an attempt only;
//   Wrong number → an attempt, then (tutors) the offer "Not interested · Wrong number".
// Saved by /api/admin/people/call. Escape or the backdrop closes the pop-up
// without logging anything.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { Copy, Phone } from 'lucide-react'

import { adminFetch } from '@/components/admin/adminFetch'
import { useAdminReadOnly } from '@/components/admin/ReadOnly'
import { followUpLeaves, notInterestedLeaves, usePipelineMove, type Moved } from '@/components/admin/PipelineMoves'
import { useConfirm } from '@/components/ui/ConfirmDialog'
import { useToast } from '@/components/ui/Toast'
import { UNDO_MS } from '@/lib/tutorFollowUpTabsCore'
import { CALL_OUTCOME_LABEL, REMARKS_MAX, canDialHere, remarksProblem, type CallOutcome } from '@/lib/callRemarksCore'
import type { FollowStage } from '@/lib/tutorPipelineCore'

function dialSnapshot(): boolean {
  try {
    const mm = (q: string) => window.matchMedia?.(q).matches === true
    const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } }
    return canDialHere({ coarse: mm('(pointer: coarse)'), hoverNone: mm('(hover: none)'), ua: nav.userAgent, uaMobile: nav.userAgentData?.mobile ?? null })
  } catch {
    return false
  }
}
const noSubscribe = () => () => {}

/** Can this browser dial? The server render (and anything unsure) is the
 *  computer version — never a tel: link. */
export function useCanDial(): boolean {
  return useSyncExternalStore(noSubscribe, dialSnapshot, () => false)
}

type Saved = { id?: string | null; number?: number | null; role?: 'tutor' | 'parent'; suggestNotInterested?: boolean; moved?: Moved; error?: string }

export default function MemberCallButton({
  memberId,
  telHref,
  btnClass,
  stage = null,
  log = true,
  size = 13,
}: {
  memberId: string
  /** tel:+92… — null = no number (nothing is drawn). */
  telHref: string | null
  btnClass: string
  /** A tutor card's followed-up stage (never a reason to refuse a call — PR-49). */
  stage?: FollowStage | null
  /** false: this viewer may not log calls — the pop-up only shows the number. */
  log?: boolean
  size?: number
}) {
  const canDial = useCanDial()
  // A view-only viewer (the Partner) never logs a call; the route refuses anyway.
  const readOnly = useAdminReadOnly()
  const logs = log && !readOnly
  const [open, setOpen] = useState<null | 'phone' | 'computer'>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])
  if (!telHref) return null
  const cls = `${btnClass} border border-gray-200 bg-white text-slate-700 hover:border-tm-navy`
  const label = (
    <>
      <Phone aria-hidden size={size} /> Call
    </>
  )
  return (
    <>
      {canDial ? (
        <a
          href={telHref}
          data-pipe-call=""
          data-call-mode="phone"
          onClick={() => {
            if (!logs) return
            // Ask once the dialler has had a moment to open — on a phone the
            // page is hidden meanwhile, and the question waits for staff.
            if (timer.current) clearTimeout(timer.current)
            timer.current = setTimeout(() => setOpen('phone'), 700)
          }}
          className={cls}
        >
          {label}
        </a>
      ) : (
        <button type="button" data-pipe-call="" data-call-mode="computer" onClick={() => setOpen('computer')} className={cls}>
          {label}
        </button>
      )}
      {open && <CallDialog memberId={memberId} mode={open} stage={stage} log={logs} onClose={() => setOpen(null)} />}
    </>
  )
}

function CallDialog({
  memberId,
  mode,
  stage,
  log,
  onClose,
}: {
  memberId: string
  mode: 'phone' | 'computer'
  stage: FollowStage | null
  log: boolean
  onClose: () => void
}) {
  const router = useRouter()
  const toast = useToast()
  const confirm = useConfirm()
  const move = usePipelineMove()
  const [busy, setBusy] = useState(false)
  const [remarks, setRemarks] = useState('')
  const [number, setNumber] = useState<{ value: string | null; error: string | null; loading: boolean }>({ value: null, error: null, loading: mode === 'computer' })
  const first = useRef<HTMLButtonElement>(null)
  const problem = remarksProblem(remarks)

  useEffect(() => {
    if (mode !== 'computer') return
    let live = true
    // The member page's "Show": the server writes Audit (member.contact_reveal) first.
    void adminFetch<{ value?: string; error?: string }>('/api/admin/members/reveal-contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memberId, field: 'phone' }),
    }).then(({ ok, data }) => {
      if (!live) return
      setNumber(ok && data?.value ? { value: data.value, error: null, loading: false } : { value: null, error: data?.error ?? 'The number could not be shown.', loading: false })
    })
    return () => {
      live = false
    }
  }, [memberId, mode])

  useEffect(() => {
    first.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const post = <T,>(body: Record<string, unknown>) =>
    adminFetch<T & { error?: string }>('/api/admin/people/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

  const undo = async (id: string) => {
    move.begin(memberId, false)
    const { ok, data } = await post<{ moved?: Moved }>({ action: 'undo', id })
    if (!ok) {
      move.fail(memberId)
      return void toast.error(data?.error ?? 'Could not undo that.')
    }
    move.done(memberId, data?.moved)
    toast.success('Undone.')
    router.refresh()
  }

  const save = async (outcome: CallOutcome) => {
    if (busy || problem) return
    setBusy(true)
    // A tutor card in a follow-up chip leaves it at once on "Yes" (back if the save fails).
    move.begin(memberId, outcome === 'yes' && !!stage && followUpLeaves(move.view))
    const { ok, data } = await post<Saved>({ action: 'record', memberId, outcome, remarks: remarks.trim() || null, stage })
    setBusy(false)
    if (!ok) {
      move.fail(memberId)
      return void toast.error(data?.error ?? 'That did not save. Please try again.')
    }
    onClose()
    move.done(memberId, data?.moved)
    router.refresh()
    if (outcome === 'yes' && data?.id) {
      const id = data.id
      const line = data.number ? `Follow-up ${data.number} logged (Call)` : 'Call logged'
      return void toast.success(line, { label: 'Undo', onClick: () => void undo(id), ms: UNDO_MS })
    }
    if (outcome === 'no_answer') {
      return void toast.success(data?.role === 'tutor' && stage ? 'No answer logged. They stay in Not followed up, due again tomorrow.' : 'No answer logged.')
    }
    toast.success('Wrong number logged.')
    if (!data?.suggestNotInterested) return
    const yes = await confirm({
      title: 'Mark as Not interested?',
      body: 'Reason: Wrong number. They leave the follow-up lists; you can undo it from the card menu.',
      confirmLabel: 'Mark Not interested',
      cancelLabel: 'Not now',
    })
    if (!yes) return
    move.begin(memberId, notInterestedLeaves(move.view))
    const r = await adminFetch<{ error?: string; moved?: Moved }>('/api/admin/follow-ups/not-interested', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memberId, reason: 'wrong_number' }),
    })
    if (!r.ok) {
      move.fail(memberId)
      return void toast.error(r.data?.error ?? 'That did not save. Please try again.')
    }
    move.done(memberId, r.data?.moved)
    toast.success('Marked Not interested · Wrong number.')
    router.refresh()
  }

  const copy = async () => {
    if (!number.value) return
    try {
      await navigator.clipboard.writeText(number.value.replace(/\s+/g, ''))
      toast.success('Number copied.')
    } catch {
      toast.error('Could not copy. Select the number and copy it.')
    }
  }

  if (typeof document === 'undefined') return null
  const title = mode === 'computer' ? 'Call' : 'Reached them?'
  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-tm-black/40 p-4 sm:items-center" onClick={onClose} data-pipe-ask="" data-call-dialog={mode}>
      <div role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
        {mode === 'computer' && (
          <div className="space-y-2" data-call-number="">
            <p className="text-sm font-black text-tm-navy">Call</p>
            {number.loading ? (
              <p className="text-xs text-gray-600">Loading the number…</p>
            ) : number.value ? (
              <div className="flex items-center gap-2">
                <span className="select-all font-mono text-lg font-black text-tm-black">{number.value}</span>
                <button
                  ref={first}
                  type="button"
                  onClick={() => void copy()}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-gray-200 px-3 text-xs font-bold text-tm-navy hover:border-tm-navy"
                >
                  <Copy aria-hidden size={13} /> Copy
                </button>
              </div>
            ) : (
              <p className="text-xs font-bold text-tm-red">{number.error}</p>
            )}
            <p className="text-xs text-gray-600">Dial this number from your phone.</p>
          </div>
        )}
        {log && (
          <>
            <p className="text-sm font-black text-tm-navy">Reached them?</p>
            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-slate-700">Remarks (optional)</span>
              <textarea
                value={remarks}
                onChange={(e) => setRemarks(e.target.value.slice(0, REMARKS_MAX))}
                maxLength={REMARKS_MAX}
                rows={2}
                data-call-remarks=""
                className="w-full rounded-xl border border-gray-300 px-3 py-2 text-xs text-slate-800 focus:border-tm-navy focus:outline-none"
              />
              <span className="flex justify-between gap-2 text-[10px] text-gray-600">
                <span className={problem ? 'font-bold text-tm-red' : ''} role={problem ? 'alert' : undefined}>
                  {problem ?? ''}
                </span>
                <span>
                  {remarks.length}/{REMARKS_MAX}
                </span>
              </span>
            </label>
            <div className="flex flex-col gap-2">
              {(['yes', 'no_answer', 'wrong_number'] as const).map((o, i) => (
                <button
                  key={o}
                  ref={i === 0 && mode === 'phone' ? first : undefined}
                  type="button"
                  disabled={busy || !!problem}
                  onClick={() => void save(o)}
                  data-call-outcome={o}
                  className={`min-h-[44px] rounded-xl px-3 text-xs font-bold disabled:opacity-50 ${
                    o === 'yes' ? 'bg-tm-green-deep text-white hover:bg-tm-green-deep-hover' : 'border border-gray-200 text-slate-700 hover:border-tm-navy'
                  }`}
                >
                  {CALL_OUTCOME_LABEL[o]}
                </button>
              ))}
            </div>
          </>
        )}
        <button type="button" onClick={onClose} className="min-h-[44px] w-full rounded-xl px-3 text-xs font-bold text-slate-700 hover:underline">
          {log ? 'Cancel' : 'Close'}
        </button>
      </div>
    </div>,
    document.body,
  )
}
