'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronDown, X } from 'lucide-react'
import { useJobTitles } from '@/lib/jobTitles'
import { useWarmOnIntent } from '@/lib/useWarmOnIntent'
import CityPicker from '@/components/forms/CityPicker'
import { useBrowseCities } from '@/lib/useBrowseCities'
import { browseCityOptions } from '@/lib/pkCitiesCore'
import Typeahead from '@/components/search/Typeahead'
import { BUDGET_BANDS, bandFor, bandRange, feeChipLabel } from '@/lib/feeBands'
import {
  fetchLevels,
  fetchGradesForLevel,
  fetchNoGradeLevels,
  fetchSubjectsForGrade,
  isLevelLeaf,
  resolveMasterIds,
} from '@/lib/taxonomy'

// Filters for the tuition board. Like the tutor filter bar, it writes the URL
// and lets the server re-render -- the ranked list stays in the HTML.
//
// PR-39 (owner, 28 Dec 2026): phone first. Under the search box, ONE sticky row
// — City · Subject · Level · Female/Male · Home/Online (· Fee) — stays at the
// top while the list scrolls, just under the site header (measured, so it never
// covers the header or its Messages button), with the active filter count and
// "Clear". Each opens its own small panel; the filters, the URL and the server
// search are the ones this bar always used (gender = JobFilters.genderPreference).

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

type Panel = 'city' | 'subject' | 'level' | 'gender' | 'mode' | 'fee'

const HOME_TITLE = 'Home Tutor'
const ONLINE_TITLE = 'Online Tutor'

/** The label a pill shows for the Job Type filter. */
function modeLabel(mode: string): string {
  return mode === HOME_TITLE ? 'Home' : mode === ONLINE_TITLE ? 'Online' : mode || 'Home/Online'
}

