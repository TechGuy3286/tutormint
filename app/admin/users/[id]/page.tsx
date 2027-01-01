import Link from 'next/link'
import RatingStars from '@/components/RatingStars'
import { Suspense } from 'react'
import { avatarOriginalUrl } from '@/lib/avatarCrop'
import NameChangeCheck from '@/components/admin/NameChangeCheck'
import SecondRoleCard from './SecondRoleCard'
import { secondRoleState } from '@/lib/secondRole'
import { notFound } from 'next/navigation'
import { requireAdminRole, roleBadge, roleSatisfies, SCREEN_ACCESS, roleMayWrite } from '@/lib/adminAuth'
import ParentInterestPanel from '@/components/admin/ParentInterestPanel'
import { formatDate, formatDateTime } from '@/lib/datetime'
import { describeUtm } from '@/lib/utm'
import { describeSource } from '@/lib/signupSourceCore'
import { applicationStatus, jobStatus } from '@/lib/display'
import { createAdminClient } from '@/lib/supabase/admin'
import MemberActions from './MemberActions'
import NameEditForm from '@/components/admin/NameEditForm'
import { loadDirectoryStatus } from '@/lib/directoryStatus'
import { loadStaffCountsFor } from '@/lib/staffActivity'
import StaffActivityTable from '@/components/admin/StaffActivityTable'
import { flagStageLabel } from '@/lib/abuse/warnings'
import { flagSourceLabel } from '@/lib/adminFlagsShared'
import Timeline from './Timeline'
import { formatName } from '@/lib/formatName'
import { loadParentDocs } from '@/lib/parentDocuments'
import { loadDocumentStatuses } from '@/lib/tutorDocuments'
import { loadAdminLockInfo, type AdminLockInfo } from '@/lib/docLocks'
import { maskCnicHeavy } from '@/lib/cnic'
import ParentDocumentReview from '@/components/admin/ParentDocumentReview'
import AddressShow from '@/components/admin/AddressShow'
import { staffAddressFor } from '@/lib/cnicAddress'
import TutorDocumentReview from '@/components/admin/TutorDocumentReview'
import { docDecider } from '@/lib/docDecisionCore'
import { cnicNameDiffers } from '@/lib/memberNamesCore'
import { nameOwnerOnly } from '@/lib/nameEditCore'
import ProfileShareButtons from '@/components/admin/ProfileShareButtons'
import FixAddressButton from '@/components/admin/FixAddressButton'
import { showFixAddress } from '@/lib/slugFixCore'
import { profileShareState } from '@/lib/profileShareCore'
import { withShareMessages } from '@/lib/profileShare'
import { loadUnifiedTimeline } from '@/lib/memberTimeline'
import { activitySummaryLine, parseTimelineGroup } from '@/lib/memberTimelineCore'
import { loadActivitySummary } from '@/lib/adminActivity'
import { adminNotVerifiedReason, adminTutorVerified, docSummary } from '@/lib/tutorDocSummaryCore'
import { readDocPeriod } from '@/lib/docPeriodRead'
import { loadOnboardingSplit } from '@/lib/onboardingSettings'
import { splitForTutor } from '@/lib/onboardingSettingsCore'
import { readBeforeFeeDone } from '@/lib/onboardingStateRead'
import { pipeDocsOf } from '@/lib/tutorPipelineCardCore'
import { missingDocs, pipelineStage } from '@/lib/tutorPipelineCore'
import { documentsFact, emptySectionsLine, parentDocKind, tutorStatusFact, videoFact, type MemberBox } from '@/lib/memberPageCore'
import { paymentLabel, paymentPlanName, type PaymentFacts } from '@/lib/paymentLabelCore'
import { attemptsLine, groupPaymentLines } from '@/lib/paymentAttemptsCore'
import { waChatHref, waSendHref } from '@/lib/waLinkCore'
import { senderRefCode } from '@/lib/staffSignups'
import { normalisePkMobile } from '@/lib/phone'
import { staffWhatsAppNumber } from '@/lib/staffContactCore'
import { ExternalLink } from 'lucide-react'
import { loadOnePipeCard } from '@/lib/tutorPipeline'
import { isFollowStage } from '@/lib/tutorPipelineCore'
import LinkBankCredit from '@/components/admin/LinkBankCredit'
import MarkRefundedButton from '@/components/admin/MarkRefundedButton'
import { loadRefundDues } from '@/lib/feeMatch'
import { selfiePhotoMatchUsers } from '@/lib/selfieMatch'
import { blankPhotoFlags } from '@/lib/photoBlank'
import { canApprove } from '@/lib/adminAccessCore'
import { memberPageActions } from '@/lib/memberActionsCore'
import MemberTabs from '@/components/admin/MemberTabs'
import SendSocialLinksButton from '@/components/admin/SendSocialLinksButton'
import { socialLinksAllowed } from '@/lib/socialLinksCore'
import { editTabParts, memberEditHref } from '@/lib/memberEditCore'

import ConvertAccountCard from '@/components/admin/ConvertAccountCard'
import EraseAccountCard from '@/components/admin/EraseAccountCard'
import MaskedContact from '@/components/admin/MaskedContact'
import { NotInterestedChip } from '@/components/admin/PipelineActions'
import NotInterestedButton from '@/components/admin/NotInterestedButton'
import { niMemberPageAllowed } from '@/lib/notInterestedCore'
import { liveMark } from '@/lib/followUpDismissals'
import UndoMergeButton from '@/components/admin/UndoMergeButton'
import ViewAsButton from '@/components/admin/ViewAsButton'
import { liveMergeFor } from '@/lib/memberMerge'
import SendStatusImageButton from '@/components/admin/SendStatusImageButton'
import { statusImageFacts } from '@/lib/social/statusImage'
import { maskEmailDisplay, maskPhoneDisplay } from '@/lib/contactMaskCore'
import RestoreStaffCard from '@/components/admin/RestoreStaffCard'
import { canRestore as canRestoreStaff } from '@/lib/formerStaffCore'
import { STAFF_STATUS_EXTRA_COLS, isFormerStatus, leftAt, type StaffStatusRow } from '@/lib/staffStatusCore'
import { postedAsParent } from '@/lib/convertAccountCore'
import { loadErasure, loadPendingErasure } from '@/lib/accountErase'
import { eraseFailedLine, pkDate } from '@/lib/accountEraseCore'
import AdminAvatar from '@/components/admin/AdminAvatar'
import { pickAvatarSrc } from '@/lib/adminAvatarCore'
import { ERASE_BANNER, eraseContactPolicy, eraseDateLine } from '@/lib/eraseRequestedCore'
import OnItButton from '@/components/admin/OnItButton'
import { liveOnIt } from '@/lib/memberClaims'
import { loadStaffOptions } from '@/lib/applicationTracking'
import { tidyTitle } from '@/lib/cleanTitle'

