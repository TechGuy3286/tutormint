// lib/overlayRouteCore.ts
//
// PR-44 (client-safe, pure): where an app-wide overlay — the upgrade / "Verify
// your account to apply" sheet (UpgradeProvider, mounted once in the root
// layout) and the PR-43 tuition swipe deck — may be on screen.
//
// The bug this fixes: the root-layout sheet kept its state across a client
// navigation, so "Verify now" opened /pay/choose UNDER the sheet, stuck on
// "Opening…". Two rules now hold:
//   1. An overlay belongs to the page it was opened on: once the path changes
//      it is closed (overlayStillOnPage).
//   2. Never on a payment page, a payment result page or the CNIC upload page
//      (overlayAllowed), whatever opened it.

/** Paths (and everything under them) that never show the sheet, the deck or the
 *  daily deck trigger: /pay/choose, /pay/manual/<ref>, /pay/return (payment
 *  pages + result pages), the old PayPro return, and the CNIC upload page. */
export const NO_OVERLAY_PREFIXES = ['/pay', '/paypro', '/account/documents'] as const

/** How long "Opening…" may last before the button resets (PR-44). */
export const VERIFY_OPEN_TIMEOUT_MS = 5000

/** The fallback link shown when the payment page has not opened in time. */
export const OPEN_PAYMENT_PAGE = 'Open the payment page'

function pathOnly(p: string | null | undefined): string {
  if (!p) return ''
  const cut = p.split(/[?#]/)[0]
  return cut.length > 1 && cut.endsWith('/') ? cut.slice(0, -1) : cut
}

/** May an overlay be shown on this path? */
export function overlayAllowed(pathname: string | null | undefined): boolean {
  const p = pathOnly(pathname)
  if (!p) return true
  return !NO_OVERLAY_PREFIXES.some((pre) => p === pre || p.startsWith(pre + '/'))
}

/** Is the page an overlay was opened on still the page on screen? A query
 *  change alone (filters, ?page=) keeps it; any other path closes it. */
export function overlayStillOnPage(openedOn: string | null | undefined, current: string | null | undefined): boolean {
  return pathOnly(openedOn) === pathOnly(current)
}

/** Show the overlay now? Both rules together. */
export function overlayVisible(openedOn: string | null | undefined, current: string | null | undefined): boolean {
  return overlayAllowed(current) && overlayStillOnPage(openedOn, current)
}
