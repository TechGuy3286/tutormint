'use client'

import { useEffect, useState, type ComponentType } from 'react'
import { usePathname } from 'next/navigation'
import type { DeckData } from '@/lib/tuitionDeckCore'
import { overlayAllowed, overlayStillOnPage } from '@/lib/overlayRouteCore'

// PR-43 Part A: asks for the tuition deck once the dashboard has loaded
// and the browser is idle, and only then fetches the deck's own code (a
// separate chunk). Mounted on the tutor dashboard only — never on a public
// page, so public pages and the phone JavaScript budget are unchanged. The
// server decides whether the deck opens — once per visit since PR-45
// (lib/tuitionDeckCore deckVisitKey; after sign-in or 30 quiet minutes).
//
// PR-44: the deck belongs to the page it opened on — a route change (e.g.
// "Verify now" → /pay/choose) closes it — and it never asks, loads or shows on
// a payment page, a payment result page or the CNIC upload page.

type DeckProps = { deck: DeckData; onClose: () => void }

export default function TuitionDeckLoader() {
  const pathname = usePathname()
  const [deck, setDeck] = useState<DeckData | null>(null)
  const [seenPath, setSeenPath] = useState(pathname)
  const [Deck, setDeckComponent] = useState<ComponentType<DeckProps> | null>(null)
  const allowed = overlayAllowed(pathname)

  useEffect(() => {
    if (!allowed) return
    let gone = false
    const go = async () => {
      try {
        const res = await fetch('/api/tutor/deck', { cache: 'no-store' })
        if (!res.ok) return
        const json = (await res.json()) as { show?: boolean; deck?: DeckData }
        if (gone || !json.show || !json.deck) return
        const mod = await import('@/components/tutor/deck/TuitionDeck')
        if (gone) return
        setDeckComponent(() => mod.default)
        setDeck(json.deck)
      } catch {
        /* the deck is a bonus — the dashboard works without it */
      }
    }
    // requestIdleCallback where the browser has it (not every Safari does).
    const idle = 'requestIdleCallback' in window
    const id = idle ? window.requestIdleCallback(() => void go(), { timeout: 2000 }) : window.setTimeout(() => void go(), 600)
    return () => {
      gone = true
      if (idle) window.cancelIdleCallback(id)
      else window.clearTimeout(id)
    }
    // Asked once per page; a later route change only closes it (below).
  }, [allowed])

  // Route changed → the deck is gone (adjusted while rendering, no stale frame).
  if (!overlayStillOnPage(seenPath, pathname)) {
    setSeenPath(pathname)
    if (deck) setDeck(null)
  }

  if (!deck || !Deck || !allowed) return null
  return <Deck deck={deck} onClose={() => setDeck(null)} />
}
