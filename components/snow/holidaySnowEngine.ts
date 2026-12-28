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

import { SNOW_FLAKES, SNOW_FPS, SNOW_Z_INDEX, flakeX, makeFlake, stepFlake, type Flake } from '@/lib/holidaySnowCore'

export type SnowHandle = { stop: () => void }

export function startSnow(doc: Document = document): SnowHandle {
  const win = doc.defaultView!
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
  doc.body.appendChild(layer)

  const frameMs = 1000 / SNOW_FPS
  let raf = 0
  let last = 0
  let t = 0
  const draw = () => {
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
    draw()
  }
  const run = () => {
    if (raf || doc.hidden) return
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
  }
}
