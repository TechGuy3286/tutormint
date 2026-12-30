'use client'

import { useEffect, useState, type ComponentType } from 'react'
import type { DeckData } from '@/lib/tuitionDeckCore'

// PR-43 Part A: asks for today's tuition deck once the dashboard has loaded
// and the browser is idle, and only then fetches the deck's own code (a
// separate chunk). Mounted on the tutor dashboard only — never on a public
// page, so public pages and the phone JavaScript budget are unchanged. The
// server decides whether the deck opens today (lib/tuitionDeckCore).

type DeckProps = { deck: DeckData; onClose: () => void }

export default function TuitionDeckLoader() {
  const [deck, setDeck] = useState<DeckData | null>(null)
  const [Deck, setDeckComponent] = useState<ComponentType<DeckProps> | null>(null)

  useEffect(() => {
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
  }, [])

  if (!deck || !Deck) return null
  return <Deck deck={deck} onClose={() => setDeck(null)} />
}
