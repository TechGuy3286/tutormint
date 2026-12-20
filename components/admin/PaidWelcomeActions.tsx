'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check, ImageDown, MessageCircle, Undo2 } from 'lucide-react'

import { adminFetch } from '@/components/admin/adminFetch'
import { useAdminReadOnly, useCanStatusImage } from '@/components/admin/ReadOnly'
import { STATUS_IMAGE_FAILED } from '@/lib/social/eligibilityCore'
import { useToast } from '@/components/ui/Toast'
import { formatDate } from '@/lib/datetime'
import { UNDO_MS } from '@/lib/tutorFollowUpTabsCore'
import { showSendWelcome, showWelcomeUndo, shownWelcome, welcomedLine, type Welcome, type WelcomeLocal } from '@/lib/paidWelcomeCore'

// A paid tutor's People card (owner, 9 Nov 2026):
//   "Send welcome"  opens WhatsApp with the welcome (built on the server, with
//                   the live profile link) and logs who sent it, 10-second Undo.
//                   Once logged the button is hidden at once (owner, 10 Nov
//                   2026); the card reads "Welcomed ✓ by <name>, <date>" with an
//                   Undo while the window is open, and Undo brings it back.
//   "Status image"  downloads the 1080×1920 status PNG with the tutor's highest
//                   active plan badge — once the tutor has the Verified badge
//                   (PR-35: no photo → the default gender picture), for the
//                   Owner, Project Manager and Backend Support only; a failure
//                   is a plain message.

const BTN = 'inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl px-2 text-[11px] font-bold'

export default function PaidWelcomeActions({
  memberId,
  welcome,
  badge,
  hideStatus = false,
}: {
  memberId: string
  welcome: Welcome | null | undefined
  badge: boolean | undefined
  /** PR-29 My day: the row has its own "Send status image" (which records a follow-up). */
  hideStatus?: boolean
}) {
  const router = useRouter()
  const toast = useToast()
  const canStatus = useCanStatusImage()
  const [downloading, setDownloading] = useState(false)
  // PR-35: fetch the image so a refusal or a failure is a plain message, never
  // a broken file. The server logs the technical cause; nothing personal here.
  const downloadStatus = async () => {
    setDownloading(true)
    try {
      const res = await fetch(`/api/admin/social/status-image?memberId=${memberId}`)
      if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('image/')) {
        toast.error(res.status === 500 ? STATUS_IMAGE_FAILED : ((await res.text().catch(() => '')) || STATUS_IMAGE_FAILED))
        return
      }
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = 'TutorMint-status.png'
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      toast.success('Status image downloaded.')
    } catch {
      toast.error(STATUS_IMAGE_FAILED)
    } finally {
      setDownloading(false)
    }
  }
  const readOnly = useAdminReadOnly()
  const [busy, setBusy] = useState(false)
  const [local, setLocal] = useState<WelcomeLocal>({ kind: 'none' })
  const [now, setNow] = useState(() => Date.now())

  // Tick while the inline Undo is open, so it disappears when the window closes.
  useEffect(() => {
    if (local.kind !== 'sent') return
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [local])

  const shown = shownWelcome(welcome, local)

  const undo = async (id: string) => {
    const { ok, data } = await adminFetch<{ error?: string }>('/api/admin/people/welcome', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'undo', id, memberId }),
    })
    if (!ok) return void toast.error(data?.error ?? 'Could not undo that.')
    setLocal({ kind: 'undone' })
    toast.success('Welcome undone.')
    router.refresh()
  }

  const send = async () => {
    if (busy) return
    // Open the WhatsApp tab inside the tap (a later window.open is blocked).
    const tab = window.open('about:blank', '_blank')
    setBusy(true)
    const { ok, data } = await adminFetch<{ id?: string; waHref?: string; error?: string }>('/api/admin/people/welcome', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'record', memberId }),
    })
    setBusy(false)
    if (!ok || !data?.id || !data.waHref) {
      tab?.close()
      return void toast.error(data?.error ?? 'That did not save. Please try again.')
    }
    if (tab) tab.location.href = data.waHref
    else window.open(data.waHref, '_blank')
    const id = data.id
    const at = new Date().toISOString()
    setNow(Date.parse(at))
    setLocal({ kind: 'sent', welcome: { id, at, by: null } })
    router.refresh()
    toast.success('Welcome logged — the card now shows Welcomed ✓', { label: 'Undo', onClick: () => void undo(id), ms: UNDO_MS })
  }

  return (
    <div className="space-y-1.5" data-paid-welcome="">
      {shown ? (
        <p className="flex flex-wrap items-center gap-x-2 font-semibold text-tm-green-deep" data-welcomed="">
          <span>
            <Check aria-hidden size={12} className="mr-1 inline" />
            {welcomedLine(shown, formatDate)}
          </span>
          {local.kind === 'sent' && showWelcomeUndo(local, now, UNDO_MS) && (
            <button
              type="button"
              onClick={() => void undo(local.welcome.id)}
              className="inline-flex min-h-[32px] items-center gap-1 font-bold text-tm-navy underline"
              data-welcome-undo=""
            >
              <Undo2 aria-hidden size={12} /> Undo
            </button>
          )}
        </p>
      ) : (
        <p className="font-semibold text-tm-red">Not welcomed yet</p>
      )}
      <div className="flex flex-wrap gap-2">
        {showSendWelcome(shown, readOnly) && (
          <button type="button" disabled={busy} onClick={() => void send()} className={`${BTN} bg-tm-green-deep text-white hover:bg-tm-green-deep-hover disabled:opacity-50`}>
            <MessageCircle aria-hidden size={13} /> {busy ? 'Opening…' : 'Send welcome'}
          </button>
        )}
        {badge && !hideStatus && canStatus && (
          <button
            type="button"
            disabled={downloading}
            onClick={() => void downloadStatus()}
            className={`${BTN} border border-tm-green-deep text-tm-green-deep hover:bg-tm-tint-green disabled:opacity-50`}
            data-status-download=""
          >
            <ImageDown aria-hidden size={13} /> {downloading ? 'Making…' : 'Status image'}
          </button>
        )}
      </div>
      {!badge && !hideStatus && canStatus && <p className="text-[10px] text-gray-500">Status image: once the tutor has the Verified badge.</p>}
    </div>
  )
}