const FIELD =
  'w-full min-h-[44px] rounded-xl border border-gray-200 bg-white px-3 text-xs font-semibold text-tm-navy outline-none focus:border-tm-red'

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
  // A tap outside the bar closes its panel.
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setPanel(null)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  // Option lists load once the visitor touches the page (or a filter is set,
  // or the phone panel is open) — not while the page loads (owner, 2 Nov 2026).
  const hasFilter = Object.values(values).some(Boolean)
  const warm = useWarmOnIntent(open || hasFilter)

  // Only cities with an open tuition or a listed tutor (owner, 20 Oct 2026), in
  // a searchable picker: never hundreds of empty towns. Every city stays
  // choosable on the posting and sign-up forms.
  const active = useBrowseCities()
  const cities = browseCityOptions(active ?? [], active ?? [], values.city)
  const { titles: jobTitles } = useJobTitles(warm)

  const [categories, setCategories] = useState<string[]>([])
  const [levels, setLevels] = useState<string[]>([])
  const [subjects, setSubjects] = useState<string[]>([])
  const [category, setCategory] = useState('')
  const [level, setLevel] = useState('')

  // Levels with no grade step (migration 153): the level's one implicit grade
  // is chosen automatically and the grade select is not shown.
  const [noGrade, setNoGrade] = useState<string[]>([])

  useEffect(() => {
    if (!warm) return
    fetchLevels().then(setCategories).catch(() => setCategories([]))
    fetchNoGradeLevels().then(setNoGrade).catch(() => setNoGrade([]))
  }, [warm])

  useEffect(() => {
    if (!category) {
      setLevels([])
      setLevel('')
      return
    }
    fetchGradesForLevel(category)
      .then((ls) => {
        setLevels(ls)
        if (noGrade.includes(category) && ls[0]) setLevel(ls[0])
      })
      .catch(() => setLevels([]))
  }, [category, noGrade])

  useEffect(() => {
    if (!category || !level) {
      setSubjects([])
      return
    }
    fetchSubjectsForGrade(category, level).then(setSubjects).catch(() => setSubjects([]))
  }, [category, level])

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

  const applySubject = async (subjectName: string) => {
    if (!category || !level) return
    const ids = await resolveMasterIds(category, level, subjectName ? [subjectName] : [])
    apply({ subject: ids[0] ? String(ids[0]) : null })
    setPanel(null)
  }

  const chooseLevel = async (next: string) => {
    setLevel(next)
    if (next && (await isLevelLeaf(category, next))) {
      const ids = await resolveMasterIds(category, next, [])
      if (ids[0]) {
        apply({ subject: String(ids[0]) })
        setPanel(null)
      }
    }
  }

  // The Level pill: a level with no subjects of its own is the taxonomy row
  // itself (as above); any other level is searched by its name through the one
  // smart search, which reads level names (filters.levels).
  const applyLevelOnly = async () => {
    if (!category) return
    const name = level || category
    if (level && (await isLevelLeaf(category, level))) return chooseLevel(level)
    apply({ subject: null, q: name })
    setPanel(null)
  }

  const categorySelect = (
    <label className="block">
      <span className="sr-only">Category</span>
      <select
        className={FIELD}
        value={category}
        onChange={(e) => {
          setCategory(e.target.value)
          setLevel('')
        }}
      >
        <option value="">Any category</option>
        {categories.map((c) => (
          <option key={c} value={c}>{c}</option>
        ))}
      </select>
    </label>
  )
  const levelSelect = !noGrade.includes(category) && (
    <label className="block">
      <span className="sr-only">Level</span>
      <select className={FIELD} value={level} disabled={!category} onChange={(e) => chooseLevel(e.target.value)}>
        <option value="">Any level</option>
        {levels.map((l) => (
          <option key={l} value={l}>{l}</option>
        ))}
      </select>
    </label>
  )
  // Home and Online first; every other Job Type stays choosable below them.
  const modeOptions = [HOME_TITLE, ONLINE_TITLE, ...jobTitles.filter((t) => t !== HOME_TITLE && t !== ONLINE_TITLE)]

  const panels: Record<Panel, React.ReactNode> = {
    city: <CityPicker value={values.city} onChange={(c) => { apply({ city: c || null }); setPanel(null) }} only={cities} emptyLabel="Any city" />,
    subject: (
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {categorySelect}
        {levelSelect}
        <label className="block">
          <span className="sr-only">Subject</span>
          <select
            className={FIELD}
            defaultValue=""
            disabled={!level || subjects.length === 0}
            onChange={(e) => applySubject(e.target.value)}
          >
            <option value="">Any subject</option>
            {subjects.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </label>
      </div>
    ),
    level: (
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {categorySelect}
        {levelSelect}
        <button type="button" disabled={!category} onClick={applyLevelOnly} className="min-h-[44px] rounded-xl bg-tm-navy px-4 text-xs font-bold text-white disabled:bg-gray-200 disabled:text-slate-800">
          Show this level
        </button>
      </div>
    ),
    gender: (
      <div className="flex flex-wrap gap-2" role="group" aria-label="Tutor gender the parent asked for">
        {[['', 'Any'], ['female', 'Female tutor'], ['male', 'Male tutor']].map(([v, label]) => (
          <button
            key={v}
            type="button"
            aria-pressed={(values.gender ?? '') === v}
            onClick={() => { apply({ gender: v || null }); setPanel(null) }}
            className={`min-h-[44px] rounded-xl border px-4 text-xs font-bold ${(values.gender ?? '') === v ? 'border-tm-navy bg-tm-navy text-white' : 'border-gray-200 bg-white text-tm-navy'}`}
          >
            {label}
          </button>
        ))}
      </div>
    ),
    mode: (
      <label className="block">
        <span className="sr-only">Job Type</span>
        <select className={FIELD} value={values.mode} onChange={(e) => { apply({ mode: e.target.value }); setPanel(null) }}>
          <option value="">Any Job Type</option>
          {modeOptions.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
      </label>
    ),
    // One band rather than two number inputs — same reasoning as the tutor
    // bar. budgetMin and budgetMax still travel in the URL.
    fee: (
      <label className="block">
        <span className="sr-only">Monthly budget</span>
        <select
          className={FIELD}
          value={bandFor(values.budgetMin, values.budgetMax)}
          onChange={(e) => {
            const { min, max } = bandRange(e.target.value)
            apply({ budgetMin: min || null, budgetMax: max || null })
            setPanel(null)
          }}
        >
          {BUDGET_BANDS.map((b) => (
            <option key={b.value} value={b.value}>
              {b.label}
            </option>
          ))}
        </select>
      </label>
    ),
  }

  const pills: { key: Panel; label: string; on: boolean }[] = [
    { key: 'city', label: values.city || 'City', on: cityActive },
    { key: 'subject', label: values.subjectLabel || 'Subject', on: !!values.subject },
    { key: 'level', label: !values.subject && values.q && category && values.q === (level || category) ? values.q : 'Level', on: false },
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
      <Typeahead
        initialQuery={values.q}
        placeholder="Search subjects, cities or jobs"
        ariaLabel="Search tuitions"
        city={values.city || undefined}
        groups={['school', 'subject', 'location', 'job']}
        context="tuitions"
        // §4.2: DO NOT apply on every keystroke — that re-rendered the board
        // with the half-typed literal query and flashed "no tuitions match".
        // The results (and the count) change only when the query is COMMITTED
        // (Enter, a suggestion, or "Show all results"); the panel updates live
        // on its own.
        onQueryChange={() => {}}
        onCommit={(next) => apply({ q: next })}
      />

      {/* The sticky row. Solid page ground behind it (never see-through), z-30
          under the site header (z-50); top = the header's measured height. */}
      <div
        ref={barRef}
        data-filter-bar=""
        style={top !== null ? { top } : undefined}
        className="sticky top-[69px] z-30 -mx-4 bg-tm-bg px-4 py-2 sm:top-[81px] sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8"
      >
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
          {pills.map((p) => (
            <button
              key={p.key}
              type="button"
              aria-expanded={panel === p.key}
              onClick={() => setPanel((v) => (v === p.key ? null : p.key))}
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
        {panel && (
          <div className="mt-2 rounded-2xl border border-gray-200 bg-white p-3 shadow-lg">{panels[panel]}</div>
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
