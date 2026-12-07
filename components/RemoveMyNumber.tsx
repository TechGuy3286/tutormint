'use client'

import { useState } from 'react'
import { PhoneOff, Undo2 } from 'lucide-react'
import { useToast } from '@/components/ui/Toast'
import { submitJson } from '@/lib/submit'
import { REMOVE_CODE_SENT, REMOVE_EXPLAIN, REMOVE_NUMBER_LABEL } from '@/lib/numberRemovalCore'

// "This is my number — please remove it" (PR-28 Part E). Shown on EVERY
// tuition, under the "Problem with this job" / report link, to everyone —
// signed in or not — so nothing hints how a post was made. Nothing here is
// personal, so it is safe in the cached page: the number is typed by the
// visitor and never shown back.
//
//   1. type the number shown on the tuition → Send code (SMS)
//   2. enter the 6-digit code → Remove my number
//   3. "Done. Your number has been removed from TutorMint."

type Step = 'closed' | 'number' | 'code' | 'done'

export default function RemoveMyNumber({ jobId }: { jobId: string }) {
  const toast = useToast()
  const [step, setStep] = useState<Step>('closed')
  const [mobile, setMobile] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const send = async () => {
    setBusy(true)
    setError(null)
    const { ok, error: failed } = await submitJson('/api/tuitions/remove-number', { action: 'request', jobId, mobile })
    setBusy(false)
    if (!ok) {
      setError(failed ?? 'Could not send a code right now. Please try again.')
      return
    }
    toast.success('Code sent by SMS.')
    setStep('code')
  }

  const confirm = async () => {
    setBusy(true)
    setError(null)
    const { ok, data, error: failed } = await submitJson<{ message?: string }>('/api/tuitions/remove-number', { action: 'confirm', jobId, mobile, code })
    setBusy(false)
    if (!ok) {
      setError(failed ?? 'That did not work. Please try again.')
      return
    }
    const message = data?.message ?? 'Done. Your number has been removed from TutorMint.'
    toast.success(message)
    setDone(message)
    setStep('done')
  }

  if (step === 'done') {
    return (
      <p role="status" className="text-xs font-bold text-tm-green-deep">
        {done}
      </p>
    )
  }

  if (step === 'closed') {
    return (
      <button
        type="button"
        onClick={() => setStep('number')}
        className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-bold text-gray-600 hover:text-tm-red"
      >
        <PhoneOff aria-hidden size={14} />
        {REMOVE_NUMBER_LABEL}
      </button>
    )
  }

  const input = 'min-h-[44px] w-full rounded-xl border border-gray-200 bg-white px-3 text-sm outline-none focus:border-tm-navy'

  return (
    <div className="space-y-2 rounded-xl border border-gray-200 bg-white p-3">
      <p className="text-[11px] font-black text-tm-navy">{REMOVE_NUMBER_LABEL}</p>
      {step === 'number' ? (
        <>
          <p className="text-[11px] leading-relaxed text-slate-700">{REMOVE_EXPLAIN}</p>
          <label className="block space-y-1">
            <span className="text-[11px] font-bold text-tm-navy">Your mobile number</span>
            <input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              placeholder="03XX XXXXXXX"
              className={input}
            />
          </label>
        </>
      ) : (
        <>
          <p className="text-[11px] leading-relaxed text-slate-700">{REMOVE_CODE_SENT}</p>
          <label className="block space-y-1">
            <span className="text-[11px] font-bold text-tm-navy">6-digit code</span>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              className={input}
            />
          </label>
        </>
      )}

      {error && (
        <p role="alert" className="text-[11px] font-bold text-tm-red">
          {error}
        </p>
      )}

      <div className="grid grid-cols-2 gap-2">
        {step === 'number' ? (
          <button
            type="button"
            onClick={send}
            disabled={busy || mobile.replace(/\D/g, '').length < 10}
            className="min-h-[44px] rounded-xl bg-tm-red px-4 text-xs font-bold text-white disabled:bg-gray-300"
          >
            {busy ? 'Sending…' : 'Send code'}
          </button>
        ) : (
          <button
            type="button"
            onClick={confirm}
            disabled={busy || code.length !== 6}
            className="min-h-[44px] rounded-xl bg-tm-red px-4 text-xs font-bold text-white disabled:bg-gray-300"
          >
            {busy ? 'Checking…' : 'Remove my number'}
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setStep('closed')
            setError(null)
            setCode('')
          }}
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-gray-200 px-4 text-xs font-bold text-slate-700"
        >
          <Undo2 aria-hidden size={13} />
          Cancel
        </button>
      </div>
    </div>
  )
}
