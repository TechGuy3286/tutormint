'use client'

// Admin → Seasonal themes (PR-51 Part C; PR-53 its own page). Owner only — the
// page, the routes and the database refuse anyone else.
//
// First the "Default (everyday)" row: the colours of the two homepage buttons
// whenever no theme is active (it starts as exactly today's look). Then one
// card per theme: its status ("Active now", "Scheduled: <dates>", "Off",
// "Off until dates are set"), On / Off (disabled until a theme has dates),
// the real start and end (Pakistan time — the current or next run, never an
// empty box while it has dates) with "Repeats every year", the button colours
// (presets or two custom colours; text, edge, hover, pressed, focus ring and
// icon tile are made from each colour), the greeting strip, the effect
// switches, Preview (the chosen colours, the Owner's session only, before
// Save) and Save. Winter keeps the PR-41 / PR-50 switches (snowfall, fireworks).

import { useId, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useToast } from '@/components/ui/Toast'
import { adminFetch } from '@/components/admin/adminFetch'
import { SeasonalSwitch } from '../tuitions/HolidaySnowForm'
import {
  BUTTON_PRESETS,
  DEFAULT_YEARLY,
  EFFECT_LABEL,
  EVERYDAY_PREVIEW_ID,
  PRESET_LABEL,
  PRESET_PAIR,
  STRIP_ICONS,
  STRIP_ICON_LABEL,
  STRIP_TEXT_MAX,
  THEME_EFFECTS,
  THEME_IDS,
  THEME_LABEL,
  THEME_PRIORITY,
  choicePair,
  choiceProblem,
  normHex,
  shownWindow,
  stripTextProblem,
  themeStatus,
  windowProblem,
  yearlyOccurrence,
  type ButtonChoice,
  type ButtonPair,
  type PresetId,
  type StripIcon,
  type ThemeId,
  type ThemeSetting,
  type ThemeSettings,
} from '@/lib/seasonalThemesCore'

const BTN = 'min-h-[44px] rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-60'
const ROUTE = '/api/admin/settings/seasonal-themes'
const EVERYDAY_LABEL = 'Default (everyday)'
/** How long a saved change takes to reach every visitor (memo 60 s + the stylesheet's CDN 5 min + browser 60 s). */
const REACH_NOTE = 'Visitors see a saved change within about 7 minutes (no deploy needed).'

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

/** The two buttons as they will look (the fill, text, border and darker bottom edge). */
function PairSample({ pair }: { pair: ButtonPair }) {
  const one = (b: ButtonPair['primary'], text: string) => (
    <span
      className="inline-flex min-h-[40px] items-center rounded-xl px-3 text-xs font-bold"
      style={{
        backgroundColor: b.bg,
        color: b.fg,
        boxShadow: `inset 0 -3px 0 ${b.edge}${b.border ? `, inset 0 0 0 2px ${b.border}` : ''}`,
      }}
    >
      {text}
    </span>
  )
  return (
    <div className="flex flex-wrap gap-2" data-pair-sample="">
      {one(pair.primary, 'Find Tutors / Teachers')}
      {one(pair.secondary, 'Find Tuitions / Jobs')}
    </div>
  )
}

