'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

import { adminFetch } from '@/components/admin/adminFetch'
import { useToast } from '@/components/ui/Toast'

// PR-28 Part C — the Owner moves one paid tutor's credit to another staff
// member, or to Organic, with a reason (logged in Audit as
// staff_credit.reassign). The API refuses anyone but the Owner.

export default function ReassignCredit({ paymentId, currentStaffId, staff }: { paymentId: string; currentStaffId: string; staff: { id: string; name: string }[] }) {
  const router = useRouter()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [to, setTo] = useState(currentStaffId)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="min-h-[40px] text-[11px] font-bold text-tm-navy hover:underline">
        Reassign credit
      </button>
    )
  }

  const save = async () => {
    setBusy(true)
    const { ok, data } = await adminFetch<{ error?: string }>('/api/admin/team-activity/credits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reassign', paymentId, staffId: to === 'organic' ? null : to, reason }),
    })
    setBusy(false)
    if (!ok) {
      toast.error(data?.error ?? 'That did not save. Please try again.')
      return
    }
    toast.success('Credit reassigned.')
    setOpen(false)
    router.refresh()
  }

  return (
    <div className="space-y-2 rounded-xl border border-gray-200 bg-tm-bg p-2">
      <label className="block space-y-0.5">
        <span className="text-[10px] font-bold text-gray-600">Credit to</span>
        <select value={to} onChange={(e) => setTo(e.target.value)} className="min-h-[40px] w-full rounded-lg border border-gray-200 bg-white px-2 text-xs">
          {staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
          <option value="organic">Organic (nobody)</option>
        </select>
      </label>
      <label className="block space-y-0.5">
        <span className="text-[10px] font-bold text-gray-600">Reason</span>
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={600} className="min-h-[40px] w-full rounded-lg border border-gray-200 bg-white px-2 text-xs" />
      </label>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={save}
          disabled={busy || reason.trim().length < 3 || to === currentStaffId}
          className="min-h-[40px] rounded-lg bg-tm-navy px-3 text-[11px] font-bold text-white disabled:bg-gray-300"
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="min-h-[40px] rounded-lg border border-gray-200 px-3 text-[11px] font-bold text-slate-700">
          Cancel
        </button>
      </div>
    </div>
  )
}
