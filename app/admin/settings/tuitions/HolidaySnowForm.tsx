'use client'

// Settings → Seasonal → "Holiday snowfall": On / Off (PR-41 Part A). Owner
// only — the server refuses anyone else. Default On. The light snowfall shows
// from 15 December to 2 January (Pakistan time) on public pages and member
// dashboards; Off means nothing loads at all.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useToast } from '@/components/ui/Toast'
import { adminFetch } from '@/components/admin/adminFetch'

export default function HolidaySnowForm({ initial }: { initial: boolean }) {
  const router = useRouter()
  const toast = useToast()
  const [on, setOn] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async (next: boolean) => {
    if (busy || next === on) return
    setBusy(true)
    setError(null)
    const { ok, data } = await adminFetch<{ error?: string }>('/api/admin/settings/holiday-snowfall', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ on: next }),
    })
    setBusy(false)
    if (!ok) {
      setError(data?.error ?? 'That did not save. Please try again.')
      return
    }
    setOn(next)
    toast.success(next ? 'Holiday snowfall is on.' : 'Holiday snowfall is off.')
    router.refresh()
  }

  const btn = (value: boolean, label: string) => (
    <button
      type="button"
      onClick={() => save(value)}
      disabled={busy}
      aria-pressed={on === value}
      className={`min-h-[44px] min-w-[72px] rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-60 ${
        on === value ? 'bg-tm-navy text-white' : 'border border-gray-300 bg-white text-slate-700'
      }`}
    >
      {label}
    </button>
  )

  return (
    <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4" data-seasonal-settings="">
      <h2 className="text-sm font-black text-tm-navy">Seasonal</h2>
      <div className="space-y-1">
        <p className="text-xs font-bold text-slate-800">Holiday snowfall</p>
        <p className="text-[11px] text-gray-600">
          A light snowfall on public pages and member dashboards, every year from 15 December to 2 January (Pakistan
          time). Never in admin, sign-in, sign-up, onboarding or payment screens. Off: nothing loads.
        </p>
      </div>
      <div className="flex gap-2" role="group" aria-label="Holiday snowfall">
        {btn(true, 'On')}
        {btn(false, 'Off')}
      </div>
      {error && <p className="text-xs font-bold text-tm-red">{error}</p>}
    </section>
  )
}
