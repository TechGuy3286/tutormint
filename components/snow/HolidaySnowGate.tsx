'use client'

// PR-41 Part A (owner, 28 Dec 2026): decides, in the browser and only after the
// page has loaded and gone idle, whether the holiday snowfall starts. Renders
// nothing, so the server HTML (and every cached page) is unchanged. Outside
// the season, on a screen that never snows, for prefers-reduced-motion or
// Save-Data it does nothing more — no request, no download. Otherwise it asks
// /api/seasonal (the Owner's switch, CDN-cached) and only when that says yes
// fetches the snow's own chunk (holidaySnowEngine). Follows client navigation:
// leaving for a screen that never snows stops it.

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { snowMayRun } from '@/lib/holidaySnowCore'

type Handle = { stop: () => void }
let handle: Handle | null = null
let starting = false
let allowed: Promise<boolean> | null = null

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
    if (handle || starting) return
    return whenIdle(() => {
      if (handle || starting) return
      starting = true
      allowed ??= fetch('/api/seasonal')
        .then((r) => (r.ok ? r.json() : { snow: false }))
        .then((j: { snow?: boolean }) => j.snow === true)
        .catch(() => false)
      void allowed
        .then(async (yes) => {
          if (!yes || handle) return
          const { startSnow } = await import('./holidaySnowEngine')
          // The visitor may have moved on while the chunk loaded.
          if (!handle && snowMayRun({ pathname: location.pathname, nowMs: Date.now(), reducedMotion: false, saveData: false })) handle = startSnow()
        })
        .catch(() => {})
        .finally(() => {
          starting = false
        })
    })
  }, [pathname])
  return null
}
