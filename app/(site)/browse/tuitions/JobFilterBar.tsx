'use client'

import { useEffect, useRef, useState, type ComponentType } from 'react'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import { ChevronDown, Search, X } from 'lucide-react'
import { useWarmOnIntent } from '@/lib/useWarmOnIntent'
import { feeChipLabel } from '@/lib/feeBands'
import { keepChipRowsAtStart } from '@/lib/chipRowStart'
import type { Panel } from './JobFilterPanels'

// Filters for the tuition board. Like the tutor filter bar, it writes the URL
// and lets the server re-render -- the ranked list stays in the HTML.
//
// PR-39 (owner, 28 Dec 2026): phone first. Under the search box, ONE sticky row
// — City · Subject · Level · Female/Male · Home/Online (· Fee) — stays at the
// top while the list scrolls, just under the site header (measured, so it never
// covers the header or its Messages button), with the active filter count and
// "Clear". Each opens its own small panel; the filters, the URL and the server
// search are the ones this bar always used (gender = JobFilters.genderPreference).
//
// PR-40 (owner, 28 Dec 2026, load time): the first JavaScript holds only this
// row. The panels (city picker, taxonomy, job titles, the city list) are their
// own chunk (JobFilterPanels), fetched when a pill is first opened and warmed
// on the visitor's first touch; the search box is drawn as a plain input until
// it is focused, then becomes the real typeahead (the text typed so far kept).
// The first screen renders from the server HTML exactly as before.

const JobFilterPanels = dynamic(() => import('./JobFilterPanels'), { ssr: false, loading: () => <PanelLoading /> })
const loadTypeahead = () => import('@/components/search/Typeahead')
type TypeaheadType = Awaited<ReturnType<typeof loadTypeahead>>['default']

export type JobFilterValues = {
  subject: string
  subjectLabel: string | null
  city: string
  mode: string
  budgetMin: string
  budgetMax: string
  q: string
  /** PR-39: 'female' | 'male' — tuitions asking for a tutor of that gender. */
  gender?: string
}

const HOME_TITLE = 'Home Tutor'
const ONLINE_TITLE = 'Online Tutor'

/** The label a pill shows for the Job Type filter. */
function modeLabel(mode: string): string {
  return mode === HOME_TITLE ? 'Home' : mode === ONLINE_TITLE ? 'Online' : mode || 'Home/Online'
}


export default function JobFilterBar({ values, pinnedCity = null }: {
  values: JobFilterValues
  /** A city tuition page: its city is the page, not a filter — not counted,
   *  not cleared; any filter picked here opens Browse tuitions in that city. */
  pinnedCity?: string | null
}) {
  const router = useRouter()
  const [panel, setPanel] = useState<Panel | null>(null)
  const open = panel !== null
  // The site header's real height (it changes with the member header and at
  // 640px), so the sticky row sits right under it, never over it.
  const [top, setTop] = useState<number | null>(null)
  const barRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const header = document.querySelector('header.sticky')
    if (!header) return
    const measure = () => setTop(Math.round(header.getBoundingClientRect().height))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(header)
    return () => ro.disconnect()
  }, [])
  // PR-41 Part D: every sideways chip row on the page (this pill row, the city
  // page's variant row) opens at its left edge, first chip whole.
  useEffect(() => keepChipRowsAtStart(), [])
  // A tap outside the bar closes its panel.
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setPanel(null)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  // Warm the panels' chunk on the first touch, so a tap on a pill opens at once.
  const warm = useWarmOnIntent(false)
  useEffect(() => {
    if (warm) void import('./JobFilterPanels')
  }, [warm])
  // Panels stay mounted after the first open (their picked category/level kept).
  const [everOpened, setEverOpened] = useState<Panel | null>(null)
  // The level last searched by name, for the Level pill's label.
  const [levelQ, setLevelQ] = useState('')

  const cityActive = !!values.city && values.city !== pinnedCity
  const activeCount = [values.subject, cityActive, values.mode, values.budgetMin || values.budgetMax, values.q, values.gender]
    .filter(Boolean).length

  const apply = (patch: Record<string, string | null>, opts?: { replace?: boolean }) => {
    const merged: Record<string, string> = {
      subject: values.subject,
      city: values.city,
      mode: values.mode,
      budgetMin: values.budgetMin,
      budgetMax: values.budgetMax,
      q: values.q,
      gender: values.gender ?? '',
    }
    for (const [k, v] of Object.entries(patch)) merged[k] = v ?? ''
    const params = new URLSearchParams()
    for (const [k, v] of Object.entries(merged)) if (v) params.set(k, v)
    const href = params.toString() ? `/browse/tuitions?${params}` : '/browse/tuitions'
    if (opts?.replace) router.replace(href, { scroll: false })
    else router.push(href)
  }

  const pills: { key: Panel; label: string; on: boolean }[] = [
    { key: 'city', label: values.city || 'City', on: cityActive },
    { key: 'subject', label: values.subjectLabel || 'Subject', on: !!values.subject },
    { key: 'level', label: !values.subject && values.q && levelQ && values.q === levelQ ? values.q : 'Level', on: false },
    { key: 'gender', label: values.gender === 'female' ? 'Female tutor' : values.gender === 'male' ? 'Male tutor' : 'Female/Male', on: !!values.gender },
    { key: 'mode', label: modeLabel(values.mode), on: !!values.mode },
    { key: 'fee', label: values.budgetMin || values.budgetMax ? feeChipLabel(values.budgetMin, values.budgetMax) : 'Fee', on: !!(values.budgetMin || values.budgetMax) },
  ]

  const clear = () => {
    setPanel(null)
    router.push(pinnedCity ? `/browse/tuitions?city=${encodeURIComponent(pinnedCity)}` : '/browse/tuitions')
  }

  // A fragment, not a box: the sticky row's parent must be the page's whole
  // list container, or it would stop sticking once this bar scrolled away.
  return (
    <>
      <SearchBox q={values.q} city={values.city} onCommit={(next) => apply({ q: next })} />

      {/* The sticky row. Solid page ground behind it (never see-through), z-30
          under the site header (z-50); top = the header's measured height. */}
      <div
        ref={barRef}
        data-filter-bar=""
        style={top !== null ? { top } : undefined}
        className="sticky top-[69px] z-30 -mx-4 bg-tm-bg px-4 py-2 sm:top-[81px] sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8"
      >
        <div data-chip-row="" className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
          {pills.map((p) => (
            <button
              key={p.key}
              type="button"
              aria-expanded={panel === p.key}
              onClick={() => {
                setPanel((v) => (v === p.key ? null : p.key))
                setEverOpened(p.key)
              }}
              className={`inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-bold ${
                p.on ? 'border-tm-navy bg-tm-navy text-white' : 'border-gray-200 bg-white text-tm-navy'
              }`}
            >
              <span className="max-w-[9rem] truncate">{p.label}</span>
              <ChevronDown aria-hidden size={14} className="shrink-0" />
            </button>
          ))}
          {activeCount > 0 && (
            <>
              <span data-filter-count="" className="shrink-0 rounded-full bg-tm-red px-2 py-0.5 text-[11px] font-black text-white">
                {activeCount} active
              </span>
              <button type="button" onClick={clear} className="inline-flex min-h-[40px] shrink-0 items-center px-2 text-xs font-bold text-tm-red underline">
                Clear
              </button>
            </>
          )}
        </div>
        {everOpened && (
          <div hidden={!panel}>
            <JobFilterPanels
              panel={panel ?? everOpened}
              values={values}
              apply={apply}
              close={() => setPanel(null)}
              onLevelSearch={setLevelQ}
            />
          </div>
        )}
      </div>

      {activeCount > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {values.subjectLabel && <Chip label={values.subjectLabel} onClear={() => apply({ subject: null })} />}
          {cityActive && <Chip label={values.city} onClear={() => apply({ city: null })} />}
          {values.mode && <Chip label={values.mode} onClear={() => apply({ mode: null })} />}
          {values.gender && <Chip label={values.gender === 'female' ? 'Female tutor' : 'Male tutor'} onClear={() => apply({ gender: null })} />}
          {(values.budgetMin || values.budgetMax) && (
            <Chip
              label={feeChipLabel(values.budgetMin, values.budgetMax)}
              onClear={() => apply({ budgetMin: null, budgetMax: null })}
            />
          )}
          {values.q && <Chip label={`"${values.q}"`} onClear={() => apply({ q: null })} />}
        </div>
      )}
    </>
  )
}

