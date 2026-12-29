'use client'

import { useState } from 'react'
import { useToast } from '@/components/ui/Toast'
import { adminFetch } from '@/components/admin/adminFetch'
import { MAX_DOCS_DUE_DAYS, MIN_DOCS_DUE_DAYS } from '@/lib/docPeriodCore'

// PR-42: "Documents due within ___ days" — tutors who sign up from 1 Jan 2027
// pay first and upload their CNIC number and both photos within these days.
export default function DocsDueForm({ initial }: { initial: number }) {
  const toast = useToast()
  const [days, setDays] = useState(String(initial))
  const [saved, setSaved] = useState(initial)
  const [busy, setBusy] = useState(false)
  const n = Number(days)
  const valid = Number.isInteger(n) && n >= MIN_DOCS_DUE_DAYS && n <= MAX_DOCS_DUE_DAYS
  const save = async () => {
    if (!valid || n === saved) return
    setBusy(true)
    const { ok, data } = await adminFetch<{ error?: string }>('/api/admin/settings/docs-due', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: n }),
    })
    setBusy(false)
    if (!ok) return void toast.error(data?.error ?? 'That did not save. Please try again.')
    setSaved(n)
    toast.success(`Saved: documents due within ${n} days.`)
  }
  return (
    <section data-docs-due-setting="" className="space-y-2 rounded-2xl border border-gray-200 bg-white p-4">
      <h2 className="text-sm font-black text-tm-navy">Documents after payment</h2>
      <p className="text-xs text-gray-600">
        Tutors who sign up from 1 Jan 2027 pay first and get the Verified badge at once. They must upload their CNIC
        number and both photos within this many days of paying, or their account is paused until they do. A change
        applies to fees paid from now on; a due date already set never changes.
      </p>
      <label className="flex flex-wrap items-center gap-2 text-sm font-bold text-tm-navy">
        Documents due within
        <input
          type="number"
          inputMode="numeric"
          min={MIN_DOCS_DUE_DAYS}
          max={MAX_DOCS_DUE_DAYS}
          value={days}
          onChange={(e) => setDays(e.target.value)}
          className="h-11 w-20 rounded-xl border border-gray-300 px-3 text-center text-sm"
          aria-describedby="docs-due-hint"
        />
        days
      </label>
      <p id="docs-due-hint" className="text-[11px] text-gray-600">
        Whole days, {MIN_DOCS_DUE_DAYS} to {MAX_DOCS_DUE_DAYS}. Default 15.
      </p>
      <button
        type="button"
        onClick={() => void save()}
        disabled={busy || !valid || n === saved}
        className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-tm-navy px-5 text-xs font-bold text-white disabled:opacity-50"
      >
        {busy ? 'Saving…' : 'Save'}
      </button>
    </section>
  )
}