/** Presets + Custom (two colour pickers with hex input). */
function ButtonColoursPicker({ value, onChange, disabled }: { value: ButtonChoice; onChange: (c: ButtonChoice) => void; disabled?: boolean }) {
  const group = useId()
  const [hex1, setHex1] = useState(value.c1)
  const [hex2, setHex2] = useState(value.c2)
  const setCustom = (c1: string, c2: string) => {
    setHex1(c1)
    setHex2(c2)
    onChange({ preset: 'custom', c1: normHex(c1) ?? c1, c2: normHex(c2) ?? c2 })
  }
  const swatch = (hex: string, extra = '') => <span aria-hidden="true" className={`inline-block h-4 w-4 rounded ${extra}`} style={{ backgroundColor: hex }} />
  return (
    <div className="space-y-2 rounded-lg bg-slate-50 p-2" data-button-colours="">
      <p className="text-[11px] font-bold text-slate-800">Button colours</p>
      <div className="grid gap-1 sm:grid-cols-2" role="radiogroup" aria-label="Button colours">
        {BUTTON_PRESETS.map((p: PresetId) => (
          <label key={p} className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg px-2 text-xs text-slate-800">
            <input
              type="radio"
              name={group}
              checked={value.preset === p}
              disabled={disabled}
              onChange={() => {
                setHex1(PRESET_PAIR[p].primary.bg)
                setHex2(PRESET_PAIR[p].secondary.bg)
                onChange({ preset: p, c1: PRESET_PAIR[p].primary.bg, c2: PRESET_PAIR[p].secondary.bg })
              }}
            />
            {swatch(PRESET_PAIR[p].primary.bg)}
            {swatch(PRESET_PAIR[p].secondary.bg, PRESET_PAIR[p].secondary.border ? 'ring-1 ring-slate-500' : '')}
            <span>{PRESET_LABEL[p]}</span>
          </label>
        ))}
        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg px-2 text-xs text-slate-800">
          <input type="radio" name={group} checked={value.preset === 'custom'} disabled={disabled} onChange={() => setCustom(hex1, hex2)} />
          <span>Custom</span>
        </label>
      </div>
      {value.preset === 'custom' && (
        <div className="grid gap-2 sm:grid-cols-2">
          {(
            [
              ['Find Tutors / Teachers', hex1, (v: string) => setCustom(v, hex2)],
              ['Find Tuitions / Jobs', hex2, (v: string) => setCustom(hex1, v)],
            ] as const
          ).map(([label, hex, set]) => (
            <label key={label} className="space-y-1 text-[11px] font-bold text-slate-700">
              <span>{label}</span>
              <span className="flex items-center gap-2">
                <input
                  type="color"
                  value={(normHex(hex) ?? value.c1).toLowerCase()}
                  onChange={(e) => set(e.target.value.toUpperCase())}
                  disabled={disabled}
                  aria-label={`${label} colour`}
                  className="h-11 w-14 cursor-pointer rounded-lg border border-gray-300 bg-white"
                />
                <input
                  value={hex}
                  onChange={(e) => set(e.target.value)}
                  disabled={disabled}
                  maxLength={7}
                  placeholder="#RRGGBB"
                  aria-label={`${label} hex`}
                  className="min-h-[44px] w-full rounded-xl border border-gray-300 px-3 font-mono text-xs font-normal"
                />
              </span>
            </label>
          ))}
        </div>
      )}
      {!choiceProblem(value) && <PairSample pair={choicePair(value)} />}
    </div>
  )
}

