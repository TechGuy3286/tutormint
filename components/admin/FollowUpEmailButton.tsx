'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Mail } from 'lucide-react'

import { adminFetch } from '@/components/admin/adminFetch'
import { followUpLeaves, usePipelineMove, type Moved } from '@/components/admin/PipelineMoves'
import { useToast } from '@/components/ui/Toast'
import { formatDayMonth } from '@/lib/datetime'
import { EMAIL_BUTTON, EMAIL_GAP_MS, emailedLabel } from '@/lib/staffContactCore'

// PR-48 Part B: "Email" on a People card for a tutor or parent with no WhatsApp
// number or verified mobile. The server sends "Finish your TutorMint sign-up"
// (staff never see the address) and records it as a follow-up. After a send the
// button reads "Emailed <date>" and stays disabled for 3 days; at the daily
// email limit the toast says "Email limit reached for today. Try tomorrow."

export default function FollowUpEmailButton({
  memberId,
  emailedAt,
  nextAt,
  btnClass,
}: {
  memberId: string
  /** The newest follow-up email, if any. */
  emailedAt: string | null
  /** Set while the 3-day wait runs. */
  nextAt: string | null
  btnClass: string
}) {
  const router = useRouter()
  const toast = useToast()
  const move = usePipelineMove()
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<{ at: string; next: string } | null>(null)
  const [now] = useState(() => Date.now())

  const lastAt = sent?.at ?? emailedAt
  const waitUntil = sent?.next ?? nextAt
  const waiting = !!waitUntil && Date.parse(waitUntil) > now

  const send = async () => {
    if (busy || waiting) return
    setBusy(true)
    move.begin(memberId, followUpLeaves(move.view))
    const { ok, data } = await adminFetch<{ error?: string; at?: string; moved?: Moved }>('/api/admin/people/follow-up-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memberId }),
    })
    setBusy(false)
    if (!ok || !data?.at) {
      move.fail(memberId)
      return void toast.error(data?.error ?? 'The email did not send. Please try again.')
    }
    move.done(memberId, data.moved)
    setSent({ at: data.at, next: new Date(Date.parse(data.at) + EMAIL_GAP_MS).toISOString() })
    toast.success('Follow-up email sent')
    router.refresh()
  }

  return (
    <button
      type="button"
      onClick={() => void send()}
      disabled={busy || waiting}
      data-followup-email=""
      className={`${btnClass} border border-tm-navy text-tm-navy hover:bg-tm-tint-navy disabled:cursor-not-allowed disabled:border-gray-200 disabled:text-slate-700 disabled:hover:bg-transparent`}
    >
      <Mail aria-hidden size={13} /> {waiting && lastAt ? emailedLabel(lastAt, formatDayMonth) : busy ? 'Sending…' : EMAIL_BUTTON}
    </button>
  )
}
