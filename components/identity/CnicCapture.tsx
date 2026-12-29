'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import CnicCameraField from '@/components/tutor/CnicCameraField'
import { FormChecklist } from '@/components/forms/FormChecklist'
import type { ChecklistItem } from '@/lib/formChecklist'
import { formatCnic, isValidCnic, CNIC_FORMAT_HINT, CNIC_FORMAT_HINT_UR_LEAD, CNIC_EXAMPLE } from '@/lib/cnic'
import { Ltr } from '@/components/onboarding/StepLayout'
import { fieldState, fieldStateClasses } from '@/lib/onboarding/fieldState'
import { useDocLocks } from '@/lib/useDocLocks'
import DocLockNotice, { combinedView } from '@/components/identity/DocLockNotice'
import { useCnicSuggestion } from '@/lib/useCnicSuggestion'
import { CNIC_SUGGESTED_MEMBER, CNIC_SUGGESTED_MEMBER_UR } from '@/lib/cnicReaderCore'
import { normaliseCnic } from '@/lib/cnic'
import Link from 'next/link'
import { CNIC_PRIVACY_LINE, cnicDigitsError, PRIVACY_HREF, SCAN_FILLED, SCAN_FROM_PHOTO, SCAN_NOTHING } from '@/lib/cnicStepCore'

// The ONE shared CNIC entry (PR81), used everywhere a CNIC is typed and
// photographed: the tutor onboarding CNIC step, the tutor Settings identity card,
// the apply / Verification Fee gate, and (via IdentityCard) parent verification.
//
// It owns exactly the parts that were duplicated across those surfaces:
//   • the number input, with automatic 5-7-1 dashes (formatCnic) and the one
//     format check (isValidCnic),
//   • the front and back photo tiles (the shared CnicCameraField — same camera/
//     file options, size/MIME limits, compression and preview),
//   • the PR80 FormChecklist ("1. Type your CNIC number · 2. Photo of the front ·
//     3. Photo of the back"),
//   • the "save the number before an image" gate, which every surface needs so a
//     queue card never has photos with no number to check them against.
//
// It does NOT own the surrounding flow: the submit endpoint, the checkout, the
// masked saved-number display or the Waiting/Approved/Rejected status. Each
// surface keeps those and reads readiness through `onState`. English + Urdu.

export type CnicCaptureState = {
  /** The formatted number (xxxxx-xxxxxxx-x). */
  number: string
  /** 13 digits present. */
  valid: boolean
  front: boolean
  back: boolean
  /** valid && front && back — the surface enables its submit on this. */
  ready: boolean
}

/** The three CNIC checklist items — shared so a surface can show the
 *  <ChecklistStatus> line under its own submit button with the same wording. */
export function cnicChecklistItems(s: { valid: boolean; front: boolean; back: boolean }): ChecklistItem[] {
  return [
    { en: 'Type your CNIC number', ur: 'اپنا شناختی کارڈ نمبر لکھیں', done: s.valid },
    { en: 'Add a photo of the front', ur: 'سامنے کے رخ کی تصویر لگائیں', done: s.front },
    { en: 'Add a photo of the back', ur: 'پچھلے رخ کی تصویر لگائیں', done: s.back },
  ]
}

