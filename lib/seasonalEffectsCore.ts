// lib/seasonalEffectsCore.ts — PR-51 Part C.3c. PURE (the effects chunk and
// scripts/test-pr51.ts read it).
//
//   Eid        a soft gold sparkle at the snow's density (~28 small points),
//              drifting slowly down and twinkling — transform / opacity only,
//              in the snow's one layer and one loop.
//   Independence Day   small green-and-white flag bunting along the top edge —
//              STATIC (drawn once, no animation), pointer-events none.
// Colours as rgb() so no raw hex sits in components/ (the gold is tm-gold, the
// green is the Pakistan green token --color-tm-season-pk).

import { SNOW_FLAKES } from './holidaySnowCore'

/** As many sparkles as the snow has flakes. */
export const SPARKLES = SNOW_FLAKES

/** tm-gold #F59E0B and a pale gold highlight. */
export const SPARKLE_COLOURS: readonly string[] = ['rgb(245 158 11)', 'rgb(253 230 138)']

/** The brightest a sparkle is — soft, so text stays readable. */
export const SPARKLE_MAX_OPACITY = 0.75

/** Twinkle: between 35% and 100% of a sparkle's own opacity, slowly. */
export function sparkleOpacity(base: number, tSec: number, phase: number): number {
  const k = 0.675 + 0.325 * Math.sin(tSec * 2.2 + phase)
  return Math.min(SPARKLE_MAX_OPACITY, base * k)
}

/** Pakistan green #01411C and white. */
export const BUNTING_GREEN = 'rgb(1 65 28)'
export const BUNTING_WHITE = 'rgb(255 255 255)'
/** One flag's width and the strip's height, px. */
export const BUNTING_FLAG_W = 22
export const BUNTING_H = 16

/** One repeat of the bunting (a string + a green and a white pennant) as a data URI. */
export function buntingDataUri(): string {
  const w = BUNTING_FLAG_W * 2
  const h = BUNTING_H
  const f = BUNTING_FLAG_W
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'>` +
    `<path d='M0 1.5H${w}' stroke='rgb(100 116 139)' stroke-width='1'/>` +
    `<path d='M2 2H${f - 2}L${f / 2} ${h - 1}Z' fill='${BUNTING_GREEN}'/>` +
    `<path d='M${f + 2} 2H${w - 2}L${f + f / 2} ${h - 1}Z' fill='${BUNTING_WHITE}' stroke='rgb(100 116 139)' stroke-width='0.75'/>` +
    `</svg>`
  return `url("data:image/svg+xml,${svg.replace(/</g, '%3C').replace(/>/g, '%3E').replace(/ /g, '%20')}")`
}

/** Above the sticky site header (z-50) so the pennants show, under every
 *  dialog and sheet (z-90+). Never takes a tap. */
export const BUNTING_Z_INDEX = 60
