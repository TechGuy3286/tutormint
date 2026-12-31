import { showUpgradePrompts } from '@/lib/upgradesPausedCore'
import { redirect } from 'next/navigation'
import { Send, MessageSquare, Video, Briefcase, Eye, Heart, Search, Clapperboard, Trophy } from 'lucide-react'

import Breadcrumbs from '@/components/Breadcrumbs'
import CvCard from '@/components/tutor/CvCard'
import SavedJobsSection from '@/components/tutor/SavedJobsSection'
import TutorHeaderCard from '@/components/tutor/TutorHeaderCard'
import NextStepCard from '@/components/tutor/NextStepCard'
import PhaseTwoCard from '@/components/tutor/PhaseTwoCard'
import { showPhaseTwo } from '@/lib/onboarding/phaseTwoCore'
import { syncOnboardingNotice } from '@/lib/onboardingNotice'
import Link from 'next/link'
import { quotaCounter } from '@/lib/tutorDashboard'
import DashboardActionBar from '@/components/dashboard/DashboardActionBar'
import { CountGrid, type CountTile } from '@/components/tutor/DashboardCards'

import { getSessionUser } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { computeCompletion } from '@/lib/completion'
import { getEntitlements } from '@/lib/entitlements'
import { savedJobsForTutor, resolveTutorScope, tutorFeed, feedGenderFilter, browseJobs, NO_JOB_FILTERS } from '@/lib/jobFeed'
import TuitionsWaitingCard from '@/components/tutor/TuitionsWaitingCard'
import TuitionDeckLoader from '@/components/tutor/deck/TuitionDeckLoader'
import { readDocPeriod } from '@/lib/docPeriodRead'
import { docsDue, REMINDER_TEXT, UPLOAD_NOW, DOCS_UPLOAD_HREF } from '@/lib/docPeriodCore'
import { unreadMessageCount } from '@/lib/messaging'
import { loadDirectoryStatus } from '@/lib/directoryStatus'
import { viewSummary } from '@/lib/profileViews'
import { canDownloadCv } from '@/lib/cv/access'
import { needsOnboarding } from '@/lib/onboardingGate'
import { loadReceiptState } from '@/lib/payments/receipt'
import PaymentReviewNotice from '@/components/payments/PaymentReviewNotice'
import WhatsMissing from '@/components/tutor/WhatsMissing'
import EmailConfirmReminder from '@/components/account/EmailConfirmReminder'
import SubjectCapBanner from '@/components/tutor/SubjectCapBanner'
import { savedSubjectCount } from '@/lib/subjectLimit'
import { loadWhatsMissing } from '@/lib/whatsMissing'
import { headerSteps } from '@/lib/onboarding/missingItems'
import { emailReminderNeeded } from '@/lib/emailConfirmCore'
import { loadPaymentsHistory } from '@/lib/paymentsHistory'
import PaymentsRefunds from '@/components/dashboard/PaymentsRefunds'
import VerifiedOnceBanner from '@/components/tutor/VerifiedOnceBanner'
import { firstVerifiedVisit } from '@/lib/verifiedBanner'
import ShareStatusButton, { StatusShareCard } from '@/components/tutor/ShareStatusButton'
import { statusImageFacts } from '@/lib/social/statusImage'
import { createAdminClient } from '@/lib/supabase/admin'
import { applyBlocksFor } from '@/lib/applyBlockServer'
import MyApplicationsSection from '@/components/tutor/MyApplicationsSection'
import { tutorApplicationCards } from '@/lib/applicationTracking'

// The tutor dashboard — one profile card and a few (PR19).
//
// One phone layout at every width: a single narrow centred column (~480px). The
// profile card at the top holds everything about the tutor (badges, verify,
// completion, profile views, links). Below it: count tiles, the matching tuitions,
// the CV, and the saved-tuitions list. Nothing else, no loose text. Bottom padding
// keeps the floating WhatsApp button off the cards.

export const dynamic = 'force-dynamic'

