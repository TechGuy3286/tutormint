'use client'
import { Clock, MessageSquare, Save, Send } from 'lucide-react'

import Breadcrumbs from '@/components/Breadcrumbs'
import { submitJson, submitSignal } from '@/lib/submit'
import { useCallback, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import IdentityCard from '@/components/identity/IdentityCard'
import MobileNumberInput from '@/components/auth/MobileNumberInput'
import OtpCodeEntry from '@/components/auth/OtpCodeEntry'
import type { Identity } from '@/lib/identity'
import { reportSilentFailure } from '@/lib/silentFailure'
import { calculateParentCompletion } from '@/lib/profileChecklist'
import { FormChecklist, ChecklistStatus } from '@/components/forms/FormChecklist'
import type { ChecklistItem } from '@/lib/formChecklist'
import { formatName } from '@/lib/formatName'
import LogoLoader from '@/components/LogoLoader'
import { TextLinesSkeleton } from '@/components/Skeletons'
import { parentShownState } from '@/lib/parentDocsCore'

// The verification parts as self-explaining actions, English + Urdu (PR80). Keyed
// on the parent-completion item keys, so the checklist mirrors the exact server
// rule that gates Submit (calculateParentCompletion).
const VERIFY_LABELS: Record<string, { en: string; ur: string }> = {
  name: { en: 'Add your full name', ur: 'اپنا پورا نام شامل کریں' },
  city: { en: 'Add your city', ur: 'اپنا شہر شامل کریں' },
  address: { en: 'Add your home address', ur: 'اپنا گھر کا پتہ شامل کریں' },
  cnic_number: { en: 'Type your CNIC number', ur: 'اپنا شناختی کارڈ نمبر لکھیں' },
  cnic_image: { en: 'Add a photo of your CNIC', ur: 'اپنے شناختی کارڈ کی تصویر لگائیں' },
  phone: { en: 'Verify your mobile number', ur: 'اپنے موبائل نمبر کی تصدیق کریں' },
}

// Parent verification: CNIC number + image, address, mobile OTP.
//
// Submitting sets profiles.verification_state = 'submitted' for the T3.5 admin
// queue. Approval (cnic_verified_at + address_verified_at) is an admin action,
// and until it lands the parent cannot post a job -- shown plainly here rather
// than only discovered at the point of posting.

type Doc = { id: string; kind: 'cnic' | 'degree'; label: string | null }

export default function ParentVerifyPage() {
  const router = useRouter()
  const supabase = createClient()

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')

  const [fullName, setFullName] = useState('')
  const [city, setCity] = useState('')
  const [address, setAddress] = useState('')
  const [cnic, setCnic] = useState('')
  const [docs, setDocs] = useState<Doc[]>([])

  const [phone, setPhone] = useState('')
  const [otp, setOtp] = useState('')
  const [otpSent, setOtpSent] = useState(false)
  const [otpMsg, setOtpMsg] = useState('')
  const [phoneVerified, setPhoneVerified] = useState(false)
  const [cooldown, setCooldown] = useState(0)

  const [identity, setIdentity] = useState<Identity | null>(null)
  const [state, setState] = useState<'none' | 'submitted' | 'approved' | 'rejected'>('none')
  // Where to go once verified (owner hotfix, 5 Oct 2026): the Message gate sends
  // `?next=/tutor/<slug>?message=1`. Same-site paths only; remembered for the
  // later visit when approval has landed.
  const searchParams = useSearchParams()
  const nextParam = searchParams?.get('next') ?? null
  const [returnTo, setReturnTo] = useState<string | null>(null)
  // The way back came from Message (?message=1) or Demo (?demo=1) — say which.
  const backNoun = returnTo?.includes('demo=1') ? 'demo request' : 'message'
  useEffect(() => {
    const safe = (v: string | null) => (v && v.startsWith('/') && !v.startsWith('//') ? v : null)
    const fromUrl = safe(nextParam)
    try {
      if (fromUrl) sessionStorage.setItem('tutormint_after_verify', fromUrl)
      setReturnTo(fromUrl ?? safe(sessionStorage.getItem('tutormint_after_verify')))
    } catch {
      setReturnTo(fromUrl)
    }
  }, [nextParam])
  const [rejectionReason, setRejectionReason] = useState<string | null>(null)

  useEffect(() => {
    if (cooldown <= 0) return
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000)
    return () => clearTimeout(t)
  }, [cooldown])

  const load = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { router.push('/login?next=/parent/verify'); return }

    const [{ data: p }, { data: dl }] = await Promise.all([
      supabase.from('profiles')
        .select('full_name, cnic_name, city, address, cnic_number, cnic_image_path, phone_number, phone_verified_at, verification_state, verification_rejection_reason, cnic_verified_at, address_verified_at, address_status, address_reason')
        .eq('id', user.id).maybeSingle(),
      supabase.from('user_documents').select('id, kind, label').eq('user_id', user.id).eq('kind', 'cnic').eq('status', 'active'),
    ])

    setFullName(p?.cnic_name ?? p?.full_name ?? '')
    setCity(p?.city ?? '')
    setAddress(p?.address ?? '')
    setCnic(p?.cnic_number ?? '')
    setPhone(p?.phone_number ?? '')
    setPhoneVerified(Boolean(p?.phone_verified_at))
    // CNIC and address are reviewed separately (owner, 8 Oct 2026): verified
    // only when BOTH are approved; a rejection of either is shown with its reason.
    const shown = parentShownState({
      verification_state: p?.verification_state ?? null,
      cnic_verified_at: p?.cnic_verified_at ?? null,
      address_verified_at: p?.address_verified_at ?? null,
      address_status: p?.address_status ?? null,
      verification_rejection_reason: p?.verification_rejection_reason ?? null,
      address_reason: p?.address_reason ?? null,
    })
    setState(shown.state as typeof state)
    setRejectionReason(shown.reason)
    setDocs((dl ?? []) as Doc[])
    setLoading(false)
    // Already approved and a return target is waiting: straight back to the
    // composer (owner hotfix, 5 Oct 2026). The flag is cleared so it fires once.
    if (shown.state === 'approved') {
      let dest: string | null = null
      try {
        dest = sessionStorage.getItem('tutormint_after_verify')
        if (dest) sessionStorage.removeItem('tutormint_after_verify')
      } catch {
        dest = null
      }
      if (dest && dest.startsWith('/') && !dest.startsWith('//')) router.replace(dest)
    }
  }, [router, supabase])

  useEffect(() => { load() }, [load])

  // The identity card loads its own data, so it stays in step with the copy on
  // the tutor dashboard rather than being re-derived from this page's state.
  useEffect(() => {
    let live = true
    fetch('/api/identity', { headers: { accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (live && j?.identity) setIdentity(j.identity as Identity) })
      .catch((e) => reportSilentFailure('ParentVerify.identity', e))
    return () => { live = false }
  }, [state, docs.length])

  const fullCompletion = calculateParentCompletion({
    profile: {
      full_name: formatName(fullName), city, address, cnic_number: cnic,
      cnic_image_path: docs.length > 0 ? 'set' : null,
      phone_verified_at: phoneVerified ? 'set' : null,
    },
  })
  // This screen is CNIC/address verification. The email item (PR29 §4) is added
  // and confirmed in Settings, not here, so it does not count toward this
  // screen's progress or gate its Submit — a mobile-signup parent must still be
  // able to submit for review.
  const verifyItems = fullCompletion.items.filter((i) => i.key !== 'email')
  const verifyDone = verifyItems.filter((i) => i.done).length
  const completion = {
    percent: verifyDone === verifyItems.length ? 100 : Math.min(99, Math.floor((verifyDone / verifyItems.length) * 100)),
    missing: verifyItems.filter((i) => !i.done),
  }
  // The self-explaining checklist (PR80), straight from the same items that gate
  // Submit — English + Urdu, so no surprise about what's still needed.
  const checklistItems: ChecklistItem[] = verifyItems.map((i) => ({
    en: VERIFY_LABELS[i.key]?.en ?? i.label,
    ur: VERIFY_LABELS[i.key]?.ur ?? i.label,
    done: i.done,
  }))

  async function saveDetails() {
    setSaving(true); setErr(''); setMsg('')
    // submitJson, not a bare fetch: `await res.json()` threw on a dead
    // network and the setSaving(false) after it never ran, so Save sat on
    // "Saving…" and the verification could not be submitted at all.
    const { ok, error: failed } = await submitJson('/api/profile/save', {
      profile: { cnic_name: formatName(fullName), city, address, cnic_number: cnic },
    })
    setSaving(false)
    if (!ok) { setErr(failed ?? 'Could not save.'); return false }
    setMsg('Saved.'); return true
  }


  async function sendOtp() {
    setOtpMsg(''); setErr('')
    const res = await fetch('/api/auth/otp', { signal: submitSignal(), method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'send', phone }) })
    const json = await res.json()
    if (!res.ok) { setErr(json.error ?? 'Could not send code.'); if (json.retryAfterSeconds) setCooldown(json.retryAfterSeconds); return }
    setOtpSent(true); setCooldown(60)
    setOtpMsg(json.devBypassActive ? 'Development mode: use the DEV_DEFAULT_OTP code.' : 'Code sent.')
  }

  async function verifyOtp() {
    setOtpMsg(''); setErr('')
    const res = await fetch('/api/auth/otp', { signal: submitSignal(), method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'verify', phone, code: otp }) })
    const json = await res.json()
    if (!res.ok) { setErr(json.error ?? 'Could not verify.'); return }
    setPhoneVerified(true); setOtpMsg('Mobile number verified.'); await load()
  }

  async function submitForReview() {
    if (!(await saveDetails())) return
    setSaving(true); setErr('')
    const { ok, error: failed } = await submitJson('/api/parent/verify', {})
    setSaving(false)
    if (!ok) { setErr(failed ?? 'Could not submit.'); return }
    setState('submitted'); setMsg('Submitted for review.')
  }

  if (loading) {
    return <LogoLoader />
  }

  return (
    <main className="min-h-screen bg-tm-bg py-6 px-4 sm:px-6 text-slate-700">
      <div className="max-w-2xl mx-auto space-y-5">
        <Breadcrumbs items={[{ label: 'Parent dashboard', href: '/parent/dashboard' }, { label: 'Verify your account' }]} />
        <header className="space-y-1">
          <h1 className="text-xl sm:text-2xl font-black text-tm-navy">Verify your account</h1>
          <p className="text-xs text-gray-500">
            Optional. Send your CNIC and home address and, once both are approved, you get the green Verified badge tutors look for. You can post, message and request demos with a verified mobile number.
          </p>
        </header>

        {state === 'approved' && (
          <div className="p-4 bg-tm-tint-green border border-tm-green-deep/30 rounded-2xl space-y-2">
            <p className="text-xs font-black text-tm-green-deep">✓ Verified — your green Verified badge is on your profile</p>
            {returnTo && (
              <Link href={returnTo} className="inline-flex min-h-[40px] items-center rounded-xl bg-tm-navy px-4 text-xs font-bold text-white hover:bg-tm-navy-hover">
                Back to your {backNoun}
              </Link>
            )}
          </div>
        )}
        {state === 'submitted' && (
          <div className="p-4 bg-tm-tint-gold border border-tm-gold/30 rounded-2xl space-y-1">
            <p className="text-xs font-black text-tm-gold-ink">Awaiting review</p>
            <p className="text-[11px] text-tm-gold-ink">
              Our team is checking your details, usually within a few hours.
              <strong> You can keep posting, messaging tutors and requesting demos meanwhile.</strong>
            </p>
            {returnTo && (
              <p className="text-[11px] text-tm-gold-ink">
                Once approved, we will take you back to your {backNoun}.{' '}
                <Link href={returnTo} className="font-bold underline underline-offset-2">Open it now</Link>
              </p>
            )}
          </div>
        )}
        {state === 'rejected' && (
          <div className="p-4 bg-tm-tint-red border border-tm-red/30 rounded-2xl space-y-1">
            <p className="text-xs font-black text-tm-red">We could not verify these details</p>
            {rejectionReason && <p className="text-[11px] text-tm-red">{rejectionReason}</p>}
            <p className="text-[11px] text-tm-red">Please correct them below and submit again.</p>
          </div>
        )}
        {state === 'none' && (
          <div className="p-4 bg-tm-black text-white rounded-2xl space-y-1">
            <p className="text-xs font-black">Not verified yet</p>
            <p className="text-[11px] text-gray-200">This is optional — it earns the green Verified badge. Posting, messaging and demos only need a verified mobile.</p>
          </div>
        )}

        {err && <div className="p-3 bg-tm-tint-red border border-tm-red/30 text-tm-red text-xs font-bold rounded-xl">{err}</div>}
        {msg && !err && <div className="p-3 bg-tm-tint-green border border-tm-green-deep/30 text-tm-green-deep text-xs font-bold rounded-xl">{msg}</div>}

        <section className="bg-white border border-gray-200 rounded-3xl p-4 sm:p-6 space-y-4">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm font-bold text-tm-navy">Your details</h2>
            <span className="text-xs font-black text-tm-navy">{completion.percent}%</span>
          </div>

          <F id="full_name" label="Name on CNIC" value={fullName} onChange={setFullName} />
          <F id="city" label="City" value={city} onChange={setCity} />
          <div className="space-y-1" id="address">
            <label htmlFor="address-input" className="text-xs font-bold text-tm-navy">Home address</label>
            <textarea id="address-input" rows={2} value={address} onChange={(e) => setAddress(e.target.value)} className={inputCls} />
          </div>
          {/* The identity card, the same component the tutor settings page
              and both dashboards render. It was a bespoke fieldset here, with
              its own number field and a single-image uploader; the tutor side
              had a different one that wrote to a public bucket. One card. */}
          {identity ? (
            <IdentityCard identity={identity} role="parent" />
          ) : (
            <TextLinesSkeleton lines={3} />
          )}

          <div className="space-y-2 pt-1" id="phone">
            <label className="text-xs font-bold text-tm-navy">Mobile number</label>
            {phoneVerified ? (
              <p className="text-xs font-bold text-tm-green-deep bg-tm-tint-green border border-tm-green-deep/30 rounded-xl p-3">✓ Verified</p>
            ) : (
              <>
                {/* Shared mobile input (PR82). This surface keeps its own resend/
                    cooldown rule on Send (unchanged). */}
                <MobileNumberInput value={phone} onChange={setPhone} className={inputCls} />
                <button onClick={sendOtp} disabled={cooldown > 0 || !phone} className={btnDark}>
                  <MessageSquare aria-hidden size={13} />
                  {cooldown > 0 ? `Resend in ${cooldown}s` : otpSent ? 'Resend code' : 'Send code'}
                </button>
                {otpSent && (
                  // Shared code entry (PR82). Verify failures show in the page's own
                  // top error block (setErr), so no error props here.
                  <OtpCodeEntry signupHelp code={otp} onChange={setOtp} onVerify={verifyOtp} label="" autoFocus={false} />
                )}
                {otpMsg && <p className="text-[11px] font-bold text-tm-green-deep">{otpMsg}</p>}
              </>
            )}
          </div>
        </section>

        <div className="rounded-2xl border border-gray-200 bg-white p-4">
          <FormChecklist items={checklistItems} />
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <button onClick={saveDetails} disabled={saving} className="inline-flex items-center justify-center gap-1.5 flex-1 min-h-[44px] py-3 bg-tm-bg border border-gray-200 text-slate-700 font-bold text-xs rounded-xl disabled:opacity-50">
            <Save aria-hidden size={14} />
            Save for later
          </button>
          <button
            onClick={submitForReview}
            disabled={saving || completion.percent < 100 || state === 'submitted'}
            className="inline-flex flex-[2] min-h-[44px] items-center justify-center gap-1.5 py-3 bg-tm-red hover:bg-tm-red-hover text-white font-bold text-xs rounded-xl disabled:opacity-50"
          >
            {state === 'submitted' ? (
              <>
                <Clock aria-hidden size={14} />
                Awaiting review
              </>
            ) : (
              <>
                <Send aria-hidden size={14} />
                Submit for verification
              </>
            )}
          </button>
        </div>
        {state !== 'submitted' && <ChecklistStatus items={checklistItems} />}


      </div>
    </main>
  )
}

const inputCls =
  'w-full min-h-[44px] p-3 bg-tm-bg border border-gray-200 rounded-xl text-sm outline-none focus:border-tm-navy focus:bg-white'
const btnDark =
  'inline-flex w-full min-h-[44px] items-center justify-center gap-1.5 py-3 bg-tm-black hover:bg-tm-green-deep text-white font-bold text-xs rounded-xl disabled:opacity-40 transition-colors'

function F({ id, label, value, onChange, placeholder }: {
  id: string; label: string; value: string; onChange: (v: string) => void; placeholder?: string
}) {
  return (
    <div className="space-y-1" id={id}>
      <label htmlFor={`${id}-input`} className="text-xs font-bold text-tm-navy">{label}</label>
      <input id={`${id}-input`} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={inputCls} />
    </div>
  )
}
