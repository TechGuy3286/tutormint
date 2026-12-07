'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

import { adminFetch } from '@/components/admin/adminFetch'
import { useToast } from '@/components/ui/Toast'

// PR-28 Part C.3 — the Owner's private "realistic" target for one staff member
// and month (e.g. 600–700 for an official 1,000). Rendered for the Owner only;
// the API refuses everyone else (403 + the Owner is alerted). Staff never see it.

export default function RealisticTargetInput({ staffId, month, value }: { staffId: string; month: string; value: number | null }) {
  const router = useRouter()
  const toast = useToast()
  const [v, setV] = useState(value == null ? '' : String(value))
  const [busy, setBusy] = useState(false)

  const save = async () => {
    setBusy(true)
    const { ok, data } = await adminFetch<{ error?: string }>('/api/admin/team-activity/credits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'realistic', staffId, month, target: v }),
    })
    setBusy(false)
    if (!ok) {
      toast.error(data?.error ?? 'That did not save. Please try again.')
      return
    }
    toast.success('Realistic target saved.')
    router.refresh()
  }

  return (
    <div className="flex flex-wrap items-end gap-2 pt-1">
      <label className="space-y-0.5">
        <span className="block text-[10px] font-bold text-gray-600">Realistic target (private)</span>
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={10000}
          value={v}
          onChange={(e) => setV(e.target.value)}
          className="min-h-[40px] w-28 rounded-lg border border-gray-200 px-2 text-xs"
        />
      </label>
      <button
        type="button"
        onClick={save}
        disabled={busy || v.trim() === ''}
        className="min-h-[40px] rounded-lg bg-tm-navy px-3 text-[11px] font-bold text-white disabled:bg-gray-300"
      >
        {busy ? 'Saving…' : 'Save'}
      </button>
    </div>
  )
}
