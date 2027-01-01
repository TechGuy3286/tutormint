'use client'

// PR-41 Part A (owner, 28 Dec 2026): decides, in the browser and only after the
// page has loaded and gone idle, whether the holiday snowfall starts. Renders
// nothing, so the server HTML (and every cached page) is unchanged. On a screen
// that never snows, for prefers-reduced-motion or Save-Data it does nothing
// more — no download. Otherwise it fetches the effects' own chunk
// (holidaySnowEngine). Follows client navigation: leaving for an excluded
// screen stops it.
//
// PR-50: the New Year fireworks ride the same gate and chunk (one layer, one
// animation loop); their own rules (end date, extra screens) live in the chunk.
//
// PR-51 (Seasonal themes): the gate now serves every theme. What is on comes
// from the theme stylesheet already applied to the page (/api/seasonal/theme,
// in the root <head>): `--tm-fx` lists the active theme's effects (snow,
// fireworks, sparkle, bunting) — no theme, or none → no request, no download.
// It also keeps <html data-tm-season-off> right on client navigation (the head
// script sets it on a full load), before paint. The Owner's preview
// (<html data-tm-preview>, set from the preview cookie) asks an Owner-only
// route once; anyone else's cookie is cleared and the preview ends. The
// preview's bar and greeting come in their own lazy chunk.

import { useEffect, useLayoutEffect } from 'react'
import { usePathname } from 'next/navigation'
import { PREVIEW_ATTR, PREVIEW_COOKIE, SEASON_OFF_ATTR, seasonExcludedPath } from '@/lib/seasonScreensCore'

type Answer = { snow: boolean; fireworks: boolean; sparkle: boolean; bunting: boolean }
type Handle = { stop: () => void; set: (m: Answer & { pathname: string }) => void }
let handle: Handle | null = null
let starting = false
let answer: Answer | null = null
let previewAsked = false

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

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

/** The effects the stylesheet names for this page ('none' / nothing → null). */
function fxOf(list: string): Answer | null {
  const v = list.trim().split(/\s+/)
  const a = { snow: v.includes('snow'), fireworks: v.includes('fireworks'), sparkle: v.includes('sparkle'), bunting: v.includes('bunting') }
  return a.snow || a.fireworks || a.sparkle || a.bunting ? a : null
}

/** prefers-reduced-motion or Save-Data: no effects at all. */
function quiet(): boolean {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean } }
  return (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false) || !!nav.connection?.saveData
}

function start(yes: Answer) {
  answer = yes
  if (handle || starting) return
  starting = true
  void import('./holidaySnowEngine')
    .then(({ startSeasonal }) => {
      // The visitor may have moved on while the chunk loaded.
      if (!handle && !seasonExcludedPath(location.pathname)) handle = startSeasonal({ ...yes, pathname: location.pathname })
    })
    .catch(() => {})
    .finally(() => {
      starting = false
    })
}

export default function HolidaySnowGate() {
  const pathname = usePathname()
  // Before paint on every navigation: no theme on an excluded screen.
  useIsoLayoutEffect(() => {
    const root = document.documentElement
    root.toggleAttribute(SEASON_OFF_ATTR, seasonExcludedPath(pathname))
    // Leaving the site's pages (e.g. for /admin): no theme there either.
    return () => root.setAttribute(SEASON_OFF_ATTR, '')
  }, [pathname])

  // The Owner's preview: its bar, greeting and effects (Owner-only route), once.
  useEffect(() => {
    const root = document.documentElement
    if (previewAsked || !root.hasAttribute(PREVIEW_ATTR)) return
    return whenIdle(() => {
      if (previewAsked) return
      previewAsked = true
      void fetch('/api/admin/settings/seasonal-themes/preview', { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : null))
        .then(async (p: { fx?: string[]; css?: string; label?: string } | null) => {
          if (!p) {
            // Not the Owner (or an old cookie): no preview, ever.
            document.cookie = `${PREVIEW_COOKIE}=; path=/; max-age=0`
            root.removeAttribute(PREVIEW_ATTR)
            return
          }
          ;(await import('./seasonalPreview')).showPreview(p)
          const yes = fxOf((p.fx ?? []).join(' '))
          if (yes && !quiet() && !seasonExcludedPath(location.pathname)) start(yes)
        })
        .catch(() => {})
    })
  }, [])

  // The live theme's effects, as the stylesheet names them.
  useEffect(() => {
    const root = document.documentElement
    if (quiet() || seasonExcludedPath(pathname)) {
      handle?.stop()
      handle = null
      return
    }
    if (handle && answer) {
      handle.set({ ...answer, pathname: location.pathname })
      return
    }
    if (handle || starting || root.hasAttribute(PREVIEW_ATTR)) return
    return whenIdle(() => {
      if (root.hasAttribute(PREVIEW_ATTR)) return
      const yes = fxOf(getComputedStyle(root).getPropertyValue('--tm-fx'))
      if (yes) start(yes)
    })
  }, [pathname])
  return null
}
