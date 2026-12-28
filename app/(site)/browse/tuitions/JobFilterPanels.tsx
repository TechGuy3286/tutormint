'use client'

import { useEffect, useState } from 'react'
import { useJobTitles } from '@/lib/jobTitles'
import CityPicker from '@/components/forms/CityPicker'
import { useBrowseCities } from '@/lib/useBrowseCities'
import { browseCityOptions } from '@/lib/pkCitiesCore'
import { BUDGET_BANDS, bandFor, bandRange } from '@/lib/feeBands'
import {
  fetchLevels,
  fetchGradesForLevel,
  fetchNoGradeLevels,
  fetchSubjectsForGrade,
  isLevelLeaf,
  resolveMasterIds,
} from '@/lib/taxonomy'
import type { JobFilterValues } from './JobFilterBar'

// PR-40 (owner, 28 Dec 2026, load time): the filter bar's panels — City,
// Subject, Level, Female/Male, Home/Online, Fee — in their own chunk. The bar
// (JobFilterBar) loads this only when a pill is first opened (and warms it on
// the visitor's first touch), so the city picker, the taxonomy reads, the job
// titles and the city list are no longer in the first JavaScript of Browse
// tuitions or the city tuition pages. Same filters, same URL, same server
// search as PR-39; moved here unchanged.

export type Panel = 'city' | 'subject' | 'level' | 'gender' | 'mode' | 'fee'

const HOME_TITLE = 'Home Tutor'
const ONLINE_TITLE = 'Online Tutor'

const FIELD =
  'w-full min-h-[44px] rounded-xl border border-gray-200 bg-white px-3 text-xs font-semibold text-tm-navy outline-none focus:border-tm-red'

export default function JobFilterPanels({
  panel,
  values,
  apply,
  close,
  onLevelSearch,
}: {
  panel: Panel
  values: JobFilterValues
  apply: (patch: Record<string, string | null>) => void
  close: () => void
  /** The Level pill shows the level searched by name (as in PR-39). */
  onLevelSearch: (name: string) => void
}) {
  // Only cities with an open tuition or a listed tutor (owner, 20 Oct 2026), in
  // a searchable picker: never hundreds of empty towns.
  const active = useBrowseCities()
  const cities = browseCityOptions(active ?? [], active ?? [], values.city)
  const { titles: jobTitles } = useJobTitles(true)

  const [categories, setCategories] = useState<string[]>([])
  const [levels, setLevels] = useState<string[]>([])
  const [subjects, setSubjects] = useState<string[]>([])
  const [category, setCategory] = useState('')
  const [level, setLevel] = useState('')
  // Levels with no grade step (migration 153): the level's one implicit grade
  // is chosen automatically and the grade select is not shown.
  const [noGrade, setNoGrade] = useState<string[]>([])

  useEffect(() => {
    fetchLevels().then(setCategories).catch(() => setCategories([]))
    fetchNoGradeLevels().then(setNoGrade).catch(() => setNoGrade([]))
  }, [])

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

  const applySubject = async (subjectName: string) => {
    if (!category || !level) return
    const ids = await resolveMasterIds(category, level, subjectName ? [subjectName] : [])
    apply({ subject: ids[0] ? String(ids[0]) : null })
    close()
  }

  const chooseLevel = async (next: string) => {
    setLevel(next)
    if (next && (await isLevelLeaf(category, next))) {
      const ids = await resolveMasterIds(category, next, [])
      if (ids[0]) {
        apply({ subject: String(ids[0]) })
        close()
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
    onLevelSearch(name)
    apply({ subject: null, q: name })
    close()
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
    city: <CityPicker value={values.city} onChange={(c) => { apply({ city: c || null }); close() }} only={cities} emptyLabel="Any city" />,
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
            onClick={() => { apply({ gender: v || null }); close() }}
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
        <select className={FIELD} value={values.mode} onChange={(e) => { apply({ mode: e.target.value }); close() }}>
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
            close()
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

  return <div className="mt-2 rounded-2xl border border-gray-200 bg-white p-3 shadow-lg">{panels[panel]}</div>
}
