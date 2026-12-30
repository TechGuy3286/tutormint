'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { X, Check, ArrowRight, BadgeCheck, MapPin } from 'lucide-react'
import TimeAgo from '@/components/TimeAgo'
import { useToast } from '@/components/ui/Toast'
import { useUpgradeSheet } from '@/components/upgrade/UpgradeProvider'
import { lockBodyScroll } from '@/lib/scrollLock'
import { postGated } from '@/lib/gatedFetch'
import type { Gate } from '@/lib/gate'
import { setVerifyIntent } from '@/lib/verifyIntent'
import { COMING_SOON_LABEL, upgradeBlocked } from '@/lib/upgradesPausedCore'
import {
  DECK_APPLIED,
  DECK_APPLY,
  DECK_CNIC_BUTTON,
  DECK_CNIC_TITLE,
  DECK_DONE,
  DECK_GO_DASHBOARD,
  DECK_SEE_ALL,
  DECK_SEE_ALL_HREF,
  DECK_SKIP,
  deckTitle,
  keyAction,
  limitView,
  swipeAction,
  type DeckAction,
  type DeckCard,
  type DeckData,
  type LimitView,
} from '@/lib/tuitionDeckCore'

// PR-43 Part A: the daily tuition swipe deck — a full-screen overlay over the
// tutor dashboard, loaded only for a signed-in tutor (TuitionDeckLoader).
// Swipe right / "✓ Apply" applies (unpaid: the "Verify your account to apply"
// sheet, and after paying the tutor comes back to that tuition and the
// application continues — the PR-42 return flow); swipe left / "✕ Skip" skips
// (never shown in the deck again). Both buttons are always on screen, arrow
// keys work on desktop, and with prefers-reduced-motion the cards simply fade.
// No amount anywhere: at the monthly limit the next package is named, never priced.

type Item = { kind: 'cnic'; href: string } | { kind: 'job'; card: DeckCard }

function post(body: Record<string, unknown>): Promise<Response | null> {
  try {
    return fetch('/api/tutor/deck', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: true,
    }).catch(() => null)
  } catch {
    return Promise.resolve(null)
  }
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const on = () => setReduced(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return reduced
}

/** Another dialog (the upgrade / verify sheet) is open above the deck. */
const sheetOpen = () => typeof document !== 'undefined' && !!document.querySelector('[aria-labelledby="upgrade-sheet-title"]')

