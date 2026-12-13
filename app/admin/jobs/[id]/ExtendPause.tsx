'use client'

// The pause date of an OPEN tuition and, for the Owner only, "Extend by 7
// days" (PR-31 Part A). The server refuses everyone else (403); the button is
// not even drawn for them. The global setting is unchanged; only this tuition's
// pause date moves, and the new date is shown at once.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useToast } from '@/components/ui/Toast'
import { adminFetch } from '@/components/admin/adminFetch'
import { formatDate } from '@/lib/datetime'
import { EXTEND_STEP_DAYS } from '@/lib/tuitionStatus'

export default function ExtendPause({ jobId, pauseAt, extendedDays, canExtend }: { jobId: string; pauseAt: string; extendedDays: number; canExtend: boolean }) {
  const router = useRouter()
  const toast = useToast()
  const [at, setAt] = useState(pauseAt)
  const [ext, setExt] = useState(extendedDays)
  const [busy, setBusy] = useState(false)

  const extend = async () => {
    setBusy(true)
    const { ok, data } = await adminFetch<{ error?: string; pauseAt?: string; extendDays?: number }>('/api/admin/jobs/extend-pause', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId }),
    })
    setBusy(false)
    if (!ok || !data?.pauseAt) {
      toast.error(data?.error ?? 'That did not save. Please try again.')
      return
    }
    setAt(data.pauseAt)
    setExt(data.extendDays ?? ext + EXTEND_STEP_DAYS)
    toast.success(`Extended. This tuition now pauses on ${formatDate(data.pauseAt)}.`)
    router.refresh()
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700" data-extend-pause="">
      <span>
        Pauses automatically on <strong className="text-tm-navy">{formatDate(at)}</strong>
        {ext > 0 && <span className="text-gray-600"> · extended by {ext} days</span>}
      </span>
      {canExtend && (
        <button
          type="button"
          onClick={extend}
          disabled={busy}
          className="min-h-[44px] rounded-xl border border-tm-navy px-3 py-2 text-xs font-bold text-tm-navy hover:bg-tm-tint-navy disabled:opacity-60"
        >
          {busy ? 'Extending…' : `Extend by ${EXTEND_STEP_DAYS} days`}
        </button>
      )}
    </div>
  )
}
