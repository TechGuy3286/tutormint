'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

import { adminFetch } from '@/components/admin/adminFetch'
import { useConfirm } from '@/components/ui/ConfirmDialog'
import { useToast } from '@/components/ui/Toast'

// "Fix address" (PR-24 Part C.1) — the Owner's button on a tutor whose shown
// name no longer matches their profile address. It asks the server for the new
// address, shows it, and applies it only on confirm. The old address keeps
// redirecting (308) for good.

export default function FixAddressButton({ tutorId, slug }: { tutorId: string; slug: string }) {
  const router = useRouter()
  const toast = useToast()
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)

  async function run() {
    if (busy) return
    setBusy(true)
    try {
      const pre = await adminFetch<{ to?: string; error?: string }>('/api/admin/tutors/fix-address', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tutorId }),
      })
      if (!pre.ok || !pre.data?.to) return void toast.error(pre.data?.error ?? 'That did not work. Please try again.')
      const yes = await confirm({
        title: 'Fix the profile address?',
        body: `New address: /tutor/${pre.data.to}\nThe old address /tutor/${slug} keeps working and sends people to the new one.`,
        confirmLabel: 'Fix address',
        cancelLabel: 'Cancel',
      })
      if (!yes) return
      const done = await adminFetch<{ to?: string; error?: string }>('/api/admin/tutors/fix-address', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tutorId, confirm: true }),
      })
      if (!done.ok) return void toast.error(done.data?.error ?? 'That did not save. Please try again.')
      toast.success(`Address fixed: /tutor/${done.data?.to}`)
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      type="button"
      onClick={() => void run()}
      disabled={busy}
      data-fix-address=""
      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-tm-red/40 bg-white px-2.5 text-[11px] font-bold text-tm-red hover:border-tm-red disabled:opacity-60"
      title="The address does not match the tutor's name"
    >
      {busy ? 'Working…' : 'Fix address'}
    </button>
  )
}