export default function TuitionDeck({ deck, onClose }: { deck: DeckData; onClose: () => void }) {
  const toast = useToast()
  const upgrade = useUpgradeSheet()
  const reduced = useReducedMotion()
  const items: Item[] = [...(deck.cnicCard ? [{ kind: 'cnic' as const, href: deck.cnicCard.href }] : []), ...deck.cards.map((card) => ({ kind: 'job' as const, card }))]
  const [index, setIndex] = useState(0)
  const [dx, setDx] = useState(0)
  const [leaving, setLeaving] = useState<DeckAction | null>(null)
  const [busy, setBusy] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)
  const [limit, setLimit] = useState<LimitView | null>(null)
  const [remaining, setRemaining] = useState(deck.total)
  const start = useRef<{ x: number; id: number } | null>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const closed = useRef(false)

  const current = items[index] ?? null
  const finished = !limit && index >= items.length

  const close = useCallback(() => {
    if (closed.current) return
    closed.current = true
    void post({ action: 'closed' })
    onClose()
  }, [onClose])

  // The visit's showing is recorded once (PR-45); another tab that got there first wins.
  useEffect(() => {
    void post({ action: 'shown', cards: deck.cards.length, total: deck.total })
    closeRef.current?.focus()
    // PR-44: the shared lock (the verify sheet may close after the deck).
    return lockBodyScroll()
  }, [deck.cards.length, deck.total])

  const advance = useCallback(
    (how: DeckAction) => {
      if (reduced) {
        setLeaving(how)
        window.setTimeout(() => {
          setLeaving(null)
          setDx(0)
          setIndex((i) => i + 1)
        }, 150)
        return
      }
      setLeaving(how)
      window.setTimeout(() => {
        setLeaving(null)
        setDx(0)
        setIndex((i) => i + 1)
      }, 220)
    },
    [reduced],
  )

  const act = useCallback(
    async (how: DeckAction) => {
      if (busy || leaving || !current || limit) return
      if (current.kind === 'cnic') return advance(how)
      const card = current.card
      if (how === 'skip') {
        void post({ action: 'skip', jobId: card.id })
        setRemaining((n) => Math.max(0, n - 1))
        return advance('skip')
      }
      setBusy(true)
      let gate: Gate | null = null
      try {
        // PR-42: remember this tuition across the payment (unpaid → the verify sheet).
        setVerifyIntent({ path: card.href, action: 'apply' })
        const r = await postGated('/api/applications', { jobId: card.id }, (g) => {
          gate = g
        })
        if (r.ok) {
          void post({ action: 'apply', jobId: card.id, outcome: 'applied' })
          setRemaining((n) => Math.max(0, n - 1))
          setFlash(DECK_APPLIED)
          window.setTimeout(() => setFlash(null), 1200)
          advance('apply')
          return
        }
        const g = gate as Gate | null
        if (g && g.kind === 'quota') {
          // The monthly limit: stop the deck, name the next package (no amount).
          void post({ action: 'apply', jobId: card.id, outcome: 'limit' })
          setLimit(limitView(g, !!g.plan && upgradeBlocked(g.plan.code, g.plan.pricePkr)))
          return
        }
        if (g) {
          void post({ action: 'apply', jobId: card.id, outcome: g.kind === 'verify' ? 'sheet' : 'other' })
          upgrade?.showGate(g)
          advance('apply')
          return
        }
        void post({ action: 'apply', jobId: card.id, outcome: 'other' })
        if (!r.gated) toast.error(r.error)
        advance('apply')
      } finally {
        setBusy(false)
      }
    },
    [busy, leaving, current, limit, advance, upgrade, toast],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (sheetOpen()) return
      if (e.key === 'Escape') return close()
      const a = keyAction(e.key)
      if (a && !finished && !limit) {
        e.preventDefault()
        void act(a)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [act, close, finished, limit])

  const onPointerDown = (e: React.PointerEvent) => {
    if (busy || leaving) return
    start.current = { x: e.clientX, id: e.pointerId }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (!start.current || start.current.id !== e.pointerId) return
    setDx(e.clientX - start.current.x)
  }
  const onPointerUp = (e: React.PointerEvent) => {
    if (!start.current || start.current.id !== e.pointerId) return
    const a = swipeAction(e.clientX - start.current.x)
    start.current = null
    if (a) void act(a)
    else setDx(0)
  }

  const motion = (): React.CSSProperties => {
    if (leaving) {
      if (reduced) return { opacity: 0, transition: 'opacity 150ms linear' }
      const dir = leaving === 'apply' ? 1 : -1
      return { transform: `translateX(${dir * 120}%) rotate(${dir * 12}deg)`, opacity: 0, transition: 'transform 220ms ease-out, opacity 220ms ease-out' }
    }
    if (reduced || dx === 0) return { transition: reduced ? 'opacity 150ms linear' : 'transform 150ms ease-out' }
    return { transform: `translateX(${dx}px) rotate(${dx / 25}deg)` }
  }

  const title = deckTitle(remaining)

  return (
    <div
      data-tuition-deck=""
      role="dialog"
      aria-modal="true"
      aria-labelledby="tuition-deck-title"
      className="fixed inset-0 z-40 flex flex-col bg-tm-bg"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div className="mx-auto flex w-full max-w-[480px] items-start justify-between gap-3 px-4 pt-4">
        <h2 id="tuition-deck-title" className="text-lg font-black leading-snug text-tm-navy">
          {title}
        </h2>
        <button
          ref={closeRef}
          type="button"
          onClick={close}
          aria-label="Close"
          className="-mr-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-700 hover:text-tm-navy"
        >
          <X size={20} aria-hidden />
        </button>
      </div>

      <div className="mx-auto flex w-full max-w-[480px] min-h-0 flex-1 flex-col px-4 pb-3 pt-2">
        <div className="relative min-h-0 flex-1" aria-live="polite">
          {limit ? (
            <LimitPanel view={limit} onDone={close} />
          ) : finished ? (
            <EndPanel onDone={close} />
          ) : current ? (
            <>
              {items[index + 1] && !reduced && (
                <div aria-hidden className="absolute inset-x-3 top-3 bottom-0 rounded-3xl border border-gray-200 bg-white/70" />
              )}
              <div
                data-deck-card=""
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={() => {
                  start.current = null
                  setDx(0)
                }}
                style={{ touchAction: 'pan-y', ...motion() }}
                className="absolute inset-0 flex select-none flex-col overflow-y-auto rounded-3xl border border-gray-200 bg-white p-5 shadow-lg"
              >
                {current.kind === 'cnic' ? <CnicCard href={current.href} /> : <JobFace card={current.card} />}
              </div>
            </>
          ) : null}
          {flash && (
            <p role="status" className="pointer-events-none absolute left-1/2 top-4 -translate-x-1/2 rounded-full bg-tm-green-deep px-4 py-1.5 text-sm font-black text-white shadow">
              {flash}
            </p>
          )}
        </div>

        {!limit && !finished && current && (
          <div className="mt-3 grid grid-cols-2 gap-3" data-deck-buttons="">
            {current.kind === 'cnic' ? (
              <button
                type="button"
                onClick={() => void act('skip')}
                className="col-span-2 flex min-h-[56px] items-center justify-center gap-2 rounded-2xl border border-gray-300 bg-white text-base font-black text-tm-navy"
              >
                Next <ArrowRight aria-hidden size={18} />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void act('skip')}
                  disabled={busy}
                  aria-label={`${DECK_SKIP} this tuition`}
                  className="flex min-h-[56px] items-center justify-center gap-2 rounded-2xl border-2 border-gray-300 bg-white text-base font-black text-slate-700 disabled:opacity-60"
                >
                  <X aria-hidden size={20} /> {DECK_SKIP}
                </button>
                <button
                  type="button"
                  onClick={() => void act('apply')}
                  disabled={busy}
                  aria-label={`${DECK_APPLY} to this tuition`}
                  className="flex min-h-[56px] items-center justify-center gap-2 rounded-2xl bg-tm-green-deep text-base font-black text-white hover:bg-tm-green-deep-hover disabled:opacity-60"
                >
                  <Check aria-hidden size={20} /> {busy ? 'Sending…' : DECK_APPLY}
                </button>
              </>
            )}
          </div>
        )}

        <button type="button" onClick={close} className="mt-2 min-h-[44px] text-sm font-bold text-tm-navy underline-offset-2 hover:underline">
          {DECK_GO_DASHBOARD}
        </button>
      </div>
    </div>
  )
}