export default function CnicCapture({
  initialNumber = '',
  initialFront = false,
  initialBack = false,
  frontStoredPreview,
  backStoredPreview,
  onUploaded,
  onState,
  uploadUrl,
  uploadExtra,
  saveNumber,
  show = 'all',
  hideChecklist = false,
  numberOnFile = null,
  numberReadOnly = false,
  split = false,
}: {
  /** Staff editor for a non-Owner (owner, 15 Nov 2026): the CNIC number is
   *  Owner-only, so the box is replaced by the masked number on file and the
   *  photos upload without it. */
  numberReadOnly?: boolean
  /** Laptop (≥1024 px): the number on the left, the photos on the right
   *  (owner, 2 Nov 2026 — the CNIC window). Phones are unchanged. */
  split?: boolean
  initialNumber?: string
  initialFront?: boolean
  initialBack?: boolean
  /** PR106-D §1.2 — render only the number field, only the photo tiles, or both.
   *  The onboarding CNIC step is split across two screens that each reuse this. */
  show?: 'all' | 'number' | 'photos'
  /** A node rendering an already-stored front/back document (e.g. a watermarked
   *  SecureDocumentPreview) — for surfaces like IdentityCard that show the card a
   *  returning member already uploaded. */
  frontStoredPreview?: ReactNode
  backStoredPreview?: ReactNode
  /** Fires with the new document id after a side uploads, so a surface can track
   *  the doc (IdentityCard uses it for its status-mode previews). */
  onUploaded?: (side: 'front' | 'back', documentId: string) => void
  onState?: (s: CnicCaptureState) => void
  /** PR83: the staff editor points the image upload at the service-role admin
   *  route and passes the target tutor via uploadExtra; members keep the
   *  defaults. */
  uploadUrl?: string
  uploadExtra?: Record<string, string>
  /** PR83: override how the number is saved before an image (the staff editor
   *  saves it to the target tutor). Default = the member /api/identity path. */
  saveNumber?: (number: string) => Promise<{ ok: boolean; error?: string }>
  /** PR106-F §3 — the onboarding steps hide the numbered checklist (the button
   *  simply stays disabled until valid). Settings/parent-verify keep it. */
  hideChecklist?: boolean
  /** Staff editor (owner, 19 Oct 2026): the MASKED number already on file
   *  (XXXXX-XXXXXXX-4). The box starts empty; left empty, the stored number is
   *  kept and photos can be uploaded — the masked text is never saved. */
  numberOnFile?: string | null
}) {
  const [number, setNumber] = useState(formatCnic(initialNumber))
  const [front, setFront] = useState(initialFront)
  const [back, setBack] = useState(initialBack)
  const [error, setError] = useState<string | null>(null)
  // PR-42 Part C: the 13-digit error once the tutor leaves the box.
  const [touched, setTouched] = useState(false)
  // PR-42 Part C: "Scan from photo" — read the number from the uploaded front.
  const [scan, setScan] = useState<'idle' | 'busy' | 'filled' | 'none'>('idle')

  // Left empty with a number on file = keep the stored number.
  const keepsStored = !!numberOnFile && normaliseCnic(number).length === 0
  const valid = isValidCnic(number) || keepsStored || numberReadOnly
  // The last number saved from this screen — not saved again before each side.
  const savedRef = useRef<string | null>(null)
  const ready = valid && front && back

  // Approved documents are locked (owner, 9 Oct 2026). Only the member's own
  // upload path reads the lock; the staff editor (a custom uploadUrl) is not
  // locked — staff can always replace a document.
  const memberUpload = !uploadUrl || uploadUrl === '/api/documents/upload'
  const locks = useDocLocks(memberUpload)
  const frontView = locks?.cnicFront ?? 'open'
  const backView = locks?.cnicBack ?? 'open'
  const sidesView = combinedView([frontView, backView])
  // An approved CNIC's number is locked with it.
  const numberLocked = frontView !== 'open' || backView !== 'open'

  // READ FROM THE PHOTO (owner, 10 Oct 2026). A member who uploaded a CNIC
  // front without typing the number gets the box PRE-FILLED with the number
  // read from that photo, and a line asking them to check it. It is only a
  // suggestion in the box: it is saved when THEY press Next / Save, through the
  // same save-number path as a typed number — never silently.
  const suggestion = useCnicSuggestion(memberUpload && show !== 'photos' && !formatCnic(initialNumber))
  const [suggestionUsed, setSuggestionUsed] = useState(false)
  if (suggestion && !suggestionUsed) {
    setSuggestionUsed(true)
    if (!number && !numberLocked) setNumber(formatCnic(suggestion))
  }
  const showsSuggestion = !!suggestion && normaliseCnic(number) === normaliseCnic(suggestion)

  useEffect(() => {
    onState?.({ number, valid, front, back, ready })
    // onState is a plain callback the parent recreates each render; depending on
    // the derived values only keeps this to real changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [number, valid, front, back, ready])

  // Save the number before a side uploads (same rule everywhere): the images
  // cannot be actioned by the admin without a number to compare against. Shared
  // /api/identity save-number endpoint — this route is identical on every surface.
  const ensureNumber = useCallback(async (): Promise<boolean> => {
    if (keepsStored || numberReadOnly) {
      setError(null)
      return true
    }
    // PR-42 Part C: a member may upload the photos before typing the number
    // ("Scan from photo" then reads it from the front). The number is still
    // needed before the CNIC counts as complete.
    if (!saveNumber && memberUpload && normaliseCnic(number).length === 0) {
      setError(null)
      return true
    }
    if (!isValidCnic(number)) {
      setError(CNIC_FORMAT_HINT)
      return false
    }
    if (savedRef.current === normaliseCnic(number)) {
      setError(null)
      return true
    }
    // PR83: a staff editor supplies its own save (targets the tutor); the
    // default is the member's self-scoped /api/identity save-number.
    if (saveNumber) {
      const res = await saveNumber(number)
      if (!res.ok) {
        setError(res.error ?? 'Could not save the CNIC number.')
        return false
      }
      savedRef.current = normaliseCnic(number)
      setError(null)
      return true
    }
    const r = await fetch('/api/identity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'save-number', cnicNumber: number }),
    })
    if (!r.ok) {
      setError((await r.json().catch(() => ({}))).error ?? 'Could not save your CNIC number.')
      return false
    }
    setError(null)
    return true
  }, [number, saveNumber, keepsStored, numberReadOnly, memberUpload])

  const scanFromPhoto = useCallback(async () => {
    setScan('busy')
    const ask = async () => {
      const res = await fetch('/api/identity/cnic-suggestion', { cache: 'no-store' })
      return res.ok ? ((await res.json().catch(() => null)) as { suggestion?: string | null; pending?: boolean } | null) : null
    }
    try {
      let data = await ask()
      if (!data?.suggestion && data?.pending) {
        await new Promise((r) => setTimeout(r, 5000))
        data = await ask()
      }
      if (data?.suggestion) {
        setNumber(formatCnic(data.suggestion))
        setTouched(true)
        setScan('filled')
      } else setScan('none')
    } catch {
      setScan('none')
    }
  }, [])
  const digitsError = touched ? cnicDigitsError(number) : null
  const canScan = memberUpload && !numberLocked && !numberReadOnly && show !== 'photos' && front && !isValidCnic(number)

  const items = cnicChecklistItems({ valid, front, back })
  const shownItems =
    show === 'number' ? items.slice(0, 1) : show === 'photos' ? items.slice(1) : items

  return (
    <div className={split ? 'space-y-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6 lg:space-y-0' : 'space-y-4'} data-cnic-split={split ? '' : undefined}>
      {!hideChecklist && <FormChecklist items={shownItems} />}
      {show !== 'photos' && numberReadOnly && (
        <p className="rounded-xl border border-gray-200 bg-tm-bg p-3 text-[11px] font-semibold text-slate-700" data-cnic-number-readonly="">
          CNIC number: <Ltr>{numberOnFile ?? 'not entered'}</Ltr>. Only the Owner can enter or change the CNIC number.
        </p>
      )}
      {show !== 'photos' && !numberReadOnly && (
        <div className="space-y-4">
          {memberUpload && (
            <p data-cnic-privacy="" className="rounded-xl bg-tm-tint-navy p-3 text-[12px] font-semibold leading-relaxed text-tm-navy">
              {CNIC_PRIVACY_LINE}{' '}
              <Link href={PRIVACY_HREF} target="_blank" className="font-black underline underline-offset-2">
                Privacy Policy
              </Link>
            </p>
          )}
          <input
            value={number}
            inputMode="numeric"
            pattern="[0-9-]*"
            autoComplete="off"
            maxLength={15}
            onBlur={() => setTouched(true)}
            aria-invalid={digitsError ? true : undefined}
            onChange={(e) => {
              setNumber(formatCnic(e.target.value))
              if (scan === 'filled' || scan === 'none') setScan('idle')
            }}
            readOnly={numberLocked}
            placeholder="CNIC number, e.g. 35201-1234567-1"
            aria-label="CNIC number"
            className={`min-h-[48px] w-full rounded-xl border p-3 text-sm outline-none ${fieldStateClasses(
              fieldState({ value: number, valid }),
            )}`}
          />
          {digitsError && (
            <p role="alert" data-cnic-digits-error="" className="-mt-1.5 text-[12px] font-bold text-tm-red">
              {digitsError}
            </p>
          )}
          {canScan && (
            <button
              type="button"
              onClick={() => void scanFromPhoto()}
              disabled={scan === 'busy'}
              data-cnic-scan=""
              className="-mt-1.5 inline-flex min-h-[44px] items-center justify-center rounded-xl border border-tm-navy px-4 text-xs font-bold text-tm-navy disabled:opacity-60"
            >
              {scan === 'busy' ? 'Reading the photo…' : SCAN_FROM_PHOTO}
            </button>
          )}
          {scan === 'filled' && (
            <p role="status" className="-mt-1.5 rounded-lg bg-tm-tint-gold p-2 text-[11px] font-semibold text-tm-gold-ink">{SCAN_FILLED}</p>
          )}
          {scan === 'none' && <p role="status" className="-mt-1.5 text-[11px] font-semibold text-slate-700">{SCAN_NOTHING}</p>}
          {numberOnFile && (
            <p className="-mt-1.5 text-[11px] font-semibold text-slate-700">
              Number on file: <Ltr>{numberOnFile}</Ltr>. Leave the box empty to keep it, or type the full number to change it.
            </p>
          )}
          {showsSuggestion && (
            <p role="status" className="-mt-1.5 rounded-lg bg-tm-tint-gold p-2 text-[11px] font-semibold text-tm-gold-ink">
              {CNIC_SUGGESTED_MEMBER}
              <span lang="ur" dir="rtl" className="tm-ur-cap mt-0.5 block leading-snug">{CNIC_SUGGESTED_MEMBER_UR}</span>
            </p>
          )}
          {/* PR106-B §12 / PR106-F §5: the format hint, English with Urdu under it.
              The example number is kept in an LTR isolate so it reads
              42101-1234567-1 inside the RTL Urdu line, not reversed. */}
          <p className="-mt-1.5 text-[11px] text-gray-500">
            {CNIC_FORMAT_HINT}
            <span lang="ur" dir="rtl" className="tm-ur-cap mt-0.5 block leading-snug">
              {CNIC_FORMAT_HINT_UR_LEAD} <Ltr>{CNIC_EXAMPLE}</Ltr>۔
            </span>
          </p>
        </div>
      )}
      <div className="space-y-4">
      {/* Front + back, side by side. Each fills with the real photo once taken. */}
      {show !== 'number' && (
      <div className="flex gap-3">
        <CnicCameraField
          side="front"
          label="Front"
          urdu="سامنے کا رخ"
          storedPreview={frontStoredPreview}
          beforeUpload={ensureNumber}
          onUploaded={(id) => { setFront(true); onUploaded?.('front', id) }}
          onError={(m) => setError(m || null)}
          uploadUrl={uploadUrl}
          uploadExtra={uploadExtra}
          lockView={frontView}
        />
        <CnicCameraField
          side="back"
          label="Back"
          urdu="پچھلا رخ"
          storedPreview={backStoredPreview}
          beforeUpload={ensureNumber}
          onUploaded={(id) => { setBack(true); onUploaded?.('back', id) }}
          onError={(m) => setError(m || null)}
          uploadUrl={uploadUrl}
          uploadExtra={uploadExtra}
          lockView={backView}
        />
      </div>
      )}
      {show !== 'number' && memberUpload && <DocLockNotice view={sidesView} doc="cnic" />}
      {/* The approved CNIC's number is locked with it (owner, 17 Oct 2026). */}
      {show === 'number' && memberUpload && sidesView === 'locked' && <DocLockNotice view="locked" doc="cnic_number" />}
      {show !== 'number' && (
        <>
          <p className="text-[11px] leading-relaxed text-gray-500">
            Only our verification team sees it. It never appears on your profile.
          </p>
          <p className="tm-ur-cap text-[11px] leading-snug text-gray-500" lang="ur" dir="rtl">
            صرف ہماری تصدیقی ٹیم دیکھتی ہے۔ یہ کبھی آپ کے پروفائل پر ظاہر نہیں ہوتا۔
          </p>
        </>
      )}
      </div>
      {error && <p role="alert" className="text-[11px] font-bold text-tm-red">{error}</p>}
    </div>
  )
}