function PanelLoading() {
  return <div aria-busy="true" aria-label="Please wait" className="mt-2 h-[68px] animate-pulse rounded-2xl border border-gray-200 bg-white" />
}

/**
 * The search box. Until it is focused it is a plain input drawn like the
 * typeahead (no script beyond this); on focus the typeahead's own chunk loads
 * and takes over with the text typed so far. Enter before then still commits.
 */
function SearchBox({ q, city, onCommit }: { q: string; city: string; onCommit: (q: string) => void }) {
  const [Live, setLive] = useState<ComponentType<React.ComponentProps<TypeaheadType>> | null>(null)
  const draft = useRef<HTMLInputElement>(null)
  const [start, setStart] = useState(q)
  const wake = () => {
    if (Live) return
    void loadTypeahead().then((m) => {
      setStart(draft.current?.value ?? q)
      setLive(() => m.default)
    })
  }
  if (Live) {
    return (
      <Live
        initialQuery={start}
        autoFocus
        placeholder="Search subjects, cities or jobs"
        ariaLabel="Search tuitions"
        city={city || undefined}
        groups={['school', 'subject', 'location', 'job']}
        context="tuitions"
        // §4.2: DO NOT apply on every keystroke — that re-rendered the board
        // with the half-typed literal query and flashed "no tuitions match".
        // The results (and the count) change only when the query is COMMITTED
        // (Enter, a suggestion, or "Show all results"); the panel updates live
        // on its own.
        onQueryChange={() => {}}
        onCommit={onCommit}
      />
    )
  }
  return (
    <form
      role="search"
      className="relative"
      onSubmit={(e) => {
        e.preventDefault()
        onCommit((draft.current?.value ?? '').trim())
      }}
    >
      <Search aria-hidden size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
      <input
        ref={draft}
        type="text"
        defaultValue={q}
        onFocus={wake}
        onPointerDown={wake}
        autoComplete="off"
        inputMode="search"
        enterKeyHint="search"
        placeholder="Search subjects, cities or jobs"
        aria-label="Search tuitions"
        className="min-h-[44px] w-full rounded-xl border border-gray-200 bg-white pl-9 pr-9 text-xs font-semibold text-tm-navy outline-none focus:border-tm-red"
      />
    </form>
  )
}

function Chip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-tm-black px-2.5 py-1 text-[11px] font-bold text-white">
      {label}
      <button type="button" onClick={onClear} aria-label={`Remove ${label} filter`} className="p-0.5">
        <X size={12} />
      </button>
    </span>
  )
}
