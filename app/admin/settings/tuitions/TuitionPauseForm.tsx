'use client'

// "Pause open tuitions after ___ days" (PR-31 Part A). Saving is two steps:
// Preview shows what the next check would do at the new number ("X open
// tuitions will pause on the next check" / "No open tuition reopens
// automatically"), then Save. Owner only — the server refuses anyone else.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useToast } from '@/components/ui/Toast'
import { adminFetch } from '@/components/admin/adminFetch'

type Preview = { direction: 'lower' | 'raise' | 'same'; wouldPause: number; message: string }

export default function TuitionPauseForm({ initial, min, max }: { initial: number; min: number; max: number }) {
  const router = useRouter()
  const toast = useToast()
  const [saved, setSaved] = useState(initial)
  const [value, setValue] = useState(String(initial))
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const n = /^\d+$/.test(value.trim()) ? Number(value.trim()) : NaN
  const valid = Number.isInteger(n) && n >= min && n <= max

  const ask = async () => {
    if (!valid) return
    setBusy(true)
    setError(null)
    const { ok, data } = await adminFetch<{ error?: string; preview?: Preview }>(`/api/admin/settings/tuition-pause?days=${n}`)
    setBusy(false)
    if (!ok || !data?.preview) {
      setError(data?.error ?? 'Could not check that. Please try again.')
      return
    }
    setPreview(data.preview)
  }

  const save = async () => {
    if (!valid) return
    setBusy(true)
    setError(null)
    const { ok, data } = await adminFetch<{ error?: string; to?: number }>('/api/admin/settings/tuition-pause', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: n }),
    })
    setBusy(false)
    if (!ok) {
      setError(data?.error ?? 'That did not save. Please try again.')
      return
    }
    setSaved(n)
    setPreview(null)
    toast.success(`Saved. Open tuitions now pause after ${n} days.`)
    router.refresh()
  }

  return (
    <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4">
      <label className="block space-y-1 text-xs font-bold text-slate-800">
        <span>Pause open tuitions after</span>
        <span className="flex items-center gap-2">
          <input
            type="number"
            inputMode="numeric"
            min={min}
            max={max}
            step={1}
            value={value}
            onChange={(e) => {
              setValue(e.target.value)
              setPreview(null)
            }}
            className="min-h-[44px] w-24 rounded-xl border border-gray-300 px-3 text-sm font-bold text-tm-navy"
            aria-describedby="pause-days-help"
          />
          <span>days</span>
        </span>
      </label>
      <p id="pause-days-help" className="text-[11px] text-gray-600">
        A whole number from {min} to {max}. Now: {saved} days. Measured from the date each tuition was posted or last reopened.
      </p>
      {!valid && value.trim() !== '' && <p className="text-xs font-bold text-tm-red">Enter a whole number from {min} to {max}.</p>}

      {preview && (
        <p
          className={`rounded-xl p-3 text-xs font-bold ${preview.direction === 'lower' && preview.wouldPause > 0 ? 'bg-tm-tint-gold text-tm-gold-ink' : 'bg-tm-tint-navy text-tm-navy'}`}
          data-pause-preview=""
        >
          {preview.message}
        </p>
      )}
      {error && <p className="text-xs font-bold text-tm-red">{error}</p>}

      <div className="flex flex-wrap gap-2">
        {!preview ? (
          <button
            type="button"
            onClick={ask}
            disabled={!valid || busy || n === saved}
            className="min-h-[44px] rounded-xl bg-tm-navy px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
          >
            {busy ? 'Checking…' : 'Preview the change'}
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={save}
              disabled={!valid || busy}
              className="min-h-[44px] rounded-xl bg-tm-navy px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
            >
              {busy ? 'Saving…' : `Save ${n} days`}
            </button>
            <button
              type="button"
              onClick={() => setPreview(null)}
              disabled={busy}
              className="min-h-[44px] rounded-xl border border-gray-300 px-4 py-2 text-xs font-bold text-slate-700"
            >
              Cancel
            </button>
          </>
        )}
      </div>
    </section>
  )
}
