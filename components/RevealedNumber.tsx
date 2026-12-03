'use client'

import { MessageCircle, Phone } from 'lucide-react'
import { trackContactTap } from '@/lib/contactTap'
import { revealedNumberParts } from '@/lib/revealedNumberCore'

// A revealed phone number (PR-27, owner 2 Dec 2026): the FULL number once —
// never next to its masked teaser — then "Call" (tel:) and "WhatsApp"
// (api.whatsapp.com through lib/waLinkCore) buttons, each at least 40 px tall.
// It is only ever drawn from a signed-in reveal response in the browser, so no
// cached/ISR page carries the number.

export default function RevealedNumber({
  phone,
  whatsapp,
  waText,
  call = true,
  whatsappButton = true,
  size = 'sm',
}: {
  /** The number to show and call (any format; 92…/03…). */
  phone: string
  /** A different WhatsApp number, when there is one; defaults to `phone`. */
  whatsapp?: string | null
  /** A first message for the WhatsApp chat (optional). */
  waText?: string | null
  /** false → WhatsApp only (a WhatsApp-only number shown on its own line). */
  call?: boolean
  /** false → Call only (a separate WhatsApp number has its own line). */
  whatsappButton?: boolean
  size?: 'sm' | 'md'
}) {
  const p = revealedNumberParts({ phone, whatsapp, waText })
  const text = size === 'md' ? 'text-sm' : 'text-xs'
  const btn = `inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-3 ${text} font-bold`
  return (
    <span className="inline-flex flex-wrap items-center gap-2" onClickCapture={trackContactTap} data-revealed-number="">
      <span className={`${size === 'md' ? 'text-base' : 'text-sm'} font-black tabular-nums text-tm-navy`}>{p.display}</span>
      {call && p.telHref && (
        <a data-tap="call" href={p.telHref} className={`${btn} border border-tm-navy/30 text-tm-navy hover:bg-tm-tint-navy`}>
          <Phone size={14} aria-hidden />
          Call
        </a>
      )}
      {whatsappButton && p.waHref && (
        <a
          data-tap="whatsapp"
          href={p.waHref}
          target="_blank"
          rel="noopener noreferrer"
          className={`${btn} bg-tm-green-deep text-white hover:bg-tm-green-deep-hover`}
        >
          <MessageCircle size={14} aria-hidden />
          WhatsApp
        </a>
      )}
    </span>
  )
}
