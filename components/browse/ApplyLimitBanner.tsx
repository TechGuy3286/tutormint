'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { AUTH_MARK_ATTR } from '@/lib/headerSessionCore'
import { packagesHref } from '@/lib/upgradePath'
import { LIMIT_BANNER_CTA, LIMIT_BANNER_TEXT, showLimitBanner, type ApplyLimitState } from '@/lib/limitSheetCore'

// PR-46: ONE banner at the top of Browse tuitions and the city tuition pages,
// only for a tutor who has used all their applications (it replaces the grey
// line that sat under every card). Asked in the browser, and only when a
// sign-in cookie exists — the cached HTML is the same for everyone and a
// guest never makes the request. No amount.

export default function ApplyLimitBanner() {
  const [state, setState] = useState<ApplyLimitState | null>(null)
  useEffect(() => {
    if (!document.documentElement.hasAttribute(AUTH_MARK_ATTR)) return
    let live = true
    fetch('/api/viewer/apply-limit', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: ApplyLimitState | null) => {
        if (live) setState(j)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])
  if (!showLimitBanner(state)) return null
  return (
    <section
      data-limit-banner=""
      className="flex flex-col gap-2 rounded-2xl border border-tm-red/20 bg-tm-tint-red p-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="text-sm font-bold text-tm-navy">{LIMIT_BANNER_TEXT}</p>
      <Link
        href={packagesHref('tutor', state!.offerCode)}
        className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-tm-red px-5 text-sm font-bold text-white hover:bg-tm-red-hover"
      >
        {LIMIT_BANNER_CTA}
      </Link>
    </section>
  )
}
