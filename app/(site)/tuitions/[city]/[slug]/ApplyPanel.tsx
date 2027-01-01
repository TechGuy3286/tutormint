'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Search } from 'lucide-react'

import AuthGateModal, { clearDraft } from '@/components/AuthGateModal'
import { APPLY_READY_PARAM, PAID_PARAM, RECEIPT_PARAM } from '@/lib/returnTo'
import { postGated } from '@/lib/gatedFetch'
import { REVEAL_PARAM, setVerifyIntent } from '@/lib/verifyIntent'
import { useUpgradeSheet } from '@/components/upgrade/UpgradeProvider'
import ApplyReasonLine from '@/components/ApplyReasonLine'
import type { ApplyBlock } from '@/lib/applyBlock'

// Apply, from a tuition's own page.
//
// The same call and the same gate as the card's button -- /api/applications
// re-checks listed, blocked, open, already-applied and quota regardless of
// what rendered here, and a refusal caused by a plan opens the upgrade sheet
// rather than printing a price on a page nobody asked to see a price on.
//
// A guest sees the button and gets the sign-in modal, with the job kept as a
// draft so they land back on it. That is the "feels free" rule: nobody is
// asked to sign in until they reach for a transactional action.

export default function ApplyPanel({
  jobId,
  title,
  signedIn,
  applied,
  underReview = false,
  genderBlockedNotice = null,
  city = null,
  applyBlock = null,
  feeReceiptPending = false,
}: {
  jobId: string
  title: string
  signedIn: boolean
  applied: boolean
  /** Paused while a report is checked — Apply is disabled with a plain message. */
  underReview?: boolean
  /**
   * Set when the viewer is a tutor whose gender does not match this tuition's
   * preference: the sentence to show instead of the Apply button. The server
   * enforces the same rule (a disabled button is not a rule); this is the UI
   * side of it, with a way onward so it is never a dead end.
   */
  genderBlockedNotice?: string | null
  /** The job's city, to point "find similar tuitions" at the right board. */
  city?: string | null
  /** Why Apply is inactive for this viewer (owner, 5 Oct 2026). */
  applyBlock?: ApplyBlock | null
  /** A signed-in tutor's Verification Fee bank-transfer receipt is with staff
   *  (owner, 15 Oct 2026): applying unlocks once it is approved. */
  feeReceiptPending?: boolean
}) {
  const upgradeSheet = useUpgradeSheet()
  const [gateOpen, setGateOpen] = useState(false)
  const [state, setState] = useState<'idle' | 'sending' | 'done'>(
    applied || applyBlock?.kind === 'applied' ? 'done' : 'idle',
  )
  const [notice, setNotice] = useState<string | null>(null)
  const [appliedNow, setAppliedNow] = useState<string | null>(null)
  // Back from sign-up / sign-in with ?apply=1 (owner, 15 Oct 2026): the Apply
  // button is brought into view and focused, with one line saying it is ready.
  // Nothing is sent until the tutor taps it — applying uses the plan's allowance.
  const [ready, setReady] = useState(false)
  // Back from paying the Verification Fee (owner, 15 Oct 2026): ?paid=1 after a
  // PayPro payment, ?receipt=1 after a bank-transfer receipt was sent.
  const [arrived, setArrived] = useState<'paid' | 'receipt' | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const autoApplyRef = useRef(false)
  const applyRef = useRef<(() => Promise<void>) | null>(null)
  useEffect(() => {
    if (!signedIn) return
    const params = new URLSearchParams(window.location.search)
    if (params.get(APPLY_READY_PARAM) !== '1') return
    clearDraft('apply')
    const came = params.get(PAID_PARAM) === '1' ? 'paid' : params.get(RECEIPT_PARAM) === '1' ? 'receipt' : null
    // PR-42: back from paying after tapping Apply — the application continues
    // by itself (not when the tap was View number: that one reveals instead).
    const autoApply = came === 'paid' && params.get(REVEAL_PARAM) !== '1'
    // Drop the flags so a reload or a shared link does not repeat this.
    params.delete(APPLY_READY_PARAM)
    params.delete(RECEIPT_PARAM)
    const qs = params.toString()
    window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash)
    // After the first paint: show the line, bring the button into view, focus it.
    const frame = requestAnimationFrame(() => {
      setReady(true)
      setArrived(came)
      const btn = buttonRef.current
      if (btn) {
        btn.scrollIntoView({ block: 'center' })
        btn.focus({ preventScroll: true })
      }
      if (autoApply) autoApplyRef.current = true
    })
    return () => cancelAnimationFrame(frame)
  }, [signedIn])
  const block: ApplyBlock | null =
    state === 'done'
      ? applyBlock?.kind === 'applied'
        ? applyBlock
        : { kind: 'applied', appliedAt: appliedNow }
      : (applyBlock ?? null)

  const apply = async () => {
    if (!signedIn) return setGateOpen(true)
    setState('sending')
    setNotice(null)
    // PR-42: remember this tuition across the payment.
    setVerifyIntent({ path: window.location.pathname + window.location.search, action: 'apply' })
    const r = await postGated('/api/applications', { jobId }, upgradeSheet?.showGate)
    if (r.ok) {
      setVerifyIntent(null) // nothing to come back to
      setState('done')
      setAppliedNow(new Date().toISOString())
      setNotice('Application sent. The parent can see your profile and message you.')
      return
    }
    setNotice(r.gated ? null : r.error)
    setState('idle')
  }
  // The auto-apply below calls the latest apply (kept current after each render).
  useEffect(() => {
    applyRef.current = apply
  })

  // PR-42: the application continues by itself once, right after the payment.
  useEffect(() => {
    if (!ready || !autoApplyRef.current || block || feeReceiptPending || state !== 'idle') return
    autoApplyRef.current = false
    void applyRef.current?.()
  }, [ready, block, feeReceiptPending, state])

  if (underReview) {
    return (
      <p className="rounded-xl bg-tm-tint-gold p-3 text-xs font-bold text-tm-gold-ink">
        This job is under review and is not accepting applications right now.
      </p>
    )
  }

  // Gender preference mismatch. Not a plan problem and not a dead end: the plain
  // reason, then similar tuitions — the same pattern a closed tuition uses.
  if (genderBlockedNotice) {
    const browseHref = city
      ? `/browse/tuitions?city=${encodeURIComponent(city)}`
      : '/browse/tuitions'
    return (
      <div className="space-y-2">
        <p className="rounded-xl bg-tm-tint-navy p-3 text-xs font-semibold text-tm-navy">
          {genderBlockedNotice} You cannot apply to this one, but plenty of other tuitions are open
          to you.
        </p>
        <Link
          href={browseHref}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-tm-black px-5 text-xs font-bold text-white transition-colors hover:bg-slate-700"
        >
          <Search aria-hidden size={14} />
          Find similar tuitions{city ? ` in ${city}` : ''}
        </Link>
      </div>
    )
  }


  return (
    <>
      <div className="space-y-2">
        {feeReceiptPending && state === 'idle' && !block ? (
          <p role="status" className="rounded-xl bg-tm-tint-gold p-3 text-xs font-bold text-tm-gold-ink">
            {arrived === 'receipt' ? 'We have your bank transfer receipt. ' : 'Your bank transfer receipt is with our team. '}
            You can apply as soon as we approve it. We will let you know.
          </p>
        ) : ready && state === 'idle' && !block && (
          <p className="rounded-xl bg-tm-tint-green p-3 text-xs font-bold text-tm-green-deep">
            {arrived === 'paid'
              ? 'You’re ready — tap Apply.'
              : 'You are back on the tuition. Tap Apply to send your application.'}
          </p>
        )}
        <button
          ref={buttonRef}
          type="button"
          onClick={block || feeReceiptPending ? undefined : apply}
          disabled={state !== 'idle' || !!block || feeReceiptPending}
          className="tm-cta inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-tm-red px-5 text-sm font-bold text-white transition-colors hover:bg-tm-red-hover disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-slate-800 sm:w-auto sm:px-8"
        >
          {state === 'done' ? 'Applied' : state === 'sending' ? 'Sending…' : 'Apply for this tuition'}
        </button>
        {/* Why Apply is inactive — one small line, English + Urdu (owner, 5 Oct 2026). */}
        <ApplyReasonLine block={block} />

        {notice && <p className="text-xs font-semibold leading-relaxed text-slate-700">{notice}</p>}

        {state === 'done' && (
          <p className="text-xs text-gray-500">
            Track it on{' '}
            <Link
              href="/tutor/dashboard/applications"
              className="font-bold text-tm-red hover:underline"
            >
              your applications
            </Link>
            .
          </p>
        )}
      </div>

      <AuthGateModal
        open={gateOpen}
        intent="apply"
        draft={{ jobId, title }}
        onClose={() => setGateOpen(false)}
      />
    </>
  )
}

