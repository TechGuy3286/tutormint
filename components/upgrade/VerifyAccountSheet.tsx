'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { BadgeCheck } from 'lucide-react'
import { afterFeeReturnPath, payChoiceHref } from '@/lib/returnTo'
import { intentReturnPath, takeVerifyIntent, VERIFY_NOW, VERIFY_SHEET_TEXT, type VerifyIntent } from '@/lib/verifyIntent'
import { OPEN_PAYMENT_PAGE, VERIFY_OPEN_TIMEOUT_MS } from '@/lib/overlayRouteCore'

// PR-42 "Apply first, verify at the moment of action": an unpaid tutor who taps
// Apply or View number (dashboard, Browse, a tuition page) or the "Not verified
// yet" chip gets this — one line and "Verify now" to the payment-choice page.
// No amount here (the payment-choice page is the only screen with the fee).
// The tuition is remembered across the payment (payments.return_to).

/** Tell the server one step of the verify funnel (unpaid tutors only; counts in Insights). */
export function trackVerifySheet(step: 'shown' | 'verify_now', intent: VerifyIntent['action'] | 'badge'): void {
  try {
    void fetch('/api/track/verify-sheet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ step, intent }),
      keepalive: true,
    }).catch(() => {})
  } catch {
    /* tracking never blocks the tutor */
  }
}

export default function VerifyAccountSheet({ onClose, source = null }: { onClose: () => void; source?: 'badge' | null }) {
  const router = useRouter()
  const [starting, setStarting] = useState(false)
  // Read once, when the sheet opens.
  const intent = useRef<VerifyIntent | null>(undefined as unknown as VerifyIntent | null)
  if (intent.current === (undefined as unknown)) intent.current = takeVerifyIntent()
  useEffect(() => {
    trackVerifySheet('shown', source ?? intent.current?.action ?? 'apply')
  }, [source])

  // PR-44: "Opening…" never sticks. The sheet closes by itself when the route
  // changes (UpgradeProvider); if the payment page has not opened after 5 s the
  // button resets and a plain link opens it with a full page load.
  const [slowHref, setSlowHref] = useState<string | null>(null)
  const timer = useRef<number | null>(null)
  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current)
  }, [])

  const start = () => {
    setStarting(true)
    setSlowHref(null)
    trackVerifySheet('verify_now', source ?? intent.current?.action ?? 'apply')
    // The payment page, with the tuition remembered (PR-42).
    const here = intent.current ? intentReturnPath(intent.current) : window.location.pathname + window.location.search
    const href = payChoiceHref('verified', afterFeeReturnPath(here, 'paid') ? here : null)
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      setStarting(false)
      setSlowHref(href)
    }, VERIFY_OPEN_TIMEOUT_MS)
    router.push(href)
  }

  return (
    <div className="mt-3 space-y-4" data-verify-sheet="">
      <p className="flex items-start gap-2 rounded-xl bg-tm-tint-green p-3 text-sm font-bold leading-snug text-tm-green-deep">
        <BadgeCheck aria-hidden size={18} className="mt-0.5 shrink-0" />
        {VERIFY_SHEET_TEXT}
      </p>
      <div className="flex flex-col gap-2 sm:flex-row-reverse">
        <button
          type="button"
          onClick={start}
          disabled={starting}
          className="flex min-h-[48px] flex-1 items-center justify-center rounded-xl bg-tm-green-deep px-4 text-sm font-black text-white hover:bg-tm-green-deep-hover disabled:opacity-60"
        >
          {starting ? 'Opening…' : VERIFY_NOW}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="flex min-h-[48px] flex-1 items-center justify-center rounded-xl border border-gray-200 px-4 text-sm font-bold text-slate-700"
        >
          Not now
        </button>
      </div>
      {slowHref && (
        <p className="text-center text-sm">
          <a href={slowHref} data-open-payment-page="" className="inline-flex min-h-[44px] items-center font-bold text-tm-navy underline">
            {OPEN_PAYMENT_PAGE}
          </a>
        </p>
      )}
    </div>
  )
}
