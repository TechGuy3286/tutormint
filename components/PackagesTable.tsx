import Link from 'next/link'
import { Check, ShieldCheck } from 'lucide-react'
import BadgeRow from '@/components/badges/BadgeRow'
import FeaturedTag from '@/components/badges/FeaturedTag'
import type { BadgeName } from '@/lib/planBadges'
import BuyButton from '@/components/membership-plans/BuyButton'
import { formatDate } from '@/lib/datetime'
import { COMING_SOON_LABEL, upgradeBlocked } from '@/lib/upgradesPausedCore'
import { buyButtonState, type RunningPlan } from '@/lib/planPurchaseCore'
import { planRows, TUTOR_PLANS_FOOTNOTE, type PlanRow } from '@/lib/planFeaturesCore'

// The plan matrix, rendered from the `plans` table (owner PR12/§1.2).
//
// Prices, quotas and powers are read from the database rather than written
// here, so what a member is shown and what lib/entitlements.ts actually grants
// come from the same row and cannot drift. Every card's per-plan facts — its
// price, its quota, and which of the columns below it has — come from the plan
// row; the only strings in this file are the LABELS that describe a column
// (what "can_view_contact" means in words) and a tiny set of universal
// free-tier truths the plans table has no column for (browse, reply, CV).
//
// THE DELTA MODEL (owner PR13 §1.4/§1.5). The free card lists its own features;
// every paid card leads with "Everything in <free>, plus:" and lists ONLY what
// it adds over the free tier — so no free feature ever reads as missing on a
// paid card, and the additions are computed from the columns, never typed.

// PR-46: the feature rules live in lib/planFeaturesCore (the limit sheet reads
// the same lines). Re-exported so the page keeps one import.
export type { PlanRow }

/** The Urdu line under Activation (owner's exact text, 26 Oct 2026). */
export const ACTIVATION_URDU = 'ادائیگی بینک ٹرانسفر کے ذریعے کریں — JazzCash، Easypaisa یا کسی بھی بینک ایپ سے Raast کے ذریعے — اور رسید اپ لوڈ کریں۔ تصدیق کے بعد آپ کا اکاؤنٹ فعال کر دیا جائے گا۔'

