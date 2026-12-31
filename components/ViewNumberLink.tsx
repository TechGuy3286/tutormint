'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { useUpgradeSheet } from '@/components/upgrade/UpgradeProvider'
import { submitSignal } from '@/lib/submit'
import { goCompleteProfile } from '@/lib/gatedFetch'
import RevealedNumber from '@/components/RevealedNumber'
import { uniqueNumbers } from '@/lib/revealedNumberCore'
import { authHref, PAID_PARAM } from '@/lib/returnTo'
import { REVEAL_PARAM, setVerifyIntent } from '@/lib/verifyIntent'

// The inline "View number" affordance (PR91 Part A/B) that sits after a masked
// tuition sentence — a plain text link, same size as the sentence, not a button.
//
//   * a guest → "Sign up first to view numbers" (English + Urdu) + a sign-up link
//   * a signed-in tutor → the pool reveal: POST /api/contact/reveal { jobId },
//     which spends ONE pool unit (once per tuition) and returns the number(s) and
//     email(s) written in the listing plus the contact field. On a gate it opens
//     the upgrade sheet; on an unfinished profile it routes to onboarding.
//
// It never holds a number until the reveal succeeds server-side.
//
// PR-27 (owner, 2 Dec 2026): it draws the masked teaser itself, so once the
// number is revealed the teaser is REPLACED by the full number (seen live:
// "0339 ••••••• 0339 4027837" — both at once), with Call and WhatsApp beside it.

type RevealedContact = {
  phone: string | null
  whatsapp: string | null
  email: string | null
  textPhones?: string[]
  textEmails?: string[]
}

export default function ViewNumberLink({
  jobId,
  teaser = null,
  signedIn,
  canReveal,
  initialContact = null,
}: {
  jobId: string
  /** The masked number ("0339 •••••••"), shown until the reveal — never with it. */
  teaser?: string | null
  /** Whether a session exists at all. */
  signedIn: boolean
  /** Whether this viewer is a tutor (only a tutor can reveal). */
  canReveal: boolean
  /** PR92 Part A.3: when the viewer already has access, the full contact is
   *  passed in and shown directly — no "View number" link, no spend. */
  initialContact?: RevealedContact | null
}) {
  const pathname = usePathname()
  const upgradeSheet = useUpgradeSheet()
  const [state, setState] = useState<'idle' | 'busy' | 'guest'>('idle')
  const flatten = (c: RevealedContact | null) =>
    c
      ? {
          phones: uniqueNumbers([c.phone, c.whatsapp, ...(c.textPhones ?? [])]),
          emails: Array.from(new Set([c.email, ...(c.textEmails ?? [])].filter((x): x is string => !!x))),
        }
      : null
  const initial = flatten(initialContact)
  const [phones, setPhones] = useState<string[] | null>(initial?.phones ?? null)
  const [emails, setEmails] = useState<string[]>(initial?.emails ?? [])
  const [error, setError] = useState<string | null>(null)

  const reveal = useCallback(async () => {
    if (!signedIn || !canReveal) {
      setState('guest')
      return
    }
    setState('busy')
    setError(null)
    try {
      const res = await fetch('/api/contact/reveal', {
        method: 'POST',
        signal: submitSignal(),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (json.completeProfile) return goCompleteProfile()
        // PR-42: remember this tuition so the tutor comes back to the number after paying.
        // PR-46: the limit sheet remembers it too (back to the number after the upgrade).
        if (json.gate?.kind === 'verify' || json.gate?.limit) setVerifyIntent({ path: window.location.pathname + window.location.search, action: 'number' })
        if (json.gate && upgradeSheet?.showGate) upgradeSheet.showGate(json.gate)
        else setError(json.error ?? 'Could not show the number.')
        setState('idle')
        return
      }
      const c = (json.contact ?? {}) as RevealedContact
      const p = [c.phone, c.whatsapp, ...(c.textPhones ?? [])].filter((x): x is string => !!x)
      const e = [c.email, ...(c.textEmails ?? [])].filter((x): x is string => !!x)
      setPhones(uniqueNumbers(p))
      setEmails(Array.from(new Set(e)))
      setState('idle')
    } catch {
      setError('Could not show the number.')
      setState('idle')
    }
  }, [signedIn, canReveal, jobId, upgradeSheet])

  // PR-42: back from paying the fee after tapping View number (?reveal=1&paid=1):
  // show the number by itself, once.
  const resumed = useRef(false)
  useEffect(() => {
    if (resumed.current || !signedIn || !canReveal || phones) return
    const params = new URLSearchParams(window.location.search)
    if (params.get(REVEAL_PARAM) !== '1' || params.get(PAID_PARAM) !== '1') return
    // Started from a timer, not in the effect body (no state change while the
    // effect runs); the guard is set inside it so a re-run never doubles it.
    const t = window.setTimeout(() => {
      if (resumed.current) return
      resumed.current = true
      params.delete(REVEAL_PARAM)
      const qs = params.toString()
      window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash)
      void reveal()
    }, 0)
    return () => window.clearTimeout(t)
  }, [signedIn, canReveal, phones, reveal])

  if (phones) {
    if (phones.length === 0 && emails.length === 0) return <span className="font-bold text-tm-navy">No number on file</span>
    return (
      <span className="inline-flex flex-col gap-1.5">
        {phones.map((p) => (
          <RevealedNumber key={p} phone={p} />
        ))}
        {emails.map((e) => (
          <a key={e} href={`mailto:${e}`} className="inline-flex min-h-[40px] items-center font-bold text-tm-navy hover:underline">
            {e}
          </a>
        ))}
      </span>
    )
  }

  const masked = teaser ? <span className="tabular-nums">{teaser}</span> : null

  if (state === 'guest') {
    // "Sign up" goes to sign-up (it went to /login), keeping the way back here;
    // the sign-up page links to sign-in with the same return-to (owner, 15 Oct 2026).
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5 text-tm-navy">
        {masked}
        <Link href={authHref('/register', pathname || '/', 'tutor')} className="font-bold text-tm-red hover:underline">
          Sign up first to view numbers
        </Link>
      </span>
    )
  }

  return (
    <>
      {masked}
      <button
        type="button"
        onClick={reveal}
        disabled={state === 'busy'}
        className="inline-flex items-center gap-1 font-bold text-tm-red hover:underline disabled:opacity-50"
      >
        {state === 'busy' && <Loader2 size={12} className="animate-spin" aria-hidden />}
        View number
      </button>
      {error && <span className="ms-1 text-tm-red">{error}</span>}
    </>
  )
}
