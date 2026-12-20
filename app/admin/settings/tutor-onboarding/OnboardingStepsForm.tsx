'use client'

// Settings → Tutor onboarding (PR-35 Part A): one switch per step — "Before
// fee" or "After fee". Locked steps show a lock and no switch. Saving is two
// steps: Preview ("X tutors currently stuck in onboarding would reach the fee
// screen sooner"), then Save. Owner only — the server refuses anyone else.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Lock } from 'lucide-react'
import { useToast } from '@/components/ui/Toast'
import { adminFetch } from '@/components/admin/adminFetch'
import { PHASE_LABEL, type OnboardingSplit, type Phase, type SettingRow, type SwitchKey } from '@/lib/onboardingSettingsCore'

type Preview = { sooner: number; later: number; message: string; changes: { key: string; label: string; from: Phase; to: Phase }[] }

export default function OnboardingStepsForm({ initial, rows }: { initial: OnboardingSplit; rows: SettingRow[] }) {
  const router = useRouter()
  const toast = useToast()
  const [saved, setSaved] = useState<OnboardingSplit>(initial)
  const [phases, setPhases] = useState<Record<string, Phase>>({ ...initial })
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const changed = Object.keys(phases).some((k) => phases[k] !== saved[k as SwitchKey])

  const set = (k: string, p: Phase) => {
    setPhases((cur) => ({ ...cur, [k]: p }))
    setPreview(null)
    setError(null)
  }

  const ask = async () => {
    setBusy(true)
    setError(null)
    const { ok, data } = await adminFetch<{ error?: string; preview?: Preview }>('/api/admin/settings/tutor-onboarding', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phases, preview: true }),
    })
    setBusy(false)
    if (!ok || !data?.preview) {
      setError(data?.error ?? 'Could not check that. Please try again.')
      return
    }
    setPreview(data.preview)
  }

  const save = async () => {
    setBusy(true)
    setError(null)
    const { ok, data } = await adminFetch<{ error?: string }>('/api/admin/settings/tutor-onboarding', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phases }),
    })
    setBusy(false)
    if (!ok) {
      setError(data?.error ?? 'That did not save. Please try again.')
      return
    }
    setSaved({ ...(phases as OnboardingSplit) })
    setPreview(null)
    toast.success('Saved. Tutor onboarding now follows these steps.')
    router.refresh()
  }

  return (
    <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4">
      <ol className="divide-y divide-gray-100">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5" data-onboarding-row={r.id}>
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
                {r.kind !== 'switch' && <Lock aria-hidden size={13} className="shrink-0 text-gray-500" />}
                {r.label}
              </p>
              {r.note && <p className="text-[11px] text-gray-600">{r.note}</p>}
            </div>
            {r.kind === 'switch' ? (
              <div role="radiogroup" aria-label={r.label} className="flex shrink-0 overflow-hidden rounded-xl border border-gray-300">
                {(['before', 'after'] as const).map((p) => {
                  const on = phases[r.id] === p
                  return (
                    <button
                      key={p}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={busy}
                      onClick={() => set(r.id, p)}
                      className={`min-h-[44px] px-3 text-xs font-bold ${on ? 'bg-tm-navy text-white' : 'bg-white text-slate-700 hover:bg-tm-bg'}`}
                    >
                      {PHASE_LABEL[p]}
                    </button>
                  )
                })}
              </div>
            ) : (
              <span className="shrink-0 rounded-full bg-tm-bg px-3 py-1 text-[11px] font-bold text-slate-700">
                {r.kind === 'locked' ? 'Before fee' : 'After fee'} · Locked
              </span>
            )}
          </li>
        ))}
      </ol>

      {preview && (
        <div className="space-y-1 rounded-xl bg-tm-tint-navy p-3 text-xs font-bold text-tm-navy" data-onboarding-preview="">
          <p>{preview.message}</p>
          {preview.changes.length > 0 && (
            <ul className="list-disc pl-4 font-semibold">
              {preview.changes.map((c) => (
                <li key={c.key}>
                  {c.label}: {PHASE_LABEL[c.from]} → {PHASE_LABEL[c.to]}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {error && <p className="text-xs font-bold text-tm-red">{error}</p>}

      <div className="flex flex-wrap gap-2">
        {!preview ? (
          <button
            type="button"
            onClick={ask}
            disabled={!changed || busy}
            className="min-h-[44px] rounded-xl bg-tm-navy px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
          >
            {busy ? 'Checking…' : 'Preview the change'}
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={save}
              disabled={busy}
              className="min-h-[44px] rounded-xl bg-tm-navy px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
            >
              {busy ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              onClick={() => setPreview(null)}
              disabled={busy}
              className="min-h-[44px] rounded-xl border border-gray-300 px-4 py-2 text-xs font-bold text-slate-700"
            >
              Back
            </button>
          </>
        )}
        {changed && !busy && (
          <button
            type="button"
            onClick={() => {
              setPhases({ ...saved })
              setPreview(null)
            }}
            className="min-h-[44px] rounded-xl px-3 py-2 text-xs font-bold text-tm-navy hover:underline"
          >
            Undo my changes
          </button>
        )}
      </div>
    </section>
  )
}
