'use client'

import { useEffect, useState } from 'react'

import { useToast } from '@/components/ui/Toast'

// "Main subject" on the tutor's Edit Profile (PR-24, owner 29 Nov 2026). English
// only (PR-16). We choose it from the profile (tagline and About, degree, most
// taught); the tutor can pick another of their own subjects, and a pick is never
// changed automatically. It leads the page title and the first subject chip.

type Option = { masterId: number; label: string }
type Main = { masterId: number; source: string; hand: boolean } | null

const AUTO = ''

export default function MainSubjectCard() {
  const toast = useToast()
  const [options, setOptions] = useState<Option[] | null>(null)
  const [main, setMain] = useState<Main>(null)
  const [pick, setPick] = useState<string>(AUTO)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const r = await fetch('/api/tutor/main-subject', { cache: 'no-store' })
        const j = (await r.json().catch(() => ({}))) as { options?: Option[]; main?: Main }
        if (!live) return
        setOptions(r.ok ? (j.options ?? []) : [])
        setMain(j.main ?? null)
        setPick(j.main?.hand ? String(j.main.masterId) : AUTO)
      } catch {
        if (live) setOptions([])
      }
    })()
    return () => {
      live = false
    }
  }, [])

  const chosenLabel = options?.find((o) => o.masterId === main?.masterId)?.label ?? null

  const save = async () => {
    if (busy) return
    setBusy(true)
    try {
      const r = await fetch('/api/tutor/main-subject', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ masterId: pick === AUTO ? null : Number(pick) }),
      })
      const j = (await r.json().catch(() => ({}))) as { main?: Main; error?: string }
      if (!r.ok) {
        toast.error(j.error ?? 'That did not save. Please try again.')
        return
      }
      setMain(j.main ?? null)
      toast.success(pick === AUTO ? 'We will choose your main subject from your profile.' : 'Main subject saved.')
    } catch {
      toast.error('We could not reach TutorMint. Check your internet connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  if (options === null) return <p className="text-xs text-gray-600">Loading your subjects…</p>
  if (options.length === 0) return <p className="text-xs text-gray-600">Add your subjects first, then choose your main subject here.</p>

  return (
    <div className="space-y-2" data-main-subject-card="">
      <p className="text-xs leading-relaxed text-slate-700">
        Your main subject leads your profile title, your first subject and your posts.
        {chosenLabel ? (
          <>
            {' '}
            Now: <span className="font-bold text-tm-navy">{chosenLabel}</span>
            {main?.hand ? ' (your choice)' : ' (chosen from your profile)'}.
          </>
        ) : null}
      </p>
      <label className="block space-y-1">
        <span className="block text-[11px] font-bold text-gray-600">Main subject</span>
        <select
          value={pick}
          onChange={(e) => setPick(e.target.value)}
          className="min-h-[44px] w-full rounded-xl border border-gray-200 bg-white px-3 text-sm text-slate-800"
        >
          <option value={AUTO}>Choose for me from my profile</option>
          {options.map((o) => (
            <option key={o.masterId} value={String(o.masterId)}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        onClick={() => void save()}
        disabled={busy}
        className="inline-flex min-h-[44px] items-center rounded-xl bg-tm-navy px-4 text-xs font-bold text-white hover:bg-tm-navy-hover disabled:opacity-60"
      >
        {busy ? 'Saving…' : 'Save main subject'}
      </button>
    </div>
  )
}