export default function PackagesTable({
  plans,
  audience,
  currentPlan,
  expiresAt,
  highlight,
  instantActivation,
  signedIn,
  verified,
  checkoutOpen,
  hideTransfer = false,
  onlineOff = false,
  viewerAudience = null,
  feePaid = false,
  returnTo = null,
}: {
  plans: PlanRow[]
  audience: 'tutor' | 'parent'
  currentPlan: string | null
  expiresAt: string | null
  /** From ?plan= — the card an upgrade prompt sent them here to look at. */
  highlight: string | null
  /** True when a gateway is live; false while manual transfer is the path. */
  instantActivation: boolean
  signedIn: boolean
  /** Identity verified. Only gates the free tier's "Get verified" CTA. */
  verified: boolean
  /** Whether this viewer may check out at all during the gated launch (PR98 §2).
   *  When false, the paid cards show a "not open yet" note instead of a button. */
  checkoutOpen: boolean
  /** PR106-G4b §3 — owner/staff (switch "Staff only") hide the "Pay by bank
   *  transfer" option on each card. Default false keeps it for everyone else. */
  hideTransfer?: boolean
  /** Item 19: the owner switched online payment off — Buy goes to bank transfer. */
  onlineOff?: boolean
  /** The signed-in viewer's own audience (PR-13), null when signed out or staff. */
  viewerAudience?: 'tutor' | 'parent' | null
  /** Tutor only: the one-time Verification Fee is paid (PR-13 — plans need it first). */
  feePaid?: boolean
  /** PR-46: the tuition to come back to after paying (the limit sheet's ?next=). */
  returnTo?: string | null
}) {
  void hideTransfer
  void onlineOff
  const currentRank = plans.find((p) => p.code === currentPlan)?.search_rank ?? 0
  // The paid plan running now (free tiers have no end date) — PR-13 extend/upgrade.
  const running: RunningPlan = currentPlan && expiresAt ? { code: currentPlan, rank: currentRank, expiresAt } : null
  const free = plans.find((p) => p.price_pkr === 0) ?? null

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {plans.map((p) => {
          const mine = p.code === currentPlan
          const spotlit = !mine && p.code === highlight
          const isFree = p.price_pkr === 0
          const lower = !mine && p.search_rank < currentRank
          // PR-13: the paid card's button, from one pure rule (lib/planPurchaseCore).
          const buy = isFree
            ? null
            : buyButtonState({
                signedIn,
                viewerAudience,
                cardAudience: audience,
                feePaid,
                current: running,
                plan: { code: p.code, rank: p.search_rank },
                blocked: upgradeBlocked(p.code, p.price_pkr),
              })

          // The free card shows its own features; a paid card shows only the
          // additions over the free tier (owner PR13 §1.4/§1.5). The tutor free
          // card is the exact fixed list (owner PR14 §4.1).
          const rows = planRows(p, audience, free)

          return (
            <section
              key={p.code}
              className={`relative flex flex-col gap-3 rounded-2xl border bg-white p-5 ${
                mine
                  ? 'border-tm-green-deep ring-1 ring-tm-green-deep'
                  : spotlit
                    ? 'border-tm-red ring-2 ring-tm-red/30'
                    : 'border-gray-200'
              }`}
            >
              {p.tag_label && (
                <span className="absolute right-4 top-4">
                  <FeaturedTag />
                </span>
              )}

              <div className="space-y-1">
                <h2 className="text-base font-black text-tm-navy">{p.name}</h2>
                {/* §1.3: "Rs. 499*" / "Rs. 999*", no "/ month" on the card — the
                    30-day term and non-refundable note are in the footnote below
                    the cards. */}
                <p className="text-2xl font-black text-tm-navy">
                  {isFree ? 'Free' : <>Rs. {p.price_pkr.toLocaleString('en-PK')}*</>}
                </p>
                {/* The free tutor card is the plan a tutor is on AFTER the
                    one-time verification fee — stated in words, no amount (the
                    fee's price lives only on the payment page). */}
                {isFree && audience === 'tutor' && (
                  <p className="text-[11px] font-semibold text-gray-500">After the one-time Verification Fee</p>
                )}
              </div>

              {/* No Urdu beside the badge names on this page (owner, 9 Nov 2026). */}
              <BadgeRow badges={(p.badges ?? []) as BadgeName[]} size="sm" showLabel showUrdu={false} />

              {!isFree && free && (
                <p className="text-[11px] font-black text-tm-navy">Everything in {free.name}, plus:</p>
              )}

              <ul className="flex-1 space-y-1.5 text-xs">
                {rows.map((label, i) => (
                  <li key={i} className="flex items-start gap-1.5 text-slate-700">
                    <Check size={14} className="mt-px shrink-0 text-tm-green-deep" aria-hidden="true" />
                    <span>{label}</span>
                  </li>
                ))}
              </ul>

              {mine ? (
                <div className="space-y-2">
                  <div className="rounded-xl bg-tm-green-deep/10 p-3 text-center">
                    <p className="text-[11px] font-black text-tm-green-deep">
                      Current plan
                      {expiresAt ? ` · runs until ${formatDate(expiresAt)}` : ''}
                    </p>
                  </div>
                  {/* PR-13: paying again for the plan you hold adds 30 days to its end date. */}
                  {buy === 'extend' && checkoutOpen && (
                    <BuyButton planCode={p.code} planName={p.name} cardAudience={audience} state="extend" returnTo={returnTo} />
                  )}
                </div>
              ) : lower ? (
                // No downgrade offers: a member never sees a button for a tier
                // below the one they hold.
                null
              ) : isFree ? (
                // The free tier. Show how to reach it only when the member is not
                // verified yet; a verified member sees nothing here. A tutor
                // reaches it through the one-time verification fee, a parent
                // through free CNIC + address verification.
                !verified ? (
                  <Link
                    href={audience === 'tutor' ? '/tutor/complete-profile?step=verify' : '/parent/dashboard/settings?open=mobile'}
                    className="gap-1.5 inline-flex min-h-[44px] items-center justify-center rounded-xl border border-gray-200 px-4 text-xs font-bold text-slate-700"
                  >
                    <ShieldCheck aria-hidden size={14} />
                    {audience === 'tutor' ? 'Get verified' : 'Verify your mobile (free)'}
                  </Link>
                ) : null
              ) : buy === 'coming_soon' ? (
                // A paused plan (upgradeBlocked — none since PR-14; tutor Featured was paused in PR-13).
                // The card stays visible; nothing can be bought from it.
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  className="min-h-[44px] w-full cursor-not-allowed rounded-xl bg-gray-200 px-4 text-xs font-bold text-slate-700"
                >
                  {COMING_SOON_LABEL}
                </button>
              ) : buy === 'other_audience' ? (
                <p className="rounded-xl bg-tm-bg p-3 text-center text-[11px] font-semibold text-gray-500">
                  {audience === 'tutor' ? 'For tutor accounts.' : 'For parent accounts.'}
                </p>
              ) : buy === 'lower' ? null : checkoutOpen && buy ? (
                <BuyButton planCode={p.code} planName={p.name} cardAudience={audience} state={buy} emphasis={spotlit} returnTo={returnTo} />
              ) : (
                // Gated launch (PR98 §2): online payment is not open to this
                // account yet. Plain note, no price.
                <p className="rounded-xl bg-tm-bg p-3 text-center text-[11px] font-semibold text-gray-500">
                  Online payment is not open yet.
                </p>
              )}
            </section>
          )
        })}
      </div>

      {/* §1.4: the asterisk footnote, directly under the cards, per tab. */}
      <p className="text-[11px] text-gray-500">
        {audience === 'tutor'
          ? TUTOR_PLANS_FOOTNOTE
          : '*Featured runs for 30 days from the day it activates. Non-refundable.'}
      </p>

      {/* The monthly-plan terms — once per tab (owner PR13 §1.6). Scoped to the
          paid MONTHLY plans so a tutor never reads "no refunds / 30 days" as
          applying to the one-time verification fee. */}
      <section className="space-y-2 rounded-2xl border border-gray-200 bg-white p-4 text-xs leading-relaxed">
        <p className="text-xs font-black text-tm-navy">
          {audience === 'tutor'
            ? 'About the monthly plans (Premium and Featured)'
            : 'About the monthly plan (Featured)'}
        </p>
        <p>
          <strong className="text-tm-navy">Changing plan.</strong> Buying a different plan
          replaces the one you are on and runs a fresh 30 days from the moment it activates. There
          is no proration and no partial credit for the days left on your old plan.
        </p>
        <p>
          <strong className="text-tm-navy">Activation.</strong>{' '}
          {/* One line whatever the active gateway (owner, 7 Oct 2026): online
              payments are automatic, bank transfers are checked by the team. */}
          Pay from JazzCash, Easypaisa or any bank app using Raast or bank transfer, then upload your
          receipt. Our team confirms it, usually within a few hours. You will get a notification the
          moment your plan starts.
          <span lang="ur" dir="rtl" className="mt-0.5 block text-gray-500">
            {ACTIVATION_URDU}
          </span>
        </p>
        {audience === 'tutor' && (
          <p>
            <strong className="text-tm-navy">Your month starts the day you’re verified.</strong> If you
            choose Premium or Featured earlier, the 30 days start the day you’re verified and your
            profile is complete (mobile, city, area, subjects, gender).
          </p>
        )}
        <p>
          <strong className="text-tm-navy">No refunds.</strong> Plans are non-refundable once
          activated, including if you change plan part-way through a month. This is set out in the{' '}
          <Link href="/terms" className="font-bold text-tm-red hover:underline">
            Terms
          </Link>
          .
        </p>
        <p>
          <strong className="text-tm-navy">When a plan ends.</strong> There is no grace period,
          and nothing is deleted. Your chats, applications, shortlists and posts all stay in your
          dashboard — only the plan powers switch off.
        </p>
      </section>
    </div>
  )
}
