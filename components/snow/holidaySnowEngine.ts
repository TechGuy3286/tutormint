// PR-41 Part A: the snowfall itself — its OWN chunk, fetched only after the
// page has loaded, the browser is idle, it is the season, the page is one that
// snows and the Owner's switch is On (components/snow/HolidaySnowGate.tsx). Never
// in a page's first JavaScript; the server HTML never carries it.
//
// ~28 small white flakes with a faint blue-grey edge (so they show on white),
// semi-transparent, falling slowly with a slight sway. One fixed layer with
// pointer-events: none, under card buttons, the sticky bars, the Messages
// dock, the header and every dialog (z-index 5). Moved with transform only, at most 30 frames
// a second, and stopped while the tab is hidden.
//
// PR-50: the New Year fireworks share this layer and this one animation loop
// (nothing doubles): a soft burst of 20–30 tiny sparks about every 4–5 s in the
// upper half, faded out within ~1.5 s, in gold / mint / brand red / white,
// semi-transparent. Sparks are a fixed pool of spans moved with transform and
// opacity only; between bursts nothing is written. The snow is unchanged.
// The gate hands over the Owner's switches and the path; the fireworks' own
// rules (end date, the screens they skip) are decided here, in the lazy chunk,
// so none of them is in a page's first JavaScript. Moving to a screen without
// fireworks switches them off in place; with nothing to show, the loop stops.
// Past the fireworks' end date no new burst starts.

import { SNOW_FLAKES, SNOW_FPS, SNOW_Z_INDEX, flakeX, makeFlake, stepFlake, type Flake } from '@/lib/holidaySnowCore'
import {
  SPARKS_MAX,
  SPARK_LIFE_S,
  fireworksMayRun,
  isFireworksTime,
  makeBurst,
  nextBurstIn,
  sparkOpacity,
  sparkPos,
  type Spark,
} from '@/lib/holidayFireworksCore'

export type SeasonalModes = { snow: boolean; fireworks: boolean }
/** The Owner's switches as /api/seasonal answered, and the current path. */
export type SeasonalInput = SeasonalModes & { pathname: string }
export type SnowHandle = { stop: () => void; set: (input: SeasonalInput) => void }

/** What this screen shows: the snow as switched; the fireworks as switched,
 *  before their end date and not on a screen they skip. */
export function seasonalModes(input: SeasonalInput, nowMs: number): SeasonalModes {
  return {
    snow: input.snow,
    fireworks: input.fireworks && fireworksMayRun({ pathname: input.pathname, nowMs, reducedMotion: false, saveData: false }),
  }
}

