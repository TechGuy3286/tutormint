'use client'

import { useState } from 'react'
import { rejectionReasonProblem } from '@/lib/paymentFiltersCore'
import { useRouter } from 'next/navigation'
import { Check, X } from 'lucide-react'

import { adminFetch } from '@/components/admin/adminFetch'
import { useToast } from '@/components/ui/Toast'
import { useConfirm } from '@/components/ui/ConfirmDialog'
import { useAdminReadOnly } from '@/components/admin/ReadOnly'

// Approve / reject a bank-or-wallet transfer that is waiting for approval
// (PR98 §4). Approval activates the plan via the audited admin path; rejection
// needs a reason the member reads. Both go through adminFetch, so the
// fresh-password prompt is handled in one place.

export default function PaymentDecide({
  paymentId,
  payerName,
}: {
  paymentId: string
  payerName: string
}) {
  const router = useRouter()
  const toast = useToast()
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const readOnly = useAdminReadOnly()

  // The 10-second Undo (PR-03): only the person who decided, straight after.
  const undo = async () => {
    const r = await adminFetch<{ error?: string; undid?: string }>('/api/admin/payments/undo-decision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentId }),
    })
    if (r.ok) toast.success('Undone. The receipt is waiting for approval again.')
    else toast.error(r.data?.error ?? 'Could not undo.')
    router.refresh()
  }
  const undoAction = { label: 'Undo', ms: 10_000, onClick: () => void undo() }

  const approve = async () => {
    const ok = await confirm({
      title: 'Approve this bank transfer?',
      body: `Check the receipt shows the amount expected, paid into our account. Approving activates it for ${payerName} and notifies them. You can undo it for 10 seconds.`,
      confirmLabel: 'Approve',
    })
    if (!ok) return
    setBusy(true)
    const { ok: done, data } = await adminFetch<{
      error?: string
      credit?: { amountPkr: number; date: string; time: string | null; reference: string | null; senderName: string | null; rounding: number } | null
    }>('/api/admin/payments/decide', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentId, action: 'approve' }),
    })
    setBusy(false)
    if (done) {
      const c = data?.credit
      toast.success(
        c
          ? `Bank transfer approved. Bank credit used: Rs ${c.amountPkr} on ${c.date}${c.time ? ` ${c.time}` : ''}${c.senderName ? ` from ${c.senderName}` : ''}${c.reference ? ` (ref ${c.reference})` : ''}${c.rounding > 0 ? ` · Rs ${c.rounding} rounding` : ''}.`
          : 'Bank transfer approved. It is active and the member has been told. No matching bank credit yet — it will link when the credit arrives.',
        undoAction,
      )
      router.refresh()
    } else {
      toast.error(data?.error ?? 'Could not approve this transfer.')
    }
  }

  const reject = async () => {
    const reason = window.prompt('Why are you rejecting this receipt? The member will see this and can upload a new one.')
    if (reason == null) return
    const problem = rejectionReasonProblem(reason)
    if (problem) {
      toast.error(problem)
      return
    }
    setBusy(true)
    const { ok: done, data } = await adminFetch<{ error?: string }>('/api/admin/payments/decide', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentId, action: 'reject', reason: reason.trim() }),
    })
    setBusy(false)
    if (done) {
      toast.success('Receipt rejected. The member has been told and can upload a new one. The old receipt stays on record.', undoAction)
      router.refresh()
    } else {
      toast.error(data?.error ?? 'Could not reject this transfer.')
    }
  }

  if (readOnly) return null
  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        onClick={approve}
        disabled={busy}
        className="gap-1.5 inline-flex min-h-[44px] items-center rounded-xl bg-tm-green-deep px-4 text-xs font-bold text-white hover:bg-tm-green-deep-hover disabled:opacity-60"
      >
        <Check aria-hidden size={14} />
        Approve
      </button>
      <button
        type="button"
        onClick={reject}
        disabled={busy}
        className="gap-1.5 inline-flex min-h-[44px] items-center rounded-xl border border-tm-red/40 px-4 text-xs font-bold text-tm-red hover:bg-tm-tint-red disabled:opacity-60"
      >
        <X aria-hidden size={14} />
        Reject
      </button>
    </div>
  )
}
