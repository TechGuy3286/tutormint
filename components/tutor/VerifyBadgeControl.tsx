'use client'

import { useRef, useState } from 'react'
import { BadgeCheck, Check } from 'lucide-react'

import { verificationFeeCardState } from '@/lib/tutorDashboard'
import VerifyBenefitsDialog from '@/components/tutor/VerifyBenefitsDialog'
import { useUpgradeSheet } from '@/components/upgrade/UpgradeProvider'
import { VERIFY_BADGE_HREF, VERIFY_NOW, VERIFY_SHEET_TEXT, VERIFY_SHEET_TITLE } from '@/lib/verifyIntent'

// The tutor's own dashboard verification control (PR106-D §2.4/§3). After the
// name it shows one of:
//   • verified (fee paid + docs approved) → the GREEN CHECK only, no "Verified"
//     text; tapping opens the benefits pop-up.
//   • fee paid, docs pending → a "Verification pending" chip; taps open the pop-up.
//   • fee not paid → a grey "Not verified yet" chip (PR-17); taps open the pop-up with a
//     "Pay verification fee" button to the payment page.
//
// The pop-up itself is VerifyBenefitsDialog (PR106-G4b extracted it so the new
// onboarding's "What do I get?" opens the same one) — three benefit lines with
// real done/pending ticks + the spam-prevention line, English + Urdu, NO amount.

export default function VerifyBadgeControl({
  feePaid,
  verifiedOk,
  verificationPending,
  findable,
  payHref,
  paymentUnderReview = false,
}: {
  feePaid: boolean
  /** Fee paid + staff approved the CNIC (PR-23/25; the Verified badge is earned). */
  verifiedOk: boolean
  /** Fee paid but documents not all approved yet. */
  verificationPending: boolean
  /** Profile is 100% complete and approved (the "findable on Google" line). */
  findable: boolean
  /** Where "Pay verification fee" goes (the verify flow → payment page). */
  payHref: string
  /** A bank-transfer receipt is with staff: the chip reads "Payment under
   *  review" and the pop-up offers no pay button (owner, 11 Oct 2026). */
  paymentUnderReview?: boolean
}) {
  const [open, setOpen] = useState(false)
  const upgradeSheet = useUpgradeSheet()
  // PR-42: "Not verified yet" opens the same "Verify your account to apply" sheet.
  const openVerifySheet = () => {
    if (!upgradeSheet) return setOpen(true)
    upgradeSheet.showGate({ kind: 'verify', audience: 'tutor', title: VERIFY_SHEET_TITLE, body: VERIFY_SHEET_TEXT, href: VERIFY_BADGE_HREF, ctaLabel: VERIFY_NOW, actionable: true })
  }
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const state = verificationFeeCardState({ feePaid, verifiedOk, findable })

  const trigger =
    verifiedOk ? (
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Verified — see what your verification gives you"
        className="inline-flex items-center align-middle"
      >
        <span className="grid h-5 w-5 place-items-center rounded-full bg-tm-green-deep text-white">
          <Check size={13} strokeWidth={3} aria-hidden />
        </span>
      </button>
    ) : verificationPending ? (
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex flex-col rounded-full bg-tm-tint-gold px-2.5 py-0.5 align-middle leading-none text-tm-gold-ink"
      >
        <span className="text-[11px] font-bold leading-none">Verification pending</span>
      </button>
    ) : paymentUnderReview ? (
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex flex-col rounded-full bg-tm-tint-gold px-2.5 py-0.5 align-middle leading-none text-tm-gold-ink"
      >
        <span className="text-[11px] font-bold leading-none">Payment under review</span>
      </button>
    ) : (
      <button
        ref={triggerRef}
        type="button"
        onClick={openVerifySheet}
        data-not-verified-chip=""
        // PR-17 E.5: a neutral grey chip, not a red alarm, beside the name.
        className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-0.5 align-middle text-[11px] font-bold text-slate-700"
      >
        <BadgeCheck size={13} aria-hidden /> Not verified yet
      </button>
    )

  return (
    <>
      {trigger}
      <VerifyBenefitsDialog open={open} onClose={() => setOpen(false)} state={state} payHref={paymentUnderReview ? undefined : payHref} />
    </>
  )
}