export function startSeasonal(input: SeasonalInput, doc: Document = document): SnowHandle {
  const win = doc.defaultView!
  let modes = seasonalModes(input, Date.now())
  const layer = doc.createElement('div')
  layer.setAttribute('aria-hidden', 'true')
  layer.setAttribute('data-holiday-snow', '')
  Object.assign(layer.style, {
    position: 'fixed',
    inset: '0',
    overflow: 'hidden',
    pointerEvents: 'none',
    zIndex: String(SNOW_Z_INDEX),
    contain: 'strict',
  } as Partial<CSSStyleDeclaration>)

  let w = win.innerWidth
  let h = win.innerHeight
  const rand = Math.random

  // ---- snow (PR-41, unchanged) ----
  let flakes: Flake[] = Array.from({ length: SNOW_FLAKES }, () => makeFlake(rand, w, h))
  const els = flakes.map((f) => {
    const el = doc.createElement('span')
    Object.assign(el.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      width: `${f.size}px`,
      height: `${f.size}px`,
      borderRadius: '50%',
      // White, soft, with a faint slate edge so a flake still shows on white.
      background: 'rgb(255 255 255 / 0.95)',
      boxShadow: '0 0 2px 0.5px rgb(100 116 139 / 0.45)',
      opacity: String(f.opacity),
      willChange: 'transform',
    } as Partial<CSSStyleDeclaration>)
    layer.appendChild(el)
    return el
  })

  // ---- fireworks (PR-50): a pool of spark spans, made only when needed ----
  let sparkEls: HTMLSpanElement[] = []
  let sparks: Spark[] = []
  let burstLive = false
  let untilBurst = 1.5 + rand() * 1.5
  const makeSparkPool = () => {
    if (sparkEls.length) return
    sparkEls = Array.from({ length: SPARKS_MAX }, () => {
      const el = doc.createElement('span')
      Object.assign(el.style, {
        position: 'absolute',
        left: '0',
        top: '0',
        width: '3px',
        height: '3px',
        borderRadius: '50%',
        opacity: '0',
        willChange: 'transform, opacity',
      } as Partial<CSSStyleDeclaration>)
      layer.appendChild(el)
      return el
    })
  }
  const hideSparks = () => {
    for (const el of sparkEls) el.style.opacity = '0'
    sparks = []
    burstLive = false
  }
  const startBurst = () => {
    sparks = makeBurst(rand, w, h)
    for (let i = 0; i < sparkEls.length; i++) {
      const el = sparkEls[i]
      const s = sparks[i]
      if (!s) {
        el.style.opacity = '0'
        continue
      }
      el.style.width = `${s.size.toFixed(1)}px`
      el.style.height = `${s.size.toFixed(1)}px`
      el.style.background = s.colour
      // White sparks get the snow's faint slate edge so they show on white.
      el.style.boxShadow = s.colour === 'rgb(255 255 255)' ? '0 0 2px 0.5px rgb(100 116 139 / 0.45)' : `0 0 3px 0.5px ${s.colour}`
    }
    burstLive = true
  }
  const stepFireworks = (dt: number) => {
    if (!burstLive) {
      untilBurst -= dt
      if (untilBurst > 0) return
      untilBurst = nextBurstIn(rand)
      if (!isFireworksTime(Date.now())) return
      startBurst()
    }
    let alive = false
    for (let i = 0; i < sparks.length; i++) {
      const s = sparks[i]
      s.age += dt
      const o = sparkOpacity(s.age)
      if (s.age < SPARK_LIFE_S) alive = true
      const p = sparkPos(s)
      const el = sparkEls[i]
      el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`
      el.style.opacity = o.toFixed(3)
    }
    if (!alive) hideSparks()
  }

  const applyModes = () => {
    for (const el of els) el.style.display = modes.snow ? '' : 'none'
    if (modes.fireworks) makeSparkPool()
    else hideSparks()
  }
  applyModes()
  doc.body.appendChild(layer)

  const frameMs = 1000 / SNOW_FPS
  let raf = 0
  let last = 0
  let t = 0
  const draw = () => {
    if (!modes.snow) return
    for (let i = 0; i < flakes.length; i++) {
      els[i].style.transform = `translate3d(${flakeX(flakes[i], t).toFixed(1)}px, ${flakes[i].y.toFixed(1)}px, 0)`
    }
  }
  const tick = (now: number) => {
    raf = win.requestAnimationFrame(tick)
    if (last && now - last < frameMs - 1) return
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0
    last = now
    t += dt
    if (modes.snow) {
      for (let i = 0; i < flakes.length; i++) {
        const next = stepFlake(flakes[i], dt, w, h, rand)
        if (next.y < flakes[i].y) {
          // A new flake at the top: its own size and softness.
          els[i].style.width = `${next.size}px`
          els[i].style.height = `${next.size}px`
          els[i].style.opacity = String(next.opacity)
        }
        flakes[i] = next
      }
    }
    draw()
    if (modes.fireworks) stepFireworks(dt)
  }
  const run = () => {
    if (raf || doc.hidden || (!modes.snow && !modes.fireworks)) return
    last = 0
    raf = win.requestAnimationFrame(tick)
  }
  const pause = () => {
    if (raf) win.cancelAnimationFrame(raf)
    raf = 0
  }
  const onVisibility = () => (doc.hidden ? pause() : run())
  const onResize = () => {
    const nw = win.innerWidth
    const nh = win.innerHeight
    if (nw !== w) flakes = flakes.map((f) => ({ ...f, x: (f.x / w) * nw }))
    w = nw
    h = nh
  }
  doc.addEventListener('visibilitychange', onVisibility)
  win.addEventListener('resize', onResize, { passive: true })
  draw()
  run()

  return {
    stop: () => {
      pause()
      doc.removeEventListener('visibilitychange', onVisibility)
      win.removeEventListener('resize', onResize)
      layer.remove()
    },
    set: (input: SeasonalInput) => {
      const next = seasonalModes(input, Date.now())
      if (next.snow === modes.snow && next.fireworks === modes.fireworks) return
      modes = next
      applyModes()
      draw()
      if (!modes.snow && !modes.fireworks) pause()
      else run()
    },
  }
}

/** The PR-41 entry: snow only. */
export function startSnow(doc: Document = document): SnowHandle {
  return startSeasonal({ snow: true, fireworks: false, pathname: doc.location?.pathname ?? '/' }, doc)
}