async function startPreview(theme: ThemeId | typeof EVERYDAY_PREVIEW_ID, buttons: ButtonChoice): Promise<{ ok: boolean; error?: string; href?: string }> {
  const { ok, data } = await adminFetch<{ error?: string; href?: string }>(`${ROUTE}/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ theme, buttons }),
  })
  return { ok, error: data?.error, href: data?.href }
}

function EverydayCard({ initial, themeActive }: { initial: ButtonChoice; themeActive: ThemeId | null }) {
  const router = useRouter()
  const toast = useToast()
  const [buttons, setButtons] = useState<ButtonChoice>(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const problem = choiceProblem(buttons)

  const save = async () => {
    if (busy || problem) return
    setBusy(true)
    setError(null)
    const { ok, data } = await adminFetch<{ error?: string; changed?: string[] }>(ROUTE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: EVERYDAY_PREVIEW_ID, buttons }),
    })
    setBusy(false)
    if (!ok) return setError(data?.error ?? 'That did not save. Please try again.')
    toast.success(data?.changed?.length ? `${EVERYDAY_LABEL} saved.` : 'Nothing changed.')
    router.refresh()
  }
  const preview = async () => {
    if (problem) return
    setBusy(true)
    const r = await startPreview(EVERYDAY_PREVIEW_ID, buttons)
    setBusy(false)
    if (!r.ok) return toast.error(r.error ?? 'The preview did not start.')
    toast.success(`Previewing ${EVERYDAY_LABEL} in a new tab — only you see it.`)
    window.open(r.href ?? '/', '_blank', 'noopener')
  }

  return (
    <section className="space-y-3 rounded-xl border-2 border-tm-navy/20 p-3" data-everyday-card="">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-black text-tm-navy">{EVERYDAY_LABEL}</h3>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${themeActive ? 'bg-slate-100 text-slate-700' : 'bg-tm-tint-green text-tm-green-deep'}`}
          data-theme-status=""
        >
          {themeActive ? `Resumes after ${THEME_LABEL[themeActive]}` : 'Active now'}
        </span>
      </header>
      <p className="text-[11px] text-gray-600">
        The colours of the two homepage buttons (&quot;Find Tutors / Teachers&quot; and &quot;Find Tuitions / Jobs&quot;) whenever no theme is active.
        A theme overrides it during its dates; then the site returns to this pair.
      </p>
      <ButtonColoursPicker value={buttons} onChange={setButtons} disabled={busy} />
      {(error || problem) && <p className="text-xs font-bold text-tm-red">{error ?? problem}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void save()} disabled={busy || !!problem} className={`${BTN} bg-tm-navy text-white`}>
          Save
        </button>
        <button type="button" onClick={() => void preview()} disabled={busy || !!problem} className={`${BTN} border border-tm-navy bg-white text-tm-navy`}>
          Preview
        </button>
      </div>
    </section>
  )
}

