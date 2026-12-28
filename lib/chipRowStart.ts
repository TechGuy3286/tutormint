// lib/chipRowStart.ts — PR-41 Part D (owner, 28 Dec 2026).
//
// A sideways-scrolling chip row (the city page's "Female teaching jobs / Online
// tuitions / area" row, the Browse filter pills) must open at its left edge,
// first chip whole, with the page's own left padding. Server HTML already
// starts there; what moved it was the browser itself — a link with a text
// fragment (#:~:text=…, as Google and Chrome's "link to highlight" add),
// a back/forward restore, or a focus scroll — landing the row part-way along
// ("…ching jobs (165)").
//
// keepChipRowsAtStart() puts every [data-chip-row] back at scrollLeft 0 for the
// first few seconds after the page shows (and again on a back/forward restore),
// unless the visitor has touched that row — a tap, a swipe, the wheel or the
// keyboard there make it theirs and it is never moved again. Browser only;
// nothing is read or stored.

/** How long after the page shows a row is held at its start. */
export const HOLD_MS = 4000

export function keepChipRowsAtStart(doc: Document = document): () => void {
  const touched = new WeakSet<Element>()
  const cleanups: (() => void)[] = []
  let until = 0
  const rows = () => Array.from(doc.querySelectorAll<HTMLElement>('[data-chip-row]'))
  const reset = (el: HTMLElement) => {
    if (!touched.has(el) && el.scrollLeft !== 0 && Date.now() < until) el.scrollLeft = 0
  }
  const hold = () => {
    until = Date.now() + HOLD_MS
    for (const el of rows()) reset(el)
  }
  const mark = (e: Event) => {
    const row = (e.target as Element | null)?.closest?.('[data-chip-row]')
    if (row) touched.add(row)
  }
  for (const type of ['pointerdown', 'touchstart', 'wheel', 'keydown'] as const) {
    doc.addEventListener(type, mark, { capture: true, passive: true })
    cleanups.push(() => doc.removeEventListener(type, mark, { capture: true }))
  }
  // A scroll the visitor did not make, while the hold lasts, is undone.
  const onScroll = (e: Event) => {
    const el = e.target as HTMLElement
    if (el instanceof HTMLElement && el.hasAttribute('data-chip-row')) reset(el)
  }
  doc.addEventListener('scroll', onScroll, { capture: true, passive: true })
  cleanups.push(() => doc.removeEventListener('scroll', onScroll, { capture: true }))
  const view = doc.defaultView
  const onShow = () => hold()
  view?.addEventListener('pageshow', onShow)
  view?.addEventListener('load', onShow)
  cleanups.push(() => {
    view?.removeEventListener('pageshow', onShow)
    view?.removeEventListener('load', onShow)
  })
  hold()
  return () => cleanups.forEach((f) => f())
}
