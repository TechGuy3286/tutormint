// lib/revealedNumberCore.ts
//
// The parts of a revealed number (PR-27): the display form, the tel: link and
// the WhatsApp link. Pure, so the "one number, Call + WhatsApp" rule is
// unit-testable. WhatsApp links only through lib/waLinkCore (CLAUDE.md).

import { formatPkMobile, normalisePkMobile } from '@/lib/phone'
import { waChatHref, waSendHref } from '@/lib/waLinkCore'

export type RevealedNumberParts = {
  /** "0300 1234567" for a Pakistani mobile, else the number as given. */
  display: string
  /** tel:+923001234567, or tel:<digits> for another number; null with no digits. */
  telHref: string | null
  /** api.whatsapp.com/send?phone=92…, null when it is not a mobile. */
  waHref: string | null
}

export function revealedNumberParts(p: { phone: string; whatsapp?: string | null; waText?: string | null }): RevealedNumberParts {
  const raw = (p.phone ?? '').trim()
  const msisdn = normalisePkMobile(raw)
  const digits = raw.replace(/[^\d+]/g, '')
  const display = msisdn ? formatPkMobile(msisdn) : raw
  const telHref = msisdn ? `tel:+${msisdn}` : digits.replace(/\D/g, '').length >= 7 ? `tel:${digits}` : null
  const wa = normalisePkMobile(p.whatsapp ?? '') ?? msisdn
  const text = (p.waText ?? '').trim()
  const waHref = wa ? (text ? waSendHref(wa, text) : waChatHref(wa)) : null
  return { display, telHref, waHref }
}

/** One entry per number: "03001234567" and "923001234567" are the same mobile. */
export function uniqueNumbers(list: readonly (string | null | undefined)[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const v of list) {
    const raw = (v ?? '').trim()
    if (!raw) continue
    const key = normalisePkMobile(raw) ?? raw.replace(/\D/g, '')
    if (seen.has(key)) continue
    seen.add(key)
    out.push(raw)
  }
  return out
}
