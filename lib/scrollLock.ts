// lib/scrollLock.ts
//
// PR-44 (client): one shared "the page behind must not scroll" lock for the
// overlays that can sit on top of each other (the swipe deck, the upgrade /
// verify sheet). Each used to save and restore body.style.overflow itself, so
// when the deck unmounted before the sheet the sheet put back "hidden" and the
// next page (the payment page) could not scroll. A counter fixes the order:
// the page scrolls again when the last lock is released.

let holders = 0
let before = ''

/** Lock page scrolling; returns the release (safe to call twice). */
export function lockBodyScroll(): () => void {
  if (typeof document === 'undefined') return () => {}
  if (holders === 0) {
    before = document.body.style.overflow === 'hidden' ? '' : document.body.style.overflow
    document.body.style.overflow = 'hidden'
  }
  holders += 1
  let released = false
  return () => {
    if (released) return
    released = true
    holders = Math.max(0, holders - 1)
    if (holders === 0) document.body.style.overflow = before
  }
}