function ThemeCard({
  id,
  initial,
  active,
  snow,
  fireworks,
  nowMs,
}: {
  id: ThemeId
  initial: ThemeSetting
  active: ThemeId | null
  snow: boolean
  fireworks: boolean
  nowMs: number
}) {
  const router = useRouter()
  const toast = useToast()
  const shown = shownWindow(id, initial, nowMs)
  const yearlyDefault = DEFAULT_YEARLY[id]
  const [on, setOn] = useState(initial.on)
  const [start, setStart] = useState(shown?.start ?? '')
  const [end, setEnd] = useState(shown?.end ?? '')
  const [repeat, setRepeat] = useState(initial.repeat)
  const [buttons, setButtons] = useState<ButtonChoice>(initial.buttons)
  const [stripOn, setStripOn] = useState(initial.strip.on)
  const [text, setText] = useState(initial.strip.text)
  const [icon, setIcon] = useState<StripIcon>(initial.strip.icon)
  const [effects, setEffects] = useState({ sparkle: initial.effects.sparkle !== false, bunting: initial.effects.bunting !== false })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const typed = !!(start || end)
  const win = typed ? { start, end } : null
  // Ramadan and the Eids have no default dates: the switch waits for both.
  const hasDates = (!!start && !!end) || (!typed && !!yearlyDefault)
  const problem = (typed ? windowProblem(win) : null) ?? stripTextProblem(text) ?? choiceProblem(buttons)
  const status = themeStatus(id, initial, active, nowMs)

  const save = async () => {
    if (busy || problem) return
    setBusy(true)
    setError(null)
    const { ok, data } = await adminFetch<{ error?: string; changed?: string[] }>(ROUTE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: id, on: hasDates ? on : initial.on, window: win, repeat, buttons, strip: { on: stripOn, text, icon }, effects }),
    })
    setBusy(false)
    if (!ok) return setError(data?.error ?? 'That did not save. Please try again.')
    toast.success(data?.changed?.length ? `${THEME_LABEL[id]} saved.` : 'Nothing changed.')
    router.refresh()
  }

  const preview = async () => {
    if (choiceProblem(buttons)) return
    setBusy(true)
    const r = await startPreview(id, buttons)
    setBusy(false)
    if (!r.ok) return toast.error(r.error ?? 'The preview did not start.')
    toast.success(`Previewing ${THEME_LABEL[id]} in a new tab — only you see it.`)
    window.open(r.href ?? '/', '_blank', 'noopener')
  }

  const useDefaultDates = () => {
    if (!yearlyDefault) return
    const w = yearlyOccurrence(yearlyDefault, nowMs)
    setStart(w.start)
    setEnd(w.end)
    setRepeat(true)
  }

  const statusTone =
    status.kind === 'active' ? 'bg-tm-tint-green text-tm-green-deep' : status.kind === 'scheduled' ? 'bg-tm-tint-navy text-tm-navy' : 'bg-slate-100 text-slate-700'
  const fx = THEME_EFFECTS[id]
  return (
    <section className="space-y-3 rounded-xl border border-gray-200 p-3" data-theme-card={id}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-black text-tm-navy">{THEME_LABEL[id]}</h3>
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusTone}`} data-theme-status={status.kind}>
          {status.text}
        </span>
      </header>
      <div className="space-y-1">
        <OnOff label={`${THEME_LABEL[id]} on or off`} on={hasDates ? on : false} onChange={setOn} disabled={busy || !hasDates} />
        {!hasDates && <p className="text-[11px] text-gray-600">Enter both dates to switch this theme on.</p>}
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-[11px] font-bold text-slate-700">
          <span>Start (Pakistan time)</span>
          <input
            type="datetime-local"
            value={start}
            onChange={(e) => setStart(e.target.value)}
            data-theme-start=""
            className="min-h-[44px] w-full rounded-xl border border-gray-300 px-3 text-xs font-normal"
          />
        </label>
        <label className="space-y-1 text-[11px] font-bold text-slate-700">
          <span>End (Pakistan time)</span>
          <input
            type="datetime-local"
            value={end}
            onChange={(e) => setEnd(e.target.value)}
            data-theme-end=""
            className="min-h-[44px] w-full rounded-xl border border-gray-300 px-3 text-xs font-normal"
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-xs font-bold text-slate-800">
          <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} disabled={busy} />
          Repeats every year
        </label>
        {yearlyDefault && (
          <button type="button" onClick={useDefaultDates} className="min-h-[44px] text-[11px] font-bold text-tm-navy underline-offset-2 hover:underline">
            Use the usual dates
          </button>
        )}
      </div>

      <ButtonColoursPicker value={buttons} onChange={setButtons} disabled={busy} />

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
        <button type="button" onClick={() => void preview()} disabled={busy || !!choiceProblem(buttons)} className={`${BTN} border border-tm-navy bg-white text-tm-navy`}>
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
  nowMs,
}: {
  settings: ThemeSettings
  active: ThemeId | null
  snow: boolean
  fireworks: boolean
  nowMs: number
}) {
  return (
    <section className="space-y-4 rounded-2xl border border-gray-200 bg-white p-4" data-seasonal-settings="">
      <header className="space-y-1">
        <h1 className="text-lg font-black text-tm-navy">Seasonal themes</h1>
        <p className="text-[11px] text-gray-600">
          A theme changes only the main buttons&apos; colours, adds a greeting strip and light effects on public pages and member dashboards — never in
          admin, sign-in, sign-up, onboarding, payment or document screens. {EVERYDAY_LABEL} is used whenever no theme is active. If two overlap:{' '}
          {THEME_PRIORITY.map((t) => THEME_LABEL[t]).join(', ')}. {REACH_NOTE}
        </p>
        <p className="text-xs font-bold text-slate-800" data-active-theme="">
          Active now: {active ? THEME_LABEL[active] : EVERYDAY_LABEL}
        </p>
      </header>
      <EverydayCard initial={settings.everyday} themeActive={active} />
      {THEME_IDS.map((id) => (
        <ThemeCard key={id} id={id} initial={settings[id]} active={active} snow={snow} fireworks={fireworks} nowMs={nowMs} />
      ))}
    </section>
  )
}
