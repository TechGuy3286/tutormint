'use client'

import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { usePathname } from 'next/navigation'
import type { Gate } from '@/lib/gate'
import dynamic from 'next/dynamic'
import { overlayAllowed, overlayStillOnPage } from '@/lib/overlayRouteCore'

// The sheet (and the CNIC window inside it) is only downloaded when a gate
// actually opens — never on a page load (owner, 2 Nov 2026, phone speed).
const UpgradeSheet = dynamic(() => import('./UpgradeSheet'), { ssr: false })

// One sheet for the whole app, opened from anywhere.
//
// Mounted once in the root layout rather than per-component: two of these open
// at once is a stacking bug waiting to happen, and a gated action can be
// triggered from a card, a profile, a thread or a dashboard.
//
// It renders NOTHING until something is gated. There is no hidden markup with a
// price in it sitting in the page waiting to be revealed -- the payload arrives
// with the 403 and is discarded on dismiss.
//
// PR-44: because it lives in the root layout it survives a client navigation —
// "Verify now" used to open /pay/choose UNDER the sheet, stuck on "Opening…".
// The sheet now belongs to the page it was opened on (closed the moment the
// path changes) and is never shown on a payment page, a payment result page or
// the CNIC upload page (lib/overlayRouteCore).

type Ctx = {
  /** Open the sheet for a refusal the server described. */
  showGate: (gate: Gate) => void
  close: () => void
}

const UpgradeContext = createContext<Ctx | null>(null)

export function UpgradeProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const [gate, setGate] = useState<Gate | null>(null)
  const [seenPath, setSeenPath] = useState(pathname)

  // Route changed → the sheet is gone for good (React's "adjust state while
  // rendering": no frame of the old sheet over the new page, and going Back
  // never brings it back).
  if (!overlayStillOnPage(seenPath, pathname)) {
    setSeenPath(pathname)
    if (gate) setGate(null)
  }

  const showGate = useCallback((g: Gate) => setGate(g), [])
  const close = useCallback(() => setGate(null), [])
  // Never on a payment page, a payment result page or the CNIC upload page.
  const visible = !!gate && overlayAllowed(pathname)

  const value = useMemo(() => ({ showGate, close }), [showGate, close])

  return (
    <UpgradeContext.Provider value={value}>
      {children}
      {gate && visible && <UpgradeSheet gate={gate} onClose={close} />}
    </UpgradeContext.Provider>
  )
}

/**
 * Returns null outside the provider rather than throwing.
 *
 * A gated button whose provider is missing should still do its work and report
 * plainly; it should not take the page down with it.
 */
export function useUpgradeSheet(): Ctx | null {
  return useContext(UpgradeContext)
}
