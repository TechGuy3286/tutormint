'use client'

// PR-41 Part A (owner, 28 Dec 2026): decides, in the browser and only after the
// page has loaded and gone idle, whether the holiday snowfall starts. Renders
// nothing, so the server HTML (and every cached page) is unchanged. Outside
// the season, on a screen that never snows, for prefers-reduced-motion or
// Save-Data it does nothing more — no request, no download. Otherwise it asks
// /api/seasonal (the Owner's switch, CDN-cached) and only when that says yes
// fetches the snow's own chunk (holidaySnowEngine). Follows client navigation:
// leaving for a screen that never snows stops it.
//
// PR-50: the New Year fireworks ride the same gate, request and chunk (one
// layer, one animation loop). Their dates sit inside the snow season and every
// screen without snow is without fireworks too (scripts/test-pr50.ts), so this
// gate keeps the snow's browser check; the fireworks' own rules (end date,
// extra screens) live in the lazy chunk, which is handed the path on every
// navigation — nothing of the fireworks is in a page's first JavaScript.

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { snowMayRun } from '@/lib/holidaySnowCore'

type Answer = { snow: boolean; fireworks: boolean }
type Handle = { stop: () => void; set: (m: Answer & { pathname: string }) => void }
let handle: Handle | null = null
let starting = false
let allowed: Promise<Answer> | null = null
let answer: Answer | null = null

function whenIdle(fn: () => void): () => void {
  let cancelled = false
  let idleId = 0
  const go = () => {
    if (cancelled) return
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }
    if (w.requestIdleCallback) idleId = w.requestIdleCallback(() => !cancelled && fn(), { timeout: 4000 })
    else idleId = window.setTimeout(() => !cancelled && fn(), 1500)
  }
  if (document.readyState === 'complete') go()
  else window.addEventListener('load', go, { once: true })
  return () => {
    cancelled = true
    window.removeEventListener('load', go)
    const w = window as Window & { cancelIdleCallback?: (id: number) => void }
    if (w.cancelIdleCallback) w.cancelIdleCallback(idleId)
    else window.clearTimeout(idleId)
  }
}

export default function HolidaySnowGate() {
  const pathname = usePathname()
  useEffect(() => {
    const nav = navigator as Navigator & { connection?: { saveData?: boolean } }
    const may = snowMayRun({
      pathname,
      nowMs: Date.now(),
      reducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
      saveData: !!nav.connection?.saveData,
    })
    if (!may) {
      handle?.stop()
      handle = null
      return
    }
    if (handle && answer) {
      handle.set({ ...answer, pathname: location.pathname })
      return
    }
    if (handle || starting) return
    return whenIdle(() => {
      if (handle || starting) return
      starting = true
      allowed ??= fetch('/api/seasonal')
        .then((r) => (r.ok ? r.json() : {}))
        .then((j: { snow?: boolean; fireworks?: boolean }) => ({ snow: j.snow === true, fireworks: j.fireworks === true }))
        .catch(() => ({ snow: false, fireworks: false }))
      void allowed
        .then(async (yes) => {
          answer = yes
          if ((!yes.snow && !yes.fireworks) || handle) return
          const { startSeasonal } = await import('./holidaySnowEngine')
          // The visitor may have moved on while the chunk loaded.
          if (!handle && snowMayRun({ pathname: location.pathname, nowMs: Date.now(), reducedMotion: false, saveData: false }))
            handle = startSeasonal({ ...yes, pathname: location.pathname })
        })
        .catch(() => {})
        .finally(() => {
          starting = false
        })
    })
  }, [pathname])
  return null
}