// One member, everything about them in one place.
//
// PRIVACY: message events appear on the timeline as "a message was sent in
// thread X" and never as content. There is no way to open a conversation from
// this page — reading a thread requires a report that names it, which is the
// line CLAUDE.md draws and the reason the reports queue exists.
//
// Everything here is read with the service-role client: an admin needs to see
// a member's payments and subscriptions, and those tables are self-read under
// RLS by design.

export const dynamic = 'force-dynamic'

/** The request's clock, read once per render. */
const requestNow = () => Date.now()


export default async function AdminMemberPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ group?: string }>
}) {
  const actor = await requireAdminRole(...SCREEN_ACCESS.usersView)
  // The viewer's staff code on every site link in a WhatsApp text (owner, 23 Oct 2026).
  const senderCode = await senderRefCode(actor.id)
  const { id } = await params
  const group = parseTimelineGroup((await searchParams).group)

  const admin = createAdminClient()
  if (!admin) {
    return (
      <p className="rounded-xl border border-tm-red/30 bg-tm-tint-red p-4 text-xs font-bold text-tm-red">
        SUPABASE_SERVICE_ROLE_KEY is not configured on the server.
      </p>
    )
  }

  const { data: profile } = await admin
    .from('profiles')
    .select(
      `id, full_name, email, phone_number, whatsapp, avatar_url, role, admin_role, city, profile_completion, cnic_verified_at, address_verified_at, verification_state, is_suspended, suspension_reason, suspended_at, suspended_by, is_banned, banned_reason, paused_by_user_at, phone_verified_via, phone_verified_at, created_at, utm_source, utm_medium, utm_campaign, utm_content, linked_account_id, ${STAFF_STATUS_EXTRA_COLS}, merged_into, merged_at, erased_at, avatar_pending_url, name_rereview_at, name_rereview_from, cnic_name, display_name, cnic_name_mismatch_at`,
    )
    .eq('id', id)
    .maybeSingle()

  if (!profile) notFound()

  const isTutor = profile.role === 'tutor'
  // The one shared listing rule, so "Open public profile" shows only when the
  // page actually resolves (PR39).
  const directory = isTutor ? await loadDirectoryStatus(id) : null

  const [
    { data: tutor },
    { data: jobs },
    { data: applications },
    { data: payments },
    { data: subs },
    { data: reportsAbout },
    { data: reportsBy },
    { data: penalties },
    { data: abuseFlags },
  ] = await Promise.all([
    admin
      .from('tutor_profiles')
      .select('id, slug, verification_status, verified_fee_paid_at, video_status, video_visibility, rating_avg, rating_count, is_featured, gender, avatar_url')
      .eq('id', id)
      .maybeSingle(),
    admin
      .from('jobs')
      .select('id, job_tx_id, title, status, is_featured, created_at')
      .eq('parent_id', id)
      .order('created_at', { ascending: false })
      .limit(25),
    admin
      .from('applications')
      .select('id, job_id, status, withdrawn_at, created_at')
      .eq('tutor_id', id)
      .order('created_at', { ascending: false })
      .limit(25),
    admin
      .from('payments')
      .select('id, plan_code, amount_pkr, status, provider, created_at, screenshot_path, reference, refunded_amount_pkr, refunded_at, checkout_closed_at, checkout_close_reason')
      .eq('user_id', id)
      .order('created_at', { ascending: false })
      .limit(25),
    admin
      .from('subscriptions')
      .select('id, plan_code, status, starts_at, expires_at, source')
      .eq('user_id', id)
      .order('starts_at', { ascending: false })
      .limit(25),
    admin
      .from('reports')
      .select('id, reason, status, target_type, created_at')
      .eq('reported_id', id)
      .order('created_at', { ascending: false })
      .limit(25),
    admin
      .from('reports')
      .select('id, reason, status, target_type, created_at')
      .eq('reporter_id', id)
      .order('created_at', { ascending: false })
      .limit(25),
    admin
      .from('penalties_log')
      .select('id, kind, reason, created_at')
      .eq('user_id', id)
      .order('created_at', { ascending: false })
      .limit(25),
    admin
      .from('abuse_flags')
      .select('id, source, matched, status, warning_level, withheld, created_at')
      .eq('subject_id', id)
      .order('created_at', { ascending: false })
      .limit(25),
  ])

  // Titles for the tuitions this member applied to, so the applications panel
  // names the job rather than repeating its own status. One query for the
  // whole panel, and it is what makes each row linkable.
  const appliedJobIds = Array.from(
    new Set((applications ?? []).map((a) => a.job_id as string).filter(Boolean)),
  )
  const { data: appliedJobs } = appliedJobIds.length
    ? await admin.from('jobs').select('id, title').in('id', appliedJobIds)
    : { data: [] as Record<string, unknown>[] }
  const appliedJobTitle = new Map(
    (appliedJobs ?? []).map((j) => [j.id as string, tidyTitle(j.title as string | null)]),
  )

  // ONE timeline (owner, 20 Oct 2026): the member's own events, every admin
  // action about them (with who did it) and — for the roles that saw the old
  // Activity box — their visits. lib/memberTimeline.
  const withVisits = roleSatisfies(actor.adminRole, ['admin'])
  // The live "Not interested" mark — reason, note, who, when (owner, 11 Nov 2026).
  const niMark = await liveMark(id).catch(() => null)
  const [timeline, activity] = await Promise.all([
    loadUnifiedTimeline({ userId: id, group, withVisits }),
    withVisits ? loadActivitySummary(id) : Promise.resolve(null),
  ])

  // A staff account's work never shows in "Jobs (0)": a team tuition is posted
  // on the team account, so it belongs to that account, not the staff member.
  // The audit log records who ACTED, so read the staff card by actor (PR29 §2).
  const isStaff = profile.role === 'admin'
  const staffCounts = isStaff ? await loadStaffCountsFor(id) : null

  // ---- Documents box (owner, 8 Oct 2026): every member's submitted identity
  // documents, each approved or rejected on its own, right under the summary.
  // Parents: CNIC front + back and the typed address. Tutors: CNIC, profile
  // photo and selfie (the same review the tutor record uses). Images are served
  // only through /api/documents/[id]/preview (owner or staff, never public).
  const isParent = profile.role === 'parent' || profile.role === 'academy'
  const secondRole = await secondRoleState(id)
  // Which member-page actions this role gets (owner, 15 Nov 2026 — lib/memberActionsCore).
  const pageActs = memberPageActions(actor.adminRole, profile.role as string | null)
  // Backend Support decides documents too (owner, 5 Nov 2026, lib/docDecisionCore).
  const decidesDocs = docDecider(actor.adminRole) !== null
  const canReviewParent = roleMayWrite(actor.adminRole, SCREEN_ACCESS.parents) || decidesDocs
  const canReviewTutor = roleMayWrite(actor.adminRole, SCREEN_ACCESS.tutors) || decidesDocs
  const cnicNameShown = formatName((profile.cnic_name as string | null) ?? null) || null
  const nameMismatch = !!(profile.cnic_name_mismatch_at as string | null)
  const parentDocs = isParent ? await loadParentDocs(id) : null
  // A tutor's home address (owner, 27 Oct 2026): reviewed like a parent's.
  const tutorAddressLoaded = isTutor ? await loadParentDocs(id, { allowTutor: true }) : null
  const tutorAddressDocs = tutorAddressLoaded && (tutorAddressLoaded.address ?? '').trim() ? tutorAddressLoaded : null
  // The home address as staff receive it (PR-07): MASKED with its label; the
  // full address only through the reviewers' logged Show (address.reveal).
  const addrStaff = isTutor || isParent ? await staffAddressFor(id) : null
  let tutorDocs: {
    cnicFrontId: string | null
    cnicBackId: string | null
    selfieId: string | null
    statuses: Awaited<ReturnType<typeof loadDocumentStatuses>>
    cnicNumberMasked: string | null
    hasCnicNumber: boolean
  } | null = null
  // PR-36: the Owner's Tutor onboarding settings — the Documents status, the
  // Tutor status and the CNIC box follow them, like the public badge.
  // PR-42: tutors who signed up from 1 Jan 2027 give the CNIC after the fee.
  const split = isTutor ? splitForTutor(await loadOnboardingSplit(), (profile.created_at as string | null) ?? null) : null
  // Approved-document locks (owner, 9 Oct 2026) for whichever card renders.
  const lockInfo: AdminLockInfo | null = isTutor || isParent ? await loadAdminLockInfo(id) : null
  const canUnlock = roleMayWrite(actor.adminRole, SCREEN_ACCESS.documentUnlock)
  if (isTutor) {
    const { data: numRow } = await admin.from('profiles').select('cnic_number').eq('id', id).maybeSingle()
    const [{ data: idDocs }, statuses] = await Promise.all([
      admin
        .from('user_documents')
        .select('id, kind, label, created_at')
        .eq('user_id', id)
        .in('kind', ['cnic', 'selfie'])
        .eq('status', 'active')
        .order('created_at', { ascending: false }),
      loadDocumentStatuses(id),
    ])
    const d = (idDocs ?? []) as { id: string; kind: string; label: string | null }[]
    tutorDocs = {
      cnicFrontId: d.find((x) => x.kind === 'cnic' && (x.label ?? 'front') !== 'back')?.id ?? null,
      cnicBackId: d.find((x) => x.kind === 'cnic' && x.label === 'back')?.id ?? null,
      selfieId: d.find((x) => x.kind === 'selfie')?.id ?? null,
      statuses,
      cnicNumberMasked: maskCnicHeavy((numRow?.cnic_number as string | null) ?? null),
      hasCnicNumber: !!String(numRow?.cnic_number ?? '').trim(),
    }
  }
  // The Documents fact uses the tutor cards' words and colours (owner, 20 Oct
  // 2026): green approved, amber waiting or partly approved, red only for
  // rejected, grey for not uploaded.
  const docKind = tutorDocs && split
    ? docSummary(tutorDocs.statuses, null, split).kind
    : parentDocs
      ? parentDocKind([parentDocs.cnic, parentDocs.addressItem])
      : null
  const docFact = docKind ? documentsFact(docKind, { erased: !!profile.erased_at }) : null
  // PR-36: the Tutor status reads the public badge rule (fee + CNIC approved
  // or every Before-fee step done — the stored flag) and, before the fee, the
  // People stage under the Owner's settings. Never the CNIC photos alone.
  let tutorStatusLine: string | null = null
  if (isTutor && tutor && tutorDocs && split) {
    const feePaid = !!tutor.verified_fee_paid_at
    const beforeFeeDone = (await readBeforeFeeDone([id], admin)).has(id)
    const docPeriod = await readDocPeriod(id, admin)
    const pd = pipeDocsOf({ statuses: tutorDocs.statuses, oldestUploadAt: null })
    tutorStatusLine = tutorStatusFact(tutor.verification_status as string | null, {
      feePaid,
      verified: adminTutorVerified(feePaid, tutorDocs.statuses, beforeFeeDone, docPeriod),
      notVerified: adminNotVerifiedReason(feePaid, tutorDocs.statuses, beforeFeeDone, docPeriod),
      stage: pipelineStage({ ...pd, feePaid, completion: Number(profile.profile_completion ?? 0) || 0, split, cnicNumber: tutorDocs.hasCnicNumber }),
      missing: missingDocs({ ...pd, split, cnicNumber: tutorDocs.hasCnicNumber }),
    })
  }

  // Copy profile link / Share on WhatsApp — the public address, or why not.
  const shareState = isTutor
    ? profileShareState({ slug: (tutor?.slug as string | null) ?? null, listed: !!directory?.listed, blockers: directory?.blockers ?? [] })
    : null
  // …with the ready WhatsApp message (owner, 28 Oct 2026).
  const share = shareState ? ((await withShareMessages(new Map([[id, shareState]]))).get(id) ?? shareState) : null

  // Plain payment labels (owner, 20 Oct 2026). Amounts only for the viewers who
  // may see amounts (SCREEN_ACCESS.paymentAmounts: the Owner and the Partner).
  const showAmounts = roleSatisfies(actor.adminRole, SCREEN_ACCESS.paymentAmounts)
  // Refunds due (owner, 27 Oct 2026): shown until marked refunded — to the
  // roles that may see amounts (the Owner and the Partner).
  const refundDues = showAmounts ? (await loadRefundDues({ memberId: id }).catch(() => [])).filter((r) => !r.refundedAt) : []
  const nowMs = requestNow()
  const paymentRows = (payments ?? []).map((p) => {
    const facts: PaymentFacts = {
      planCode: (p.plan_code as string | null) ?? null,
      amountPkr: (p.amount_pkr as number | null) ?? null,
      status: p.status as string,
      provider: (p.provider as string | null) ?? null,
      createdAt: p.created_at as string,
      hasReceipt: !!p.screenshot_path || !!(p.reference as string | null)?.trim(),
      refundedAmountPkr: (p.refunded_amount_pkr as number | null) ?? null,
      refundedAt: (p.refunded_at as string | null) ?? null,
      checkoutClosedAt: (p.checkout_closed_at as string | null) ?? null,
      checkoutCloseReason: (p.checkout_close_reason as string | null) ?? null,
    }
    return { id: p.id as string, facts }
  })
  // PR-48: every staff WhatsApp uses the saved WhatsApp number, else the
  // VERIFIED mobile (lib/staffContactCore) — never an unverified one.
  const memberWa = staffWhatsAppNumber({
    whatsapp: (profile.whatsapp as string | null) ?? null,
    whatsappNumber: ((tutor as Record<string, unknown> | null)?.whatsapp_number as string | null | undefined) ?? null,
    mobile: (profile.phone_number as string | null) ?? null,
    mobileVerified: !!profile.phone_verified_at,
  })
  const memberMsisdn = memberWa.msisdn
  const callMsisdn = normalisePkMobile((profile.phone_number as string | null) ?? (profile.whatsapp as string | null) ?? null)
  // ONE WhatsApp button on this page (owner, 15 Nov 2026): a tutor due a
  // follow-up gets the stage's ready message from Contact, logged as on the
  // People card. (The separate "WhatsApp follow-up" on a payment row is gone.)
  const pipeCard = isTutor && roleMayWrite(actor.adminRole, SCREEN_ACCESS.unpaidSignups) ? await loadOnePipeCard(id).catch(() => null) : null
  const niButton =
    roleMayWrite(actor.adminRole, isTutor ? SCREEN_ACCESS.unpaidSignups : SCREEN_ACCESS.signups) &&
    niMemberPageAllowed({ role: profile.role as string | null, feePaid: !!tutor?.verified_fee_paid_at, marked: !!niMark })
  const pipeContact =
    pipeCard && isFollowStage(pipeCard.stage) && !pipeCard.notInterested && pipeCard.follow && (memberMsisdn || callMsisdn)
      ? {
          stage: pipeCard.stage,
          nextKind: pipeCard.follow.nextKind,
          links: {
            waHref: memberMsisdn && pipeCard.message ? waSendHref(memberMsisdn, pipeCard.message, senderCode) : null,
            chatHref: waChatHref(memberMsisdn),
            telHref: callMsisdn ? `tel:+${callMsisdn}` : null,
            usingMobile: memberWa.source === 'mobile',
          },
        }
      : null

  // "I'm on it" (PR-18 C.4) — tutors and parents, for staff who work follow-ups.
  const onItAllowed = (isTutor || isParent) && !profile.erased_at && roleMayWrite(actor.adminRole, isTutor ? SCREEN_ACCESS.unpaidSignups : SCREEN_ACCESS.signups)
  const onItNow = onItAllowed ? (await liveOnIt([id])).get(id) ?? null : null
  const onItStaff = onItAllowed && actor.adminRole === 'owner' ? await loadStaffOptions(admin) : []

  const statusImage = isTutor ? await statusImageFacts(admin, id) : null
  // Merges (owner, 26 Oct 2026): "Merged into <name>" on the merged account,
  // and "Undo merge" on either side of a live merge.
  const merge = await liveMergeFor(admin, id)
  const mergedIntoName = profile.merged_into
    ? formatName(((await admin.from('profiles').select('full_name').eq('id', profile.merged_into as string).maybeSingle()).data?.full_name as string | null) ?? null) || 'another account'
    : null
  // Erase requested (PR-04): never followed up — a red banner, contact
  // disabled for staff (the Owner is warned and may still contact).
  const pendingErase = await loadPendingErasure(id).catch(() => null)
  const eraseContact = eraseContactPolicy(!!pendingErase, actor.adminRole)
  const headerPhone = maskPhoneDisplay(((profile.phone_number as string | null) ?? (profile.whatsapp as string | null)) ?? null)
  const headerEmail = maskEmailDisplay(profile.email as string | null)

  // Only the boxes with something in them; the rest on one grey line.
  const boxes: Record<MemberBox, number> = {
    jobs: (jobs ?? []).length,
    applications: (applications ?? []).length,
    payments: paymentRows.length,
    subscriptions: (subs ?? []).length,
    reportsAbout: (reportsAbout ?? []).length,
    reportsBy: (reportsBy ?? []).length,
    penalties: (penalties ?? []).length,
    flags: (abuseFlags ?? []).length,
  }
  const emptyLine = emptySectionsLine((Object.keys(boxes) as MemberBox[]).filter((k) => boxes[k] === 0))

  // PR-23: an ERASED member's page is read-only — when it was erased, the
  // payment history and the timeline. No document review, Read number from
  // photo, Warn, Suspend/ban, Message, Grant plan, Edit, Change to
  // Parent/Tutor or Record a bank payment (the routes refuse them too —
  // lib/erasedGuard). An erase that has not finished every step says so, and
  // the Owner can run it again from the step that failed.
  if (profile.erased_at) {
    const erasure = await loadErasure(id).catch(() => null)
    const finished = erasure?.status === 'done'
    const via = (provider: string | null) => (provider === 'manual' ? 'Bank transfer' : provider === 'paypro' ? 'PayPro' : (provider ?? 'Payment'))
    return (
      <div className="space-y-5" data-erased-readonly="">
        <header className="flex items-start gap-3">
          <AdminAvatar name="Deleted user" src={null} gender={null} className="h-14 w-14 text-sm" px={56} />
          <div className="min-w-0">
            <h2 className="truncate text-xl font-black text-slate-700 sm:text-2xl">Deleted user</h2>
            <p className="text-xs font-semibold capitalize text-gray-600">{profile.role as string}</p>
          </div>
        </header>
        {finished ? (
          <p role="status" data-erased-on="" className="rounded-2xl border border-gray-200 bg-gray-100 p-4 text-sm font-black text-slate-700">
            Erased on {pkDate((erasure?.done_at as string | null) ?? (profile.erased_at as string))}
            <span className="mt-1 block text-xs font-semibold">Personal data erased at the member&rsquo;s request. Payments and history are kept with no personal details.</span>
          </p>
        ) : (
          <div className="space-y-3">
            <p role="alert" data-erase-unfinished="" className="rounded-2xl border border-tm-red/40 bg-tm-tint-red p-4 text-sm font-black text-tm-red-hover">
              {eraseFailedLine(erasure?.failed_step ?? null)}
            </p>
            {canApprove(actor.adminRole) && (
              <div id="erase" className="scroll-mt-20">
                <EraseAccountCard memberId={id} />
              </div>
            )}
          </div>
        )}
        <Panel title={`Payments (${paymentRows.length})${refundDues.length ? ` · ${refundDues.length} refund due` : ''}`}>
          {[
            ...groupPaymentLines(paymentRows, nowMs).map((line) =>
              line.kind === 'attempts' ? (
                <Row key={line.key} main={attemptsLine(line)} sub={`${via(line.provider)} · ${formatDate(line.createdAt)}`} />
              ) : (
                <Row key={line.id} main={paymentLabel(line.facts, nowMs, { showAmount: showAmounts })} sub={`${via(line.facts.provider)} · ${formatDate(line.facts.createdAt)}`} />
              ),
            ),
            // The Owner's money actions stay (PR-11): a refund due can be marked refunded.
            ...refundDues.map((r) => (
              <Row
                key={`refund-${r.id}`}
                main={`Refund due — Rs ${r.amountPkr.toLocaleString('en-PK')} (paid twice)`}
                sub={`${r.paymentRef ? `Duplicate of ${r.paymentRef} · ` : ''}marked ${formatDate(r.createdAt)}`}
                extra={canApprove(actor.adminRole) ? <MarkRefundedButton id={r.id} /> : null}
              />
            )),
          ]}
        </Panel>
        <Timeline
          events={timeline.rows}
          memberId={id}
          group={group}
          initialCursor={timeline.nextCursor}
          total={timeline.total}
          summaryLine={activity ? activitySummaryLine(activity) : null}
          erasedAt={(profile.erased_at as string | null) ?? null}
        />
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {pendingErase && (
        <p role="alert" data-erase-banner="" className="rounded-2xl border border-tm-red/40 bg-tm-tint-red p-4 text-sm font-black text-tm-red-hover">
          {ERASE_BANNER}
          <span className="block text-xs font-bold">
            {eraseDateLine(pendingErase.due_at)}. {eraseContact === 'warn' ? 'You can still contact them, but they asked to be erased.' : 'Contact buttons are turned off.'}
          </span>
        </p>
      )}
      <header className="space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-3">
            {/* PR-04: the member's picture — the branded default + a No photo tag when there is none. */}
            <AdminAvatar
              name={formatName(profile.full_name as string | null)}
              src={pickAvatarSrc((tutor?.avatar_url as string | null) ?? null, (profile.avatar_url as string | null) ?? null)}
              gender={(tutor?.gender as string | null) ?? null}
              className="h-14 w-14 text-sm"
              px={56}
            />
          <div className="min-w-0">
            <h2 className="truncate text-xl font-black text-tm-navy sm:text-2xl">
              {formatName(profile.full_name as string | null)}
            </h2>
            {cnicNameDiffers(profile.full_name as string | null, profile.cnic_name as string | null) && (
              <p className="text-xs font-semibold text-gray-600">Name on CNIC: {cnicNameShown}</p>
            )}
            {share && (
              <div className="mt-1.5 flex flex-wrap items-start gap-1.5">
                {share.url ? (
                  <a
                    href={share.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 text-[11px] font-bold text-tm-navy hover:border-tm-navy"
                  >
                    Public profile <ExternalLink aria-hidden size={12} />
                  </a>
                ) : (
                  <span aria-disabled="true" className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-dashed border-gray-300 px-2.5 text-[11px] font-bold text-gray-500">
                    Public profile <ExternalLink aria-hidden size={12} />
                  </span>
                )}
                <ProfileShareButtons share={share} />
                {/* PR-24: the Owner's Fix address when the name no longer matches the address. */}
                {showFixAddress({ isOwner: actor.adminRole === 'owner', isTutor, erased: !!profile.erased_at, slug: (tutor?.slug as string | null) ?? null, name: formatName(profile.full_name as string | null) }) && (
                  <FixAddressButton tutorId={id} slug={tutor!.slug as string} />
                )}
                {statusImage?.allowed && statusImage.key && roleSatisfies(actor.adminRole, SCREEN_ACCESS.statusImage) && (
                  <SendStatusImageButton memberId={id} name={formatName(profile.full_name as string | null)} imageKey={statusImage.key} />
                )}
                {/* Paid tutors only (owner, 31 Oct 2026); the route checks again. */}
                {socialLinksAllowed({ role: profile.role as string | null, feePaidAt: (tutor?.verified_fee_paid_at as string | null) ?? null }) &&
                  roleSatisfies(actor.adminRole, SCREEN_ACCESS.statusImage) && <SendSocialLinksButton memberId={id} />}
              </div>
            )}
            {/* Masked, with a logged Show (owner, 26 Oct 2026). The auto-made
                @users.tutormint.org address is never shown; Call and WhatsApp
                below still work without showing the number. */}
            {(headerPhone || headerEmail) && (
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500" data-member-header-contact="">
                {headerPhone && <MaskedContact memberId={id} field="phone" masked={headerPhone} />}
                {headerEmail && <MaskedContact memberId={id} field="email" masked={headerEmail} />}
              </p>
            )}
          </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {mergedIntoName && (
              <a href={`/admin/users/${profile.merged_into as string}`} className="rounded-full bg-tm-tint-red px-2 py-0.5 text-[10px] font-black text-tm-red hover:underline">
                Merged into {mergedIntoName}
              </a>
            )}
            {merge && <UndoMergeButton mergeId={merge.id} />}
            {canApprove(actor.adminRole) && (profile.role === 'tutor' || profile.role === 'parent') && !profile.merged_into && (
              <ViewAsButton memberId={id} />
            )}
            {profile.is_banned && (
              <span className="rounded-full bg-tm-tint-red px-2 py-0.5 text-[10px] font-black uppercase text-tm-red">
                banned
              </span>
            )}
            {profile.is_suspended && (
              <span className="rounded-full bg-tm-tint-gold px-2 py-0.5 text-[10px] font-black uppercase text-tm-gold-ink">
                suspended
              </span>
            )}
            {profile.paused_by_user_at && (
              // Self-pause (owner, 8 Oct 2026): the member hid their own account;
              // signing in brings it back. Separate from a staff suspension.
              <span className="rounded-full bg-tm-tint-navy px-2 py-0.5 text-[10px] font-bold text-tm-navy">
                Paused by user · {formatDate(profile.paused_by_user_at as string)}
              </span>
            )}
            {profile.phone_verified_via === 'bridge' && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700">
                bridge-verified
              </span>
            )}
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700">
              {profile.admin_role ? roleBadge(profile.admin_role as string, actor.adminRole) : (profile.role as string)}
            </span>
          </div>
        </div>
      </header>
      <MemberTabs memberId={id} current="profile" showProfile showEdit={editTabParts(actor.adminRole, profile.role as string | null).show} />

      {/* "I'm on it" (PR-18 C.4): first tap claims the member; for a tutor in a
          followed-up stage it counts as that stage's follow-up. PR-39: first
          thing under the tabs, above "Not interested" and the summary; not sticky. */}
      {onItAllowed && (
        <section data-on-it-bar="" className="flex flex-wrap items-center gap-2 rounded-2xl border border-gray-200 bg-white p-3">
          <OnItButton
            memberId={id}
            initial={onItNow ? { staffName: onItNow.staffName, mine: onItNow.staffId === actor.id } : null}
            isOwner={actor.adminRole === 'owner'}
            staff={actor.adminRole === 'owner' ? onItStaff : []}
          />
        </section>
      )}

      {(niMark || niButton) && (
        <div className="space-y-1 rounded-2xl border border-gray-200 bg-tm-bg p-3" data-member-ni="">
          {niMark && <NotInterestedChip mark={niMark} />}
          {/* "Not interested" on the member page too (owner, 16 Nov 2026): same
              form, reason required, Undo — the same route as the People card. */}
          {niButton && <NotInterestedButton memberId={id} marked={!!niMark} />}
        </div>
      )}

      {profile.is_banned && (
        <p className="rounded-2xl border border-tm-red/30 bg-tm-tint-red p-3 text-xs leading-relaxed text-tm-red">
          <strong>Banned</strong>
          {profile.banned_reason ? `: ${profile.banned_reason as string}` : '.'} Their mobile and CNIC
          are on the signup blocklist.
        </p>
      )}

      {profile.is_suspended && profile.suspension_reason && (
        <p className="rounded-2xl border border-tm-gold/30 bg-tm-tint-gold p-3 text-xs leading-relaxed text-tm-gold-ink">
          <strong>Suspended</strong>
          {profile.suspended_at
            ? ` on ${formatDateTime(profile.suspended_at as string)}`
            : ''}
          : {profile.suspension_reason as string}
        </p>
      )}

      {/* -------------------------------------------------------- summary --- */}
      <section className="grid grid-cols-2 gap-3 rounded-2xl border border-gray-200 bg-white p-4 sm:grid-cols-4">
        <Fact label="Completion" value={`${profile.profile_completion ?? 0}%`} />
        {/* The IDENTITY DOCUMENTS review (CNIC/selfie/photo for a tutor; CNIC +
            address for a parent). Distinct from the tutor's platform
            verification below — the two were both labelled "Verification" and
            read as a contradiction (PR99 §3). */}
        <Fact
          label="Documents"
          value={docFact?.text ?? '—'}
          tone={docFact?.tone}
          href={parentDocs || tutorDocs ? '#documents' : undefined}
        />
        <Fact label="City" value={(profile.city as string) ?? '—'} />
        <Fact
          label="Joined"
          value={formatDate(profile.created_at as string)}
        />
        {/* First touch. Shown as one line rather than four facts because the
            question an admin has is "which ad brought them", and source ·
            medium · campaign answers it at a glance. A member who arrived
            without a campaign shows the honest dash. */}
        <Fact
          label="Came from"
          value={describeSource(profile as Parameters<typeof describeUtm>[0], describeUtm(profile as Parameters<typeof describeUtm>[0])) ?? 'Direct'}
          verbatim
        />
        {isTutor && tutor && (
          <>
            {/* The real directory state (the same gate the public site uses),
                not the verification-pipeline status — a tutor can be
                "verified" yet not listed, or listed while verification is
                pending. Both are shown, each under its true label (PR39). */}
            <Fact label="Listing" value={directory?.listed ? 'Listed' : 'Not listed'} />
            {/* The tutor's platform verification pipeline (video + CNIC + degree
                audit → badge/listing). Its own label, not "Verification" again. */}
            <Fact
              label="Tutor status"
              value={tutorStatusLine ?? '—'}
            />
            {/* The one-time Rs 199 verification fee — the status the owner reads
                as "paid or not" (PR99 §3). */}
            <Fact label="Verification Fee" value={tutor.verified_fee_paid_at ? 'Paid' : 'Not paid'} />
            <Fact label="Video" value={videoFact(tutor.video_status as string | null, tutor.video_visibility as string | null)} />
            {/* PR-19: the shared gold stars (components/RatingStars). */}
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wide text-gray-500">Rating</p>
              <RatingStars rating={tutor.rating_avg as number | null} count={Number(tutor.rating_count ?? 0)} size="md" />
            </div>
          </>
        )}
      </section>

      {(parentDocs || tutorDocs || tutorAddressDocs) && (
        <section id="documents" className="scroll-mt-20 space-y-3 rounded-2xl border border-gray-200 bg-white p-4 sm:p-5">
          <h2 className="text-xs font-black uppercase tracking-wide text-gray-500">Documents</h2>
          {pendingErase && (
            <p data-erase-doc-warning="" className="rounded-xl border border-tm-red/30 bg-tm-tint-red px-3 py-2 text-xs font-bold text-tm-red-hover">
              {ERASE_BANNER}. You can still approve documents, but don&rsquo;t message them about it.
            </p>
          )}
          {parentDocs && (
            <ParentDocumentReview
              canReview={canReviewParent}
              docs={{
                parentId: parentDocs.parentId,
                cnicFrontId: parentDocs.cnicFrontId,
                cnicBackId: parentDocs.cnicBackId,
                cnicNumber: parentDocs.cnicNumber,
                address: (parentDocs.address ?? '').trim() ? (addrStaff?.masked ?? '••••••') : null,
                addressLabel: addrStaff?.source === 'member' ? addrStaff.label : null,
                city: parentDocs.city,
                cnic: parentDocs.cnic,
                addressItem: parentDocs.addressItem,
                verified: parentDocs.verified,
                whatsapp: parentDocs.whatsapp,
                cnicFrontReviewId: parentDocs.cnicFrontReviewId,
                cnicBackReviewId: parentDocs.cnicBackReviewId,
              }}
              lockable={!!lockInfo?.lockable.cnic}
              unlockOpen={!!lockInfo?.unlockOpen.cnic}
              canUnlock={canUnlock}
              cnicName={cnicNameShown}
              nameMismatch={nameMismatch}
            />
          )}
          {tutorDocs && (profile.name_rereview_at as string | null) && (
            <NameChangeCheck
              tutorId={id}
              from={(profile.name_rereview_from as string | null) ?? null}
              to={formatName(profile.full_name as string | null)}
              since={profile.name_rereview_at as string}
            />
          )}
          {tutorDocs && (
            <TutorDocumentReview
              tutorId={id}
              canReview={canReviewTutor}
              avatarUrl={(profile.avatar_url as string | null) ?? null}
              pendingAvatarUrl={(profile.avatar_pending_url as string | null) ?? null}
              avatarOriginalUrl={await avatarOriginalUrl(id, (profile.avatar_url as string | null) ?? null)}
              cnicFrontId={tutorDocs.cnicFrontId}
              cnicBackId={tutorDocs.cnicBackId}
              selfieDocId={tutorDocs.selfieId}
              statuses={tutorDocs.statuses}
              cnicPhotosOptional={split?.cnic_photos === 'after'}
              memberWhatsapp={memberMsisdn}
              lockInfo={lockInfo ?? undefined}
              canUnlock={canUnlock}
              cnicNumberMasked={tutorDocs.cnicNumberMasked}
              canEditNumber={pageActs.editMobileAndCnic}
              selfieLooksLikePhoto={(await selfiePhotoMatchUsers([id])).has(id)}
              blankItems={(await blankPhotoFlags([id])).get(id) ?? []}
              cnicName={cnicNameShown}
              nameFlagged={!!(profile.name_rereview_at as string | null)}
              nameMismatch={nameMismatch}
              gender={(tutor?.gender as string | null) ?? null}
            />
          )}
          {/* PR-07: an address read from the CNIC back, not confirmed by the member yet. */}
          {addrStaff?.source === 'cnic' && (
            <div className="space-y-1 rounded-2xl border border-gray-200 bg-white p-4" data-address-from-cnic="">
              <p className="text-xs font-black text-tm-navy">Home address</p>
              <AddressShow memberId={id} masked={addrStaff.masked} label={addrStaff.label} />
            </div>
          )}
          {tutorAddressDocs && (
            <ParentDocumentReview
              addressOnly
              canReview={canReviewParent}
              docs={{
                parentId: tutorAddressDocs.parentId,
                cnicFrontId: null,
                cnicBackId: null,
                cnicNumber: null,
                address: addrStaff?.masked ?? '••••••',
                addressLabel: addrStaff?.source === 'member' ? addrStaff.label : null,
                city: tutorAddressDocs.city,
                cnic: tutorAddressDocs.cnic,
                addressItem: tutorAddressDocs.addressItem,
                verified: false,
                whatsapp: tutorAddressDocs.whatsapp,
              }}
            />
          )}
        </section>
      )}

      {/* Edit name (owner, 27 Oct 2026) — parents here; tutors on the Edit tab. */}
      {isParent && pageActs.editProfile && (
        <details className="rounded-2xl border border-gray-200 bg-white p-4">
          <summary className="cursor-pointer text-xs font-black text-tm-navy">Edit names</summary>
          <div className="mt-3">
            <NameEditForm
              memberId={id}
              currentName={formatName(((profile.cnic_name as string | null) ?? (profile.full_name as string | null)) ?? null)}
              ownerOnly={nameOwnerOnly({ role: profile.role as string, cnicVerifiedAt: profile.cnic_verified_at as string | null })}
              isOwner={actor.adminRole === 'owner'}
              field="cnic"
            />
            <div className="mt-3 border-t border-gray-100 pt-3">
              <NameEditForm memberId={id} currentName={formatName((profile.display_name as string | null) ?? null)} ownerOnly={false} isOwner={actor.adminRole === 'owner'} field="display" />
            </div>
          </div>
        </details>
      )}

      <MemberActions
        userId={id}
        name={formatName(profile.full_name as string | null)}
        suspended={!!profile.is_suspended}
        banned={!!profile.is_banned}
        canWarn={pageActs.warn}
        canSuspendBan={pageActs.suspendBan}
        canChangeMobile={pageActs.changeMobile}
        canGrantPlans={pageActs.grantPlans}
        editLabel={pageActs.editLabel}
        isSelf={id === actor.id}
        isStaff={profile.role === 'admin'}
        isOwner={profile.admin_role === 'owner'}
        isTutor={isTutor}
        canVerifyMobile={pageActs.verifyMobile}
        mobileVerified={!!profile.phone_verified_at}
        hasMobile={!!profile.phone_number}
        whatsappMsisdn={memberMsisdn}
        whatsappUsingMobile={memberWa.source === 'mobile'}
        callMsisdn={callMsisdn}
        canLogCall={(isTutor || isParent) && roleMayWrite(actor.adminRole, isTutor ? SCREEN_ACCESS.unpaidSignups : SCREEN_ACCESS.signups)}
        pipeContact={eraseContact === 'blocked' ? null : pipeContact}
        eraseContact={eraseContact}
        editTutorHref={isTutor && pageActs.editProfile ? memberEditHref(id) : null}
        secondRole={
          profile.role !== 'admin' && pageActs.createSecondRole(profile.role === 'tutor' ? 'parent' : profile.role === 'parent' || profile.role === 'academy' ? 'tutor' : null) ? (
            <SecondRoleCard
              memberId={id}
              role={secondRole.canCreate ? secondRole.role : null}
              defaultName={formatName(profile.full_name as string | null)}
              linkedId={(profile.linked_account_id as string | null) ?? null}
              reason={secondRole.canCreate ? null : secondRole.reason}
            />
          ) : null
        }
      />

      {profile.erased_at && (
        <p role="status" className="rounded-2xl border border-tm-red/30 bg-tm-tint-red p-4 text-xs font-bold text-tm-red-hover">
          Account closed and personal data erased on request ·{' '}
          {new Date(profile.erased_at as string).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' })}. Payments and history are kept with no personal details.
        </p>
      )}

      {/* Former staff (owner, 24 Oct 2026): the Owner's "Restore staff access".
          Everyone else sees only the label. */}
      {isFormerStatus(profile as StaffStatusRow) && (
        <RestoreStaffCard
          memberId={id}
          formerAt={leftAt(profile as StaffStatusRow) as string}
          formerRole={(profile.former_staff_role as string | null) ?? null}
          canRestore={canApprove(actor.adminRole) && canRestoreStaff(profile as never)}
        />
      )}

      {/* Convert account type, Parent ↔ Tutor (owner, 23 Oct 2026): the site
          Owner only — nobody else sees it, and the route refuses them. */}
      {canApprove(actor.adminRole) && (profile.role === 'tutor' || profile.role === 'parent') && (
        <ConvertAccountCard memberId={id} role={profile.role as 'tutor' | 'parent'} />
      )}

      {/* Close account and erase data (owner, 27 Oct 2026) — the Owner only. */}
      {canApprove(actor.adminRole) && (profile.role === 'tutor' || profile.role === 'parent' || profile.role === 'academy') && !profile.admin_role && (
        <div id="erase" className="scroll-mt-20">
          <EraseAccountCard memberId={id} />
        </div>
      )}

      {/* ---------------------------------------------- staff activity --- */}
      {staffCounts && (
        <section className="space-y-2 rounded-2xl border border-gray-200 bg-white p-4">
          <h2 className="text-xs font-black uppercase tracking-wide text-gray-500">
            Team activity
          </h2>
          <StaffActivityTable counts={staffCounts} />
        </section>
      )}

      {/* -------------------------------- parent interest (PR-10) --- */}
      {isParent && roleSatisfies(actor.adminRole, SCREEN_ACCESS.interestInbox) && (
        <Suspense fallback={<p className="rounded-2xl border border-gray-200 bg-white p-4 text-xs text-gray-600">Loading parent interest…</p>}>
          <ParentInterestPanel parentId={id} actor={actor} />
        </Suspense>
      )}

      {/* ------------------------------------------------ linked objects --- */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Panel title={`Jobs (${(jobs ?? []).length})`}>
          {(jobs ?? []).map((j) => (
            <Row
              key={j.id as string}
              href={`/admin/jobs/${j.id as string}`}
              main={tidyTitle(j.title as string | null)}
              sub={`${(j.job_tx_id as string) ?? ''} · ${jobStatus(j.status as string)}${j.is_featured ? ' · featured' : ''} · ${formatDate(j.created_at as string)}${postedAsParent(profile.role as string) ? ' · posted as a parent' : ''}`}
            />
          ))}
        </Panel>

        <Panel title={`Applications (${(applications ?? []).length})`}>
          {(applications ?? []).map((a) => (
            <Row
              key={a.id as string}
              href={a.job_id ? `/admin/jobs/${a.job_id as string}` : undefined}
              main={appliedJobTitle.get(a.job_id as string) ?? 'A tuition'}
              sub={`${a.withdrawn_at ? 'Withdrawn' : applicationStatus(a.status as string)} · ${formatDate(a.created_at as string)}`}
            />
          ))}
        </Panel>

        <Panel title={`Payments (${paymentRows.length})${refundDues.length ? ` · ${refundDues.length} refund due` : ""}`}>
          {[
            // Repeated unfinished attempts on one day are ONE line (owner, 15 Nov 2026).
            ...groupPaymentLines(paymentRows, nowMs).map((line) => {
              const via = (provider: string | null) => (provider === 'manual' ? 'Bank transfer' : provider === 'paypro' ? 'PayPro' : (provider ?? 'Payment'))
              if (line.kind === 'attempts') {
                return <Row key={line.key} main={attemptsLine(line)} sub={`${via(line.provider)} · ${formatDate(line.createdAt)}`} />
              }
              return (
                <Row
                  key={line.id}
                  main={paymentLabel(line.facts, nowMs, { showAmount: showAmounts })}
                  sub={`${via(line.facts.provider)} · ${formatDate(line.facts.createdAt)}`}
                />
              )
            }),
            ...refundDues.map((r) => (
              <Row
                key={`refund-${r.id}`}
                main={`Refund due — Rs ${r.amountPkr.toLocaleString('en-PK')} (paid twice)`}
                sub={`${r.paymentRef ? `Duplicate of ${r.paymentRef} · ` : ''}marked ${formatDate(r.createdAt)}${r.createdByName ? ` by ${r.createdByName}` : ''}`}
                extra={<MarkRefundedButton id={r.id} />}
              />
            )),
            // Record a bank payment (owner, 20 Oct 2026): Owner only, and only
            // from an unmatched bank credit — never a payment with no money behind it.
            ...(canApprove(actor.adminRole) && (isTutor || profile.role === 'parent')
              ? [
                  <li key="record-bank-payment" className="pt-1">
                    <LinkBankCredit member={{ id, name: formatName(profile.full_name as string | null) || 'This member' }} />
                  </li>,
                ]
              : []),
          ]}
        </Panel>

        <Panel title={`Subscriptions (${(subs ?? []).length})`}>
          {(subs ?? []).map((s) => (
            <Row
              key={s.id as string}
              main={paymentPlanName(s.plan_code as string)}
              sub={`${s.status} · ${s.source} · from ${s.starts_at ? formatDate(s.starts_at as string) : '—'} until ${s.expires_at ? formatDate(s.expires_at as string) : '—'}`}
            />
          ))}
        </Panel>

        <Panel title={`Reports about them (${(reportsAbout ?? []).length})`}>
          {(reportsAbout ?? []).map((r) => (
            <Row
              key={r.id as string}
              main={`${r.reason} on a ${r.target_type}`}
              sub={`${r.status} · ${formatDate(r.created_at as string)}`}
            />
          ))}
        </Panel>

        <Panel title={`Reports they filed (${(reportsBy ?? []).length})`}>
          {(reportsBy ?? []).map((r) => (
            <Row
              key={r.id as string}
              main={`${r.reason} on a ${r.target_type}`}
              sub={`${r.status} · ${formatDate(r.created_at as string)}`}
            />
          ))}
        </Panel>

        <Panel title={`Penalties (${(penalties ?? []).length})`}>
          {(penalties ?? []).map((p) => (
            <Row
              key={p.id as string}
              main={`${p.kind}: ${p.reason}`}
              sub={formatDateTime(p.created_at as string)}
            />
          ))}
        </Panel>

        {/* Abuse flags — the warnings (1, 2) and the suspension (3), so it is
            plain the member was warned before being suspended (PR41 §4). */}
        <Panel title={`Abuse flags (${(abuseFlags ?? []).length})`}>
          {(abuseFlags ?? []).map((f) => (
            <Row
              key={f.id as string}
              main={`${flagStageLabel((f.warning_level as number | null) ?? null)} — ${flagSourceLabel(f.source as string)}`}
              sub={`${f.withheld ? 'content withheld' : 'delivered'} · ${(f.status as string) === 'cleared' ? 'cleared' : 'open'} · ${formatDateTime(f.created_at as string)}`}
            />
          ))}
        </Panel>

      </div>

      {emptyLine && <p className="text-xs text-gray-500">{emptyLine}</p>}

      <Timeline
        events={timeline.rows}
        memberId={id}
        group={group}
        initialCursor={timeline.nextCursor}
        total={timeline.total}
        summaryLine={activity ? activitySummaryLine(activity) : null}
        erasedAt={(profile.erased_at as string | null) ?? null}
      />
    </div>
  )
}

function Fact({
  label,
  value,
  verbatim = false,
  href,
  tone,
}: {
  label: string
  value: string
  /** A colour for the value (the Documents status). */
  tone?: string
  /** Makes the value a link (e.g. "Documents: Submitted" → the Documents box). */
  href?: string
  /**
   * Render the value exactly as stored.
   *
   * `capitalize` is right for a status word and wrong for an identifier. A UTM
   * campaign has to match what is in Ads Manager character for character --
   * "Meta · Cpc · Tutors-Lahore-Sep" is not a campaign anybody can search for,
   * and an admin comparing this screen to a spend report would find nothing.
   */
  verbatim?: boolean
}) {
  // A long value ("Pending: Fee Not Paid · Documents waiting") wraps onto a
  // second line — never cut off with "…" (owner, 20 Oct 2026).
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-bold uppercase tracking-wide text-gray-500">{label}</p>
      {href ? (
        <a href={href} className={`block break-words text-sm font-black leading-snug underline-offset-2 hover:underline ${tone ?? 'text-tm-red'} ${verbatim || tone ? '' : 'capitalize'}`}>
          {value}
        </a>
      ) : (
        <p className={`break-words text-sm font-black leading-snug text-tm-navy ${verbatim ? '' : 'capitalize'}`}>
          {value}
        </p>
      )}
    </div>
  )
}

/** A box with something in it; an empty box is not drawn (owner, 20 Oct
 *  2026) — the page lists the empty ones on one grey line instead. */
function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  const items = Array.isArray(children) ? children.filter(Boolean) : children
  const empty = Array.isArray(items) ? items.length === 0 : !items
  if (empty) return null
  return (
    <section className="space-y-2 rounded-2xl border border-gray-200 bg-white p-4">
      <h2 className="text-xs font-black uppercase tracking-wide text-gray-500">{title}</h2>
      <ul className="space-y-1.5">{items}</ul>
    </section>
  )
}

function Row({ main, sub, href, extra = null }: { main: string; sub: string; href?: string; extra?: React.ReactNode }) {
  return (
    <li className="min-w-0">
      {/* Every job reference in admin links to its detail page, and shows the
          job_tx_id beside the title -- that reference is what a parent quotes
          in a support message. */}
      {href ? (
        <Link
          href={href}
          className="block truncate text-xs font-semibold text-tm-navy hover:text-tm-red hover:underline"
        >
          {main}
        </Link>
      ) : (
        <p className="truncate text-xs font-semibold text-tm-navy">{main}</p>
      )}
      <p className="truncate text-[11px] text-gray-500">{sub}</p>
      {extra}
    </li>
  )
}
