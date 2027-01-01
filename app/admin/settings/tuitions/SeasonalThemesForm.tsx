'use client'

// Settings → Tuition postings → "Seasonal themes" (PR-51 Part C). Owner only —
// the page, the routes and the database refuse anyone else. One card per
// theme: On / Off, start and end (Pakistan time; empty = the default dates,
// every year — none for Ramadan and the Eids), the greeting strip, the effect
// switches, Preview and Save. Default (the brand colours) whenever no theme
// is active. Winter keeps the PR-41 / PR-50 switches (snowfall, fireworks).

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useToast } from '@/components/ui/Toast'
import { adminFetch } from '@/components/admin/adminFetch'
import { SeasonalSwitch } from './HolidaySnowForm'
import {
  EFFECT_LABEL,
  STRIP_ICONS,
  STRIP_ICON_LABEL,
  STRIP_TEXT_MAX,
  THEME_EFFECTS,
  THEME_IDS,
  THEME_LABEL,
  THEME_PRIORITY,
  stripTextProblem,
  windowLabel,
  windowProblem,
  type StripIcon,
  type ThemeId,
  type ThemeSetting,
  type ThemeSettings,
} from '@/lib/seasonalThemesCore'

const BTN = 'min-h-[44px] rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-60'

function OnOff({ label, on, onChange, disabled }: { label: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const b = (v: boolean, text: string) => (
    <button
      type="button"
      onClick={() => onChange(v)}
      disabled={disabled}
      aria-pressed={on === v}
      className={`${BTN} min-w-[64px] ${on === v ? 'bg-tm-navy text-white' : 'border border-gray-300 bg-white text-slate-700'}`}
    >
      {text}
    </button>
  )
  return (
    <div className="flex gap-2" role="group" aria-label={label}>
      {b(true, 'On')}
      {b(false, 'Off')}
    </div>
  )
}

function ThemeCard({ id, initial, active, snow, fireworks }: { id: ThemeId; initial: ThemeSetting; active: boolean; snow: boolean; fireworks: boolean }) {
  const router = useRouter()
  const toast = useToast()
  const [on, setOn] = useState(initial.on)
  const [start, setStart] = useState(initial.window?.start ?? '')
  const [end, setEnd] = useState(initial.window?.end ?? '')
  const [stripOn, setStripOn] = useState(initial.strip.on)
  const [text, setText] = useState(initial.strip.text)
  const [icon, setIcon] = useState<StripIcon>(initial.strip.icon)
  const [effects, setEffects] = useState({ sparkle: initial.effects.sparkle !== false, bunting: initial.effects.bunting !== false })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const custom = !!(start || end)
  const win = custom ? { start, end } : null
  const problem = (custom ? windowProblem(win) : null) ?? stripTextProblem(text)
  const dates = windowLabel(id, { ...initial, window: custom && !windowProblem(win) ? win : null })

  const save = async () => {
    if (busy || problem) return
    setBusy(true)
    setError(null)
    const { ok, data } = await adminFetch<{ error?: string; changed?: string[] }>('/api/admin/settings/seasonal-themes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: id, on, window: win, strip: { on: stripOn, text, icon }, effects }),
    })
    setBusy(false)
    if (!ok) return setError(data?.error ?? 'That did not save. Please try again.')
    toast.success(data?.changed?.length ? `${THEME_LABEL[id]} saved.` : 'Nothing changed.')
    router.refresh()
  }

  const preview = async () => {
    setBusy(true)
    const { ok, data } = await adminFetch<{ error?: string; href?: string }>('/api/admin/settings/seasonal-themes/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: id }),
    })
    setBusy(false)
    if (!ok) return toast.error(data?.error ?? 'The preview did not start.')
    toast.success(`Previewing ${THEME_LABEL[id]} in a new tab — only you see it.`)
    window.open(data?.href ?? '/', '_blank', 'noopener')
  }

  const fx = THEME_EFFECTS[id]
  return (
    <section className="space-y-3 rounded-xl border border-gray-200 p-3" data-theme-card={id}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-black text-tm-navy">{THEME_LABEL[id]}</h3>
        {active && <span className="rounded-full bg-tm-tint-green px-2 py-0.5 text-[10px] font-bold text-tm-green-deep">Active now</span>}
      </header>
      <p className="text-[11px] text-gray-600" data-theme-dates="">
        {dates ?? 'No dates set — this theme never turns on until you enter them.'}
      </p>
      <OnOff label={`${THEME_LABEL[id]} on or off`} on={on} onChange={setOn} disabled={busy} />

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-[11px] font-bold text-slate-700">
          <span>Start (Pakistan time)</span>
          <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} className="min-h-[44px] w-full rounded-xl border border-gray-300 px-3 text-xs font-normal" />
        </label>
        <label className="space-y-1 text-[11px] font-bold text-slate-700">
          <span>End (Pakistan time)</span>
          <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} className="min-h-[44px] w-full rounded-xl border border-gray-300 px-3 text-xs font-normal" />
        </label>
      </div>
      {custom && (
        <button type="button" onClick={() => (setStart(''), setEnd(''))} className="text-[11px] font-bold text-tm-navy underline-offset-2 hover:underline">
          Use the default dates
        </button>
      )}

      <div className="space-y-2 rounded-lg bg-slate-50 p-2">
        <p className="text-[11px] font-bold text-slate-800">Greeting strip</p>
        <OnOff label="Greeting strip on or off" on={stripOn} onChange={setStripOn} disabled={busy} />
        <label className="block space-y-1 text-[11px] font-bold text-slate-700">
          <span>Text (English)</span>
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={STRIP_TEXT_MAX} className="min-h-[44px] w-full rounded-xl border border-gray-300 px-3 text-xs font-normal" />
        </label>
        <label className="block space-y-1 text-[11px] font-bold text-slate-700">
          <span>Icon</span>
          <select value={icon} onChange={(e) => setIcon(e.target.value as StripIcon)} className="min-h-[44px] w-full rounded-xl border border-gray-300 bg-white px-3 text-xs font-normal">
            {STRIP_ICONS.map((i) => (
              <option key={i} value={i}>
                {STRIP_ICON_LABEL[i]}
              </option>
            ))}
          </select>
        </label>
      </div>

      {fx.length > 0 && (
        <div className="space-y-3">
          <p className="text-[11px] font-bold text-slate-800">Effects</p>
          {id === 'winter' ? (
            <>
              <SeasonalSwitch
                label="Holiday snowfall"
                help="A light snowfall while this theme is on. Off: nothing loads."
                route="/api/admin/settings/holiday-snowfall"
                initial={snow}
                onWord="Holiday snowfall is"
              />
              <SeasonalSwitch
                label="Holiday fireworks"
                help="Small, soft New Year fireworks with the snow, until 2 January 2027 23:59 (Pakistan time), then off by themselves. Never on the documents page."
                route="/api/admin/settings/holiday-fireworks"
                initial={fireworks}
                onWord="Holiday fireworks are"
              />
            </>
          ) : (
            fx.map((e) =>
              e === 'sparkle' || e === 'bunting' ? (
                <div key={e} className="space-y-1">
                  <p className="text-xs font-bold text-slate-800">{EFFECT_LABEL[e]}</p>
                  <OnOff label={EFFECT_LABEL[e]} on={effects[e]} onChange={(v) => setEffects((x) => ({ ...x, [e]: v }))} disabled={busy} />
                </div>
              ) : null,
            )
          )}
        </div>
      )}

      {(error || problem) && <p className="text-xs font-bold text-tm-red">{error ?? problem}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void save()} disabled={busy || !!problem} className={`${BTN} bg-tm-navy text-white`}>
          Save
        </button>
        <button type="button" onClick={() => void preview()} disabled={busy} className={`${BTN} border border-tm-navy bg-white text-tm-navy`}>
          Preview
        </button>
      </div>
    </section>
  )
}

export default function SeasonalThemesForm({
  settings,
  active,
  snow,
  fireworks,
}: {
  settings: ThemeSettings
  active: ThemeId | null
  snow: boolean
  fireworks: boolean
}) {
  return (
    <section className="space-y-4 rounded-2xl border border-gray-200 bg-white p-4" data-seasonal-settings="">
      <header className="space-y-1">
        <h2 className="text-sm font-black text-tm-navy">Seasonal themes</h2>
        <p className="text-[11px] text-gray-600">
          A theme changes only the main buttons&apos; colours, adds a greeting strip and light effects on public pages and member dashboards — never in
          admin, sign-in, sign-up, onboarding, payment or document screens. Default (brand colours) whenever no theme is active. If two overlap:{' '}
          {THEME_PRIORITY.map((t) => THEME_LABEL[t]).join(', ')}.
        </p>
        <p className="text-xs font-bold text-slate-800" data-active-theme="">
          Active now: {active ? THEME_LABEL[active] : 'Default (brand colours)'}
        </p>
      </header>
      {THEME_IDS.map((id) => (
        <ThemeCard key={id} id={id} initial={settings[id]} active={active === id} snow={snow} fireworks={fireworks} />
      ))}
    </section>
  )
}