function JobFace({ card }: { card: DeckCard }) {
  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <span data-matches-you="" className="rounded-full bg-tm-tint-green px-2.5 py-1 text-xs font-black text-tm-green-deep">
          Matches you
        </span>
        {card.reasons.map((r) => (
          <span key={r} className="rounded-full bg-tm-tint-navy px-2.5 py-1 text-xs font-bold text-tm-navy">
            {r}
          </span>
        ))}
      </div>
      <h3 className="text-xl font-black leading-snug text-tm-navy">{card.title}</h3>
      <p className="flex items-start gap-1.5 text-sm font-semibold text-slate-700">
        <MapPin aria-hidden size={16} className="mt-0.5 shrink-0" />
        <span>
          {card.place}
          {card.mode ? ` · ${card.mode}` : ''}
        </span>
      </p>
      {card.fee && <p className="text-lg font-black text-tm-navy">{card.fee}</p>}
      {(card.subjects.shown.length > 0 || card.subjects.more > 0) && (
        <div className="flex flex-wrap gap-1.5">
          {card.subjects.shown.map((s) => (
            <span key={s} className="rounded-full bg-tm-bg px-2.5 py-1 text-xs font-bold text-slate-700 ring-1 ring-gray-200">
              {s}
            </span>
          ))}
          {card.subjects.more > 0 && <span className="px-1 py-1 text-xs font-bold text-slate-700">+{card.subjects.more}</span>}
        </div>
      )}
      <p className="text-xs text-slate-700">
        Posted <TimeAgo iso={card.postedAt} />
      </p>
      <Link href={card.href} className="mt-auto inline-flex min-h-[44px] items-center gap-1 self-start text-sm font-bold text-tm-navy underline-offset-2 hover:underline">
        View details <ArrowRight aria-hidden size={15} />
      </Link>
    </div>
  )
}

function CnicCard({ href }: { href: string }) {
  return (
    <div data-deck-cnic="" className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
      <BadgeCheck aria-hidden size={40} className="text-tm-red" />
      <h3 className="text-xl font-black leading-snug text-tm-navy">{DECK_CNIC_TITLE}</h3>
      <Link href={href} className="inline-flex min-h-[48px] items-center justify-center rounded-2xl bg-tm-red px-6 text-base font-black text-white hover:bg-tm-red-hover">
        {DECK_CNIC_BUTTON}
      </Link>
    </div>
  )
}

function EndPanel({ onDone }: { onDone: () => void }) {
  return (
    <div data-deck-end="" className="flex h-full flex-col items-center justify-center gap-4 rounded-3xl border border-gray-200 bg-white p-6 text-center">
      <p className="text-lg font-black text-tm-navy">That&rsquo;s all for now.</p>
      <Link
        href={DECK_SEE_ALL_HREF}
        className="flex min-h-[52px] w-full items-center justify-center gap-1.5 rounded-2xl bg-tm-green-deep px-5 text-base font-black text-white hover:bg-tm-green-deep-hover"
      >
        {DECK_SEE_ALL} <ArrowRight aria-hidden size={18} />
      </Link>
      <button type="button" onClick={onDone} className="flex min-h-[52px] w-full items-center justify-center rounded-2xl border border-gray-300 text-base font-black text-tm-navy">
        {DECK_DONE}
      </button>
    </div>
  )
}

function LimitPanel({ view, onDone }: { view: LimitView; onDone: () => void }) {
  return (
    <div data-deck-limit="" className="flex h-full flex-col items-center justify-center gap-4 rounded-3xl border border-gray-200 bg-white p-6 text-center">
      <p className="text-lg font-black text-tm-navy">{view.title}</p>
      {view.kind === 'offer' && (
        <>
          <p className="text-sm text-slate-700">{view.body}</p>
          {view.paused ? (
            <span className="flex min-h-[52px] w-full items-center justify-center rounded-2xl bg-gray-200 px-5 text-base font-bold text-slate-700">{COMING_SOON_LABEL}</span>
          ) : (
            <Link href={view.href} className="flex min-h-[52px] w-full items-center justify-center rounded-2xl bg-tm-red px-5 text-base font-black text-white hover:bg-tm-red-hover">
              {view.cta}
            </Link>
          )}
        </>
      )}
      <button type="button" onClick={onDone} className="flex min-h-[52px] w-full items-center justify-center rounded-2xl border border-gray-300 text-base font-black text-tm-navy">
        {DECK_DONE}
      </button>
    </div>
  )
}
