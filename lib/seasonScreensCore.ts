// lib/seasonScreensCore.ts — PR-51 Part C. PURE and tiny (it sits in every
// public page's first JavaScript through the seasonal gate).
//
// Where NO seasonal theme, greeting strip or effect ever shows: the snow's
// screens (sign-in, sign-up, OTP, password reset, onboarding, /pay*, /paypro*,
// /admin) plus the document upload screen /account/documents.

import { SNOW_EXCLUDED_PREFIXES } from './holidaySnowCore'

export const SEASON_EXCLUDED_PREFIXES: readonly string[] = [...SNOW_EXCLUDED_PREFIXES, '/account/documents']

export function seasonExcludedPath(pathname: string | null | undefined): boolean {
  const p = (pathname ?? '/').split(/[?#]/)[0].replace(/\/+$/, '') || '/'
  return SEASON_EXCLUDED_PREFIXES.some((x) => p === x || p.startsWith(`${x}/`))
}

/** <html> attributes the head script and the gate set. */
export const SEASON_OFF_ATTR = 'data-tm-season-off'
export const PREVIEW_ATTR = 'data-tm-preview'
export const STRIP_CLOSED_ATTR = 'data-tm-strip-closed'
export const PREVIEW_COOKIE = 'tm_theme_preview'
