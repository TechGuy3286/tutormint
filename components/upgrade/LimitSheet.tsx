'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check } from 'lucide-react'
import type { Gate } from '@/lib/gate'
import { intentReturnPath, takeVerifyIntent, type VerifyIntent } from '@/lib/verifyIntent'
import { limitPlansHref } from '@/lib/limitSheetCore'
import { VERIFY_OPEN_TIMEOUT_MS } from '@/lib/overlayRouteCore'
import { COMING_SOON_LABEL, upgradeBlocked } from '@/lib/upgradesPausedCore'

// PR-46: the application LIMIT sheet's body (UpgradeSheet draws the large
// headline). Basic → "See Premium", Premium → "See Featured", each to
// Membership Plans with that plan highlighted, remembering the tuition the
// tutor tapped (lib/verifyIntent, the PR-42 return flow) so after the upgrade
// is paid and approved they land back on it and it continues by itself.
// Featured at its limit: no button, only Close. No amount anywhere.

/** One step of the "Limit reached" funnel (Insights). Never blocks the tutor. */
export function trackLimitSheet(step: 'shown' | 'see_plans', tier: string): void {
  try {
    void fetch('/api/track/limit-sheet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ step, tier }),
      keepalive: true,
    }).catch(() => {})
  } catch {
    /* tracking never blocks the tutor */
  }
}

export default function LimitSheet({ gate, onClose }: { gate: Gate; onClose: () => void }) {
  const limit = gate.limit!
  const router = useRouter()
  const [starting, setStarting] = useState(false)
  const [slowHref, setSlowHref] = useState<string | null>(null)
  const timer = useRef<number | null>(null)
  // The tuition the tap came from, read once when the sheet opens.
  const intent = useRef<VerifyIntent | null>(undefined as unknown as VerifyIntent | null)
  if (intent.current === (undefined as unknown)) intent.current = takeVerifyIntent()

  useEffect(() => {
    trackLimitSheet('shown', limit.tier)
  }, [limit.tier])
  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current)
  }, [])

  const paused = !!limit.offerCode && upgradeBlocked(limit.offerCode)

  const start = () => {
    if (!limit.offerCode) return
    setStarting(true)
    setSlowHref(null)
    trackLimitSheet('see_plans', limit.tier)
    const back = intent.current ? intentReturnPath(intent.current) : null
    const href = limitPlansHref(limit.offerCode, back)
    if (timer.current) window.clearTimeout(timer.current)
    // PR-44 rule: "Opening…" never sticks — after 5 s a plain link opens it.
    timer.current = window.setTimeout(() => {
      setStarting(false)
      setSlowHref(href)
    }, VERIFY_OPEN_TIMEOUT_MS)
    router.push(href)
  }

  return (
    <div className="mt-3 space-y-4" data-limit-sheet="" data-limit-tier={limit.tier}>
      <p className="text-sm font-bold leading-snug text-tm-navy">{gate.body}</p>

      {limit.benefits.length > 0 && (
        <ul className="space-y-1.5 rounded-xl bg-tm-tint-navy p-3 text-xs" data-limit-benefits="">
          {limit.benefits.map((b) => (
            <li key={b} className="flex items-start gap-1.5 text-tm-navy">
              <Check size={14} className="mt-px shrink-0 text-tm-green-deep" aria-hidden="true" />
              <span>{b}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-col gap-2 sm:flex-row-reverse">
        {limit.offerCode && paused && (
          <button
            type="button"
            disabled
            aria-disabled="true"
            className="flex min-h-[48px] flex-1 cursor-not-allowed items-center justify-center rounded-xl bg-gray-200 px-4 text-sm font-bold text-slate-700"
          >
            {COMING_SOON_LABEL}
          </button>
        )}
        {limit.offerCode && !paused && (
          <button
            type="button"
            onClick={start}
            disabled={starting}
            className="flex min-h-[48px] flex-1 items-center justify-center rounded-xl bg-tm-red px-4 text-sm font-black text-white hover:bg-tm-red-hover disabled:opacity-60"
          >
            {starting ? 'Opening…' : gate.ctaLabel}
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className="flex min-h-[48px] flex-1 items-center justify-center rounded-xl border border-gray-200 px-4 text-sm font-bold text-slate-700"
        >
          {limit.offerCode ? 'Not now' : 'Close'}
        </button>
      </div>
      {slowHref && (
        <p className="text-center text-sm">
          <a href={slowHref} data-open-plans-page="" className="inline-flex min-h-[44px] items-center font-bold text-tm-navy underline">
            Open Membership Plans
          </a>
        </p>
      )}
    </div>
  )
}
