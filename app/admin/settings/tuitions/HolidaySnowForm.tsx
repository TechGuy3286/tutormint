'use client'

// Settings → Seasonal → "Holiday snowfall" (PR-41 Part A) and "Holiday
// fireworks" (PR-50): On / Off each. Owner only — the server refuses anyone
// else. Both default On. The light snowfall shows from 15 December to
// 2 January (Pakistan time); the fireworks until 2 January 2027 23:59 only.
// Both on public pages and member dashboards; Off means nothing loads at all.
// PR-51: the two switches now sit in the Winter & New Year card of
// "Seasonal themes" (SeasonalThemesForm); this section is no longer rendered.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useToast } from '@/components/ui/Toast'
import { adminFetch } from '@/components/admin/adminFetch'

export function SeasonalSwitch({
  label,
  help,
  route,
  initial,
  onWord,
}: {
  label: string
  help: string
  route: string
  initial: boolean
  onWord: string
}) {
  const router = useRouter()
  const toast = useToast()
  const [on, setOn] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async (next: boolean) => {
    if (busy || next === on) return
    setBusy(true)
    setError(null)
    const { ok, data } = await adminFetch<{ error?: string }>(route, {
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
    toast.success(`${onWord} ${next ? 'on' : 'off'}.`)
    router.refresh()
  }

  const btn = (value: boolean, text: string) => (
    <button
      type="button"
      onClick={() => save(value)}
      disabled={busy}
      aria-pressed={on === value}
      className={`min-h-[44px] min-w-[72px] rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-60 ${
        on === value ? 'bg-tm-navy text-white' : 'border border-gray-300 bg-white text-slate-700'
      }`}
    >
      {text}
    </button>
  )

  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <p className="text-xs font-bold text-slate-800">{label}</p>
        <p className="text-[11px] text-gray-600">{help}</p>
      </div>
      <div className="flex gap-2" role="group" aria-label={label}>
        {btn(true, 'On')}
        {btn(false, 'Off')}
      </div>
      {error && <p className="text-xs font-bold text-tm-red">{error}</p>}
    </div>
  )
}

export default function HolidaySnowForm({ initial, fireworks }: { initial: boolean; fireworks: boolean }) {
  return (
    <section className="space-y-4 rounded-2xl border border-gray-200 bg-white p-4" data-seasonal-settings="">
      <h2 className="text-sm font-black text-tm-navy">Seasonal</h2>
      <SeasonalSwitch
        label="Holiday snowfall"
        help="A light snowfall on public pages and member dashboards, every year from 15 December to 2 January (Pakistan time). Never in admin, sign-in, sign-up, onboarding or payment screens. Off: nothing loads."
        route="/api/admin/settings/holiday-snowfall"
        initial={initial}
        onWord="Holiday snowfall is"
      />
      <SeasonalSwitch
        label="Holiday fireworks"
        help="Small, soft New Year fireworks with the snow, until 2 January 2027 23:59 (Pakistan time), then off by themselves. Same pages as the snow, and never on the documents page. Off: nothing loads."
        route="/api/admin/settings/holiday-fireworks"
        initial={fireworks}
        onWord="Holiday fireworks are"
      />
    </section>
  )
}