export default async function TutorDashboardPage() {
  const session = await getSessionUser()
  const userId = session!.user.id

  if (await needsOnboarding(userId)) redirect('/tutor/onboarding')

  const supabase = await createClient()

  const [{ data: tutorProfile }, completion, ent, directory] = await Promise.all([
    supabase.from('tutor_profiles').select('slug, city, gender, video_youtube_id').eq('id', userId).maybeSingle(),
    computeCompletion(userId),
    getEntitlements(userId),
    loadDirectoryStatus(userId),
  ])

  // "What's missing" and the email reminder (owner, 13 Oct 2026).
  const [whatsMissing, { data: emailRow }, subjectCount] = await Promise.all([
    loadWhatsMissing(userId),
    supabase.from('profiles').select('email, email_pending_confirm').eq('id', userId).maybeSingle(),
    // Over the 15-subject limit? (owner, 27 Oct 2026) — a banner, never a trim.
    savedSubjectCount(supabase, userId).catch(() => 0),
  ])
  const emailToConfirm = emailReminderNeeded({ email: emailRow?.email as string | null, pending: !!emailRow?.email_pending_confirm })
    ? ((emailRow?.email as string | null) ?? null)
    : null

  const directoryListed = directory.listed
  const city = (tutorProfile?.city as string | null) ?? null
  const paymentsHistory = await loadPaymentsHistory(userId)
  // The "You're verified" banner shows ONCE — the first dashboard visit after the
  // badge is assigned; this call records the showing (owner, 5 Oct 2026).
  const showVerifiedOnce = await firstVerifiedVisit(userId, !!ent.verified)
  // The WhatsApp status image (owner, 26 Oct 2026): a "Share on WhatsApp Status"
  // button for a tutor with the Verified badge, and a one-time card they dismiss.
  const statusSvc = createAdminClient()
  const statusImg = statusSvc ? await statusImageFacts(statusSvc, userId) : null
  const statusCardOpen =
    !!statusImg?.allowed && statusSvc
      ? !((await statusSvc.from('tutor_profiles').select('status_card_dismissed_at').eq('id', userId).maybeSingle()).data?.status_card_dismissed_at)
      : false
  // A bank-transfer receipt for the fee is with staff (owner, 11 Oct 2026): the
  // dashboard says "Payment under review" in place of every pay prompt, and a
  // refused receipt shows its reason with a way to send a new one.
  const feeReceipt = ent.verified ? null : await loadReceiptState(userId, 'verified')
  const feeUnderReview = feeReceipt?.state === 'under_review'

  // PR71: the tutor's own city+areas scope drives both the "Tuitions for you"
  // tile and the action-bar count, so both agree with what /browse/tuitions
  // shows a signed-in tutor. No city/areas yet → the whole open board.
  const tutorScope = await resolveTutorScope(supabase, userId)
  const viewerGender = feedGenderFilter(tutorScope?.gender)

  const [views, unread, { data: apps }, { data: demos }, savedJobs, feed, docPeriod] =
    await Promise.all([
      viewSummary(userId, ent.canSeeViewerIdentity, 20),
      unreadMessageCount(userId),
      supabase.from('applications').select('id, job_id, withdrawn_at, created_at').eq('tutor_id', userId),
      supabase.from('demo_requests').select('id, status').eq('tutor_id', userId),
      savedJobsForTutor(userId),
      // PR85: the count is the feed's first non-empty fallback level, gender-filtered.
      // PR-42: the same call returns the first 3 tuitions for the unpaid top card.
      tutorScope
        ? tutorFeed(supabase, tutorScope, viewerGender, { limit: 3 })
        : browseJobs({ ...NO_JOB_FILTERS, viewerGender }, 3).then((r) => ({ ...r, level: 2 as const, message: null, nearby: [] as string[] })),
      readDocPeriod(userId),
    ])
  const boardCount = feed.total

  const liveApps = (apps ?? []).filter((a) => !a.withdrawn_at)
  // My applications, with each one's stage, and the Hired count — on the
  // tutor's OWN dashboard only (owner, 22 Oct 2026).
  const myApplications = await tutorApplicationCards(userId)
  const hiredCount = myApplications.filter((a) => a.stage === 'hired').length
  // PR-16: "7 applied · 0 hired" — both numbers from the SAME list (live,
  // not withdrawn), so the tile, the Hired tile and the section always agree.
  const appliedCount = myApplications.length
  const hasVideo = !!(tutorProfile?.video_youtube_id as string | null)
  // Why Apply is inactive on each saved tuition (owner, 5 Oct 2026).
  const savedApplyBlocks = await applyBlocksFor(supabase, userId, ent, savedJobs)
  // PR-42: the unpaid top card's three tuitions and why Apply is inactive on each.
  const feePaidForCard = (whatsMissing?.summary.steps ?? []).some((i) => i.key === 'verify' && i.done)
  const waitingBlocks = !feePaidForCard ? await applyBlocksFor(supabase, userId, ent, feed.jobs) : {}
  const appliedJobIds = liveApps.map((a) => a.job_id as string)
  const liveDemos = (demos ?? []).filter((d) => ['requested', 'accepted'].includes(d.status as string)).length

  const percent = whatsMissing?.summary.percent ?? completion?.percent ?? session?.profile?.profile_completion ?? 0
  // PR-26: ONE progress reading everywhere — "Required: X of Y done" / "All
  // required steps done ✓ · N optional left", from every step (Required or Optional).
  const stepItems = whatsMissing?.summary.steps ?? []
  const steps = headerSteps(whatsMissing?.summary)
  // C.6: the bell's one "Continue onboarding · Required: X of Y done" line, kept current.
  if (stepItems.length > 0) await syncOnboardingNotice(userId, stepItems)
  const publicHref = directoryListed && tutorProfile?.slug ? `/tutor/${tutorProfile.slug}` : null
  // PR-35 B.6: the Phase 2 card for a paid tutor — "Complete your profile: X%"
  // with each item still to do (the shared completion rule, fee left out).
  const phaseTwo = (whatsMissing?.summary.missing ?? []).filter((m) => m.key !== 'verify').map((m) => ({ key: m.key, step: m.step, button: m.button }))
  const feePaidNow = stepItems.some((i) => i.key === 'verify' && i.done)

  // "Find tuitions to apply for" bar (PR42 §2, PR71 §2). The count uses the same
  // city+areas default as /browse/tuitions, so the number here matches the list
  // the link opens (bare /browse/tuitions applies the tutor's default). A tutor
  // with no city/areas gets a prompt to add their area rather than a figure.
  const findTuitionsLine =
    tutorScope && boardCount > 0
      ? `${boardCount} tuition${boardCount === 1 ? '' : 's'} in your areas`
      : tutorScope
        ? 'No tuitions in your areas yet — new ones are posted daily'
        : 'Add your area in Edit Profile to see tuitions near you'
  const findTuitionsHref = '/browse/tuitions'

  // The shared-pool applications quota (PR106-D §9): shown on the My-applications
  // tile. Basic "x of 10", Premium "x of 100", Featured "Unlimited" (never a
  // number). Only a tutor who is on a plan (fee paid) sees a count.
  // The quota rule itself is unchanged — `q` still drives the "Get more
  // applications" link at ~80% used (PR106-D §9).
  const q = quotaCounter({ plan: ent.plan, used: ent.quotaUsed, quota: ent.quota })
  // Live subline (owner, 5 Oct 2026): "6 applied · 1 number viewed" — the two
  // things that spend the pool (PR-46: Basic one time, a paid plan per plan), counted from their own rows. Only
  // "6 applied" when nothing was viewed. The big number (all live applications)
  // and the quota rule itself are unchanged.
  const findable = percent >= 100 && ent.verified && ent.badges.includes('Verified')

  // Seven tiles, seven distinct tones — no two share a colour (PR32 §2). The
  // seventh is the optional Intro video tile (PR76 §D.3), its own mint tint.
  const tiles: CountTile[] = [
    { key: 'apps', icon: <Send aria-hidden size={18} />, value: <span className="text-[13px] leading-tight">{appliedCount} applied</span>, label: 'My applications', href: '/tutor/dashboard/applications', tone: 'sky', tip: 'Tuitions you have applied to' },
    // ONE NUMBER (owner, 5 Oct 2026): the big number is the UNREAD count — the
    // same unreadMessageCount the header icon reads — and the red badge shows
    // only while it is above 0. At 0 the tile reads 0 with no dot.
    { key: 'messages', icon: <MessageSquare aria-hidden size={18} />, value: unread, label: 'Messages', note: 'unread', href: '/tutor/dashboard/messages', tone: 'navy', badge: unread, tip: 'Unread messages from parents' },
    { key: 'demos', icon: <Video aria-hidden size={18} />, value: liveDemos, label: 'Demo requests', href: '/tutor/dashboard/demos', tone: 'red', highlight: liveDemos > 0, tip: 'Demo lessons parents have asked you for' },
    { key: 'tuitions', icon: <Briefcase aria-hidden size={18} />, value: boardCount, label: 'Tuitions for you', href: '/browse/tuitions', tone: 'gold', tip: tutorScope ? 'Open tuitions in your city and areas' : 'Open tuitions — add your area in Edit Profile to narrow this' },
    { key: 'hired', icon: <Trophy aria-hidden size={18} />, value: hiredCount, label: 'Hired', href: '#my-applications', tone: 'green', tip: 'Tuitions you got through TutorMint' },
    { key: 'views', icon: <Eye aria-hidden size={18} />, value: views.thisWeek, label: 'Profile views', note: 'this week', href: '/tutor/dashboard/views', tone: 'teal', tip: 'Parents who viewed your profile this week' },
    { key: 'saved', icon: <Heart aria-hidden size={18} />, value: savedJobs.length, label: 'Saved tuitions', href: '#saved-tuitions', tone: 'violet', tip: 'Tuitions you saved to look at later' },
    // Optional, no pressure — a label-only action tile opening the existing
    // upload flow. It is not a completion item (§C.6).
    { key: 'video', icon: <Clapperboard aria-hidden size={18} />, value: <span className="text-[13px] leading-tight">{hasVideo ? 'Added ✓' : 'Add video'}</span>, label: 'Intro video', href: '/tutor/dashboard/video', tone: 'pink', tip: 'Optional — a short hello for parents' },
  ]

  return (
    <main className="min-h-screen bg-tm-bg px-4 pt-3 pb-8">
      {/* PR-16: the phone column, widened on desktop so the tiles run four to a row. */}
      <div className="mx-auto w-full max-w-[480px] space-y-3 md:max-w-[720px]">
        <Breadcrumbs items={[{ label: 'Dashboard' }]} />

        {/* PR-43: the daily tuition swipe deck — asked for after load; its code is its own chunk. */}
        <TuitionDeckLoader />

        {/* 3.1 Profile card — minimal. */}
        <TutorHeaderCard
          name={session?.profile?.full_name ?? 'Your profile'}
          avatarUrl={session?.profile?.avatar_url ?? null}
          gender={(tutorProfile?.gender as string | null) ?? null}
          city={city}
          verified={ent.verified}
          planName={ent.planName}
          badges={ent.badges}
          verificationPending={!!ent.verificationPending}
          findable={findable}
          steps={steps}
          publicHref={publicHref}
          paymentUnderReview={feeUnderReview}
        />

        {/* A gentle reminder while the email waits for its link — it blocks nothing. */}
        {emailToConfirm && <EmailConfirmReminder email={emailToConfirm} />}

        <SubjectCapBanner count={subjectCount} href="/tutor/dashboard/settings" />

        {feeReceipt && <PaymentReviewNotice receipt={feeReceipt} href="/pay/choose?plan=verified" />}

        {/* PR-42: paid tutors who signed up from 1 Jan 2027 — on every visit
            until the CNIC number and both photos are uploaded. No date, no countdown. */}
        {docsDue(docPeriod) && (
          <div data-docs-banner="" className="space-y-2 rounded-2xl border border-tm-red/30 bg-tm-tint-red px-4 py-3 text-center">
            <p className="text-sm font-black text-tm-red-hover">{REMINDER_TEXT}</p>
            <Link
              href={DOCS_UPLOAD_HREF}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-tm-red px-5 text-xs font-bold text-white hover:bg-tm-red-hover"
            >
              {UPLOAD_NOW}
            </Link>
          </div>
        )}

        {/* PR-42: unpaid — "[N] tuitions in [City] are waiting for you" with three
            matching tuitions; Apply opens "Verify your account to apply". */}
        {!feePaidNow && (
          <TuitionsWaitingCard
            total={boardCount}
            city={city}
            level={feed.level}
            fallback={feed.message?.en ?? null}
            jobs={feed.jobs}
            blocks={waitingBlocks}
            appliedIds={appliedJobIds}
          />
        )}

        {/* PR-17 E.3: "Continue onboarding" while a required step is left
            (PR-42: the "Pay the Verification Fee" box is gone — paying is asked
            at the moment of action). */}
        <NextStepCard items={stepItems} tuitions={boardCount} city={city} feeUnderReview={feeUnderReview} />

        {/* PR-35 B.6: after the fee — "Complete your profile: X%", each item a
            tap-to-finish button; gone at 100%. */}
        {showPhaseTwo(feePaidNow, percent, phaseTwo.length) && <PhaseTwoCard percent={percent} items={phaseTwo} />}

        {/* PR106-H4 §2: a required document was rejected — the badge is paused and
            new activity is blocked. ONE screen, naming the document, with a button
            straight to the re-upload step. Takes precedence over the verified line. */}
        {ent.docRejected && ent.rejectedDoc ? (
          <div className="space-y-2 rounded-2xl border border-tm-red/30 bg-tm-tint-red px-4 py-3 text-center">
            <p className="text-sm font-black text-tm-red-hover">
              Please upload a correct {ent.rejectedDoc.label} to continue.
            </p>
            <Link
              href={ent.reuploadHref ?? '/tutor/dashboard/settings#identity'}
              className="inline-flex min-h-[40px] items-center justify-center rounded-xl bg-tm-red px-5 text-xs font-bold text-white hover:bg-tm-red-hover"
            >
              Upload now
            </Link>
          </div>
        ) : showVerifiedOnce ? (
          /* PR106-H4 §1/§3: verified the moment the fee is paid. Shown ONCE
             (owner, 5 Oct 2026): fades after 3 s and collapses; the server has
             already recorded it, so it never returns on any device. */
          <VerifiedOnceBanner />
        ) : null}

        {statusImg?.allowed && statusImg.key && (statusCardOpen ? (
          <StatusShareCard imageKey={statusImg.key} name={statusImg.firstName} />
        ) : (
          <div className="flex justify-end">
            <ShareStatusButton imageKey={statusImg.key} name={statusImg.firstName} />
          </div>
        ))}

        {/* Action bar — the main thing a tutor comes back to do (PR42 §2). PR-42:
            unpaid tutors have the tuitions card at the top instead. */}
        {feePaidNow && <DashboardActionBar
          href={findTuitionsHref}
          label="Find tuitions to apply for"
          line={findTuitionsLine}
          tone="green"
          icon={<Search aria-hidden size={20} />}
        />}

        {/* PR106-D §8: the "Your verification fee" card is removed — its content
            is now the pop-up behind the dashboard badge. §9: the applications
            quota moved onto the My-applications tile below. */}

        {/* 3.2 Count tiles, two to a row. */}
        <CountGrid tiles={tiles} compact />

        {/* PR106-D §9: "Get more applications" at ~80% used (Basic/Premium only). */}
        {q.showGetMore && showUpgradePrompts() && (
          <Link
            href="/membership-plans?for=tutors"
            className="block text-center text-[11px] font-bold text-tm-navy underline-offset-2 hover:underline"
          >
            Get more applications
          </Link>
        )}

        {/* My applications and where each stands (owner, 22 Oct 2026). */}
        <div id="my-applications-list" className="scroll-mt-3">
          <MyApplicationsSection cards={myApplications} hired={hiredCount} />
        </div>

        {/* 3.3 Your CV. */}
        <CvCard canDownload={canDownloadCv(ent)} />

        {/* 3.4 Saved tuitions (hidden when empty; the count tile links here). */}
        <div id="saved-tuitions" className="scroll-mt-3">
          <SavedJobsSection initial={savedJobs} viewerCity={city} appliedIds={appliedJobIds} applyBlocks={savedApplyBlocks} />
        </div>

        {/* PR106-H4 §4.12 — payments & refunds (hidden when empty). */}
        <PaymentsRefunds rows={paymentsHistory} />

        {/* PR-17 E.4: "Your profile on Google" — at the bottom, closed until opened. */}
        {whatsMissing && (
          <WhatsMissing
            line={whatsMissing.summary.line}
            percent={whatsMissing.summary.requiredPercent}
            missing={[]}
            google={whatsMissing.google}
            collapsed
          />
        )}
      </div>
    </main>
  )
}
