'use client'

import { postGated } from '@/lib/gatedFetch'
import { setVerifyIntent } from '@/lib/verifyIntent'
import TimeAgo from '@/components/TimeAgo'
import { publicAppliedLine } from '@/lib/applicationStageCore'
import { budgetLabel, compactBudgetLabel } from '@/lib/feeBands'
import { tuitionPath } from '@/lib/slugs'
import { useUpgradeSheet } from '@/components/upgrade/UpgradeProvider'
import { useToast } from '@/components/ui/Toast'
import Link from 'next/link'
import SubjectsByGrade from '@/components/SubjectsByGrade'
import { useState } from 'react'
import Icon from '@/components/Icon'
import { genderPrefSentence } from '@/lib/genderPref'
import CardActions, { type CardAction } from '@/components/CardActions'
import BadgeRow from '@/components/badges/BadgeRow'
import OnlineSuitableChip from '@/components/OnlineSuitableChip'
import { showsOnlineChipCities } from '@/lib/matchChip'
import { jobType } from '@/lib/display'
import JobTypeChip from '@/components/JobTypeChip'
import { tuitionMode } from '@/lib/tuitionModeCore'
import FeaturedTag from '@/components/badges/FeaturedTag'
import Avatar from '@/components/Avatar'
import AuthGateModal from '@/components/AuthGateModal'
import ReportButton from '@/components/ReportButton'
import { VERIFIED_TUITION_LABEL } from '@/lib/teamPosterCore'
import type { BadgeName } from '@/lib/planBadges'
import { placeLabel } from '@/lib/place'
import ApplyReasonLine from '@/components/ApplyReasonLine'
import type { ApplyBlock } from '@/lib/applyBlock'
import { useViewerJobs } from '@/components/viewer/ViewerJobsProvider'
import { compactMetaParts, genderTag, subjectChips } from '@/lib/compactBrowseCore'

// A posted tuition, in the same card language as TutorCard.
//
// The parent's badges are shown because tutors have asked for exactly one
// thing: to know before they spend an application whether the person on the
// other end can actually hire. Only a Featured parent can complete a hire, so
// `parentCanHire` is surfaced as plain words, not a colour.
//
// Applying happens here: guests get the sign-in modal with the job kept as a
// draft, and a signed-in tutor's press goes straight to /api/applications,
// which re-checks every gate (listed, not blocked, job open, not already
// applied, quota). The button never decides anything -- it only reports what
// the server said, including the upgrade path when the refusal is a quota one.

export type JobCardData = {
  id: string
  /** Smart-search fallback (owner, 8 Oct 2026): "87 km away" / "Online". */
  distance_note?: string | null
  job_tx_id: string | null
  /** The human-readable reference (TM-1001), shown so a tutor can quote it over
   *  the phone. Generated server-side, never editable (migration 82). */
  ref_id?: string | null
  /** How many tutors applied (owner, 22 Oct 2026): a COUNT only — never a name,
   *  a stage or "Hired". Shown as "<n> tutors applied" when 1 or more. */
  applied_count?: number | null
  /** The public tuition page's address. Set once at posting, never changes. */
  public_slug: string | null
  status: string
  /** The CARD title — the composed "Job Title | Gender | Subject | …" string. */
  title: string
  /**
   * The stored human-written / AI-generated headline (jobs.title). Used by the
   * PAGE surfaces (the tuition page <title>, its heading, JobPosting JSON-LD),
   * which read as a database row if given the composed string. Absent/null when
   * the job has no stored title, in which case those surfaces fall back to `title`.
   */
  headline?: string | null
  subjects: string[] | null
  /** Subjects per grade (owner, 7 Oct 2026), or null for a tuition with no
   *  per-grade data — it then shows the flat chips as before. */
  grade_groups?: { grade: string; subjects: string[] }[] | null
  /**
   * The same subjects with their taxonomy_master ids, so each chip links to
   * the tutors who teach that exact level-and-subject. Empty for a job posted
   * before the join table existed, whose subjects survive only as text.
   */
  subject_links?: { label: string; masterId: number; href?: string }[]
  class_level: string | null
  city: string | null
  area: string | null
  teaching_mode: string | null
  budget_pkr: number | null
  budget_min_pkr?: number | null
  budget_max_pkr?: number | null
  description: string | null
  /** PR91 Part A: the free text hides a phone/email behind the mask, so the card
   *  and page show an inline "View number" affordance. */
  textHasContact?: boolean
  /** PR92 Part A: the masked "Contact:" teaser (first 4 digits + dots, or the
   *  email mask) shown to everyone; null when the tuition has no contact. */
  contactTeaser?: string | null
  /** The parent's number is hidden: consent not recorded and the Owner's
   *  switch is on (off by default). The card then shows no contact line and
   *  says nothing about consent (owner, 27 Oct 2026). */
  contactHidden?: boolean
  created_at: string
  /** The auto-pause clock base, when resumed at least once (PR89 Part C). The
   *  tuition auto-pauses at coalesce(resumed_at, created_at) + 20 days, which is
   *  the JobPosting validThrough. Absent for a never-resumed tuition. */
  resumed_at?: string | null
  /** The Owner's Extend (PR-31): extra days while pause_extend_base is the clock base. */
  pause_extend_days?: number | null
  pause_extend_base?: string | null
  paused_at?: string | null
  area_landmark?: string | null
  /** Browse order key: posted time, moved forward by a Refresh (migration 141). */
  bumped_at?: string | null
  refreshed_at?: string | null
  /** Set when this tuition was merged into another (its URL 301s there). */
  merged_into?: string | null
  /** The selected levels (migration 79), for the city→level→subject similar list. */
  class_levels?: string[] | null
  is_featured: boolean | null
  /** Paused while a report is checked: amber sticker, Apply disabled. */
  under_review?: boolean | null
  parent_id: string | null
  parent_name: string | null
  parent_avatar_url: string | null
  parent_badges: BadgeName[]
  parent_can_hire: boolean
  /**
   * Posted by the team-operated TutorMint account (migration 63), not a parent.
   * A trusted team tuition carrying the platform's own vetting — surfaced as a
   * "Posted by TutorMint" marker so a tutor can always tell.
   */
  posted_by_team?: boolean
  /** The parent's public card renders — the name links to it only then, so no
   *  card links to a 404 (lib/hiddenTuitionCore parentCardResolves). */
  parent_public?: boolean
  /**
   * The posting parent is a seed/fixture account (profiles.is_seed). Used only
   * to keep fixture tuitions out of Google (noindex + no JobPosting JSON-LD);
   * they stay visible and browsable on-site. Optional; absent means "not seed".
   */
  poster_is_seed?: boolean
  /**
   * Optional preferred tutor gender ('male'|'female'|'trans', null = none). The
   * job stays visible to all; this only shows the preference sentence and gates
   * the Apply action for a mismatched tutor (server-enforced). Optional.
   */
  gender_preference?: string | null
  /** PR73 §A: the schedule as the short slot line, e.g. "Mon, Tue: Evening". */
  schedule?: string | null
  /** Job Posting fields (migration 213): 'part_time' | 'full_time' | 'contract',
   *  and the 5-digit postal code. Read by the tuition page's JobPosting only. */
  employment_type?: string | null
  postal_code?: string | null
  /** PR-39: the school or institution the post is a job AT (lib/schoolJobsCore
   *  schoolForJob), set by the list pages that group same-school postings. */
  school_name?: string | null
}

/**
 * The job card. On a cached public page (push 3, owner 1 Nov 2026) it is first
 * rendered as a guest sees it; inside a ViewerJobsProvider, once the visitor is
 * known to be signed in, it is drawn again with their state — Apply state, saved
 * heart (when the page offers saving), the online chip (when the provider
 * says so), and no Apply for a parent. Props a page passes itself
 * (Browse, the dashboards) always win.
 */
export default function JobCard(props: React.ComponentProps<typeof JobCardInner>) {
  const { payload: v, chip, save, hideGender } = useViewerJobs()
  if (!v || !v.signedIn) return <JobCardInner key="guest" {...props} />
  const id = props.job.id
  if (hideGender && v.isTutor && v.genderBlocked?.includes(id)) return null
  return (
    <JobCardInner
      key="viewer"
      {...props}
      signedIn
      showApply={!!props.showApply && v.isTutor}
      applyBlock={props.applyBlock ?? v.blocks[id] ?? null}
      viewerCities={props.viewerCities ?? (chip && v.isTutor && v.cities.length ? v.cities : null)}
      viewerJobTypes={props.viewerJobTypes ?? (chip && v.isTutor && v.jobTypes.length ? v.jobTypes : null)}
      saveable={!!props.saveable || (save && v.isTutor)}
      initiallySaved={!!props.initiallySaved || v.saved.includes(id)}
      matchesYou={!!props.matchesYou || (v.isTutor && !!v.matches?.includes(id))}
    />
  )
}

function JobCardInner({
  job,
  href,
  signedIn = false,
  showApply = false,
  applied = false,
  viewerCity = null,
  viewerCities = null,
  viewerJobTypes = null,
  saveable = false,
  initiallySaved = false,
  onSavedChange,
  applyBlock = null,
  headingLevel = 'h3',
  compact = false,
  matchesYou = false,
  schoolName = null,
}: {
  /** PR-41: a school group's shown card leads its place line with the school
   *  ("Aspire Group of College · Sharqpur, Lahore · At school"), Title Case,
   *  display only. Compact cards only. */
  schoolName?: string | null
  /** PR-39: the compact list card (Browse tuitions, the city tuition pages) —
   *  title, one meta line, 3 subject chips, the gender tag, Apply; the whole
   *  card opens the tuition page. Everything else stays on the tuition page. */
  compact?: boolean
  /** PR-39: a signed-in tutor this tuition matches (lib/tutorTeasersCore
   *  jobMatches), told by /api/viewer/jobs or /api/browse/tuitions. */
  matchesYou?: boolean
  job: JobCardData
  href?: string
  /**
   * The heading element for the title: h2 directly under a page h1 (Browse, a
   * landing page), h3 inside a titled section (the default). Keeps heading
   * order valid on every public page (owner, 6 Oct 2026).
   */
  headingLevel?: 'h2' | 'h3'
  signedIn?: boolean
  /** Rendered for tutors and guests; a parent browsing their own board has no use for it. */
  showApply?: boolean
  /** This tutor has already applied. */
  applied?: boolean
  /** Why Apply is inactive for this viewer (owner, 5 Oct 2026) — computed on the
   *  server by lib/applyBlockServer; the line under the button reads it. */
  applyBlock?: ApplyBlock | null
  /**
   * The viewing tutor's own city, when the viewer is a signed-in tutor. Used
   * only to show the "Suitable for online" chip on a cross-city online job.
   * Null for guests and parents — no chip, the board still shows every job.
   */
  viewerCity?: string | null
  /** The viewing tutor's own cities (PR85 — up to 2). Preferred over viewerCity
   *  for the chip; falls back to [viewerCity] when not given. */
  viewerCities?: readonly string[] | null
  /** The viewing tutor's own Job Types — used with viewerCity to decide the
   *  "Suitable for online" chip. Null for guests and parents. */
  viewerJobTypes?: readonly string[] | null
  /** A signed-in tutor may save (heart) the tuition. Free, no plan. */
  saveable?: boolean
  /** This tutor has already saved it. */
  initiallySaved?: boolean
  /** Fired after a successful save/unsave — the saved-list uses it to drop a card. */
  onSavedChange?: (saved: boolean) => void
}) {
  const Heading = headingLevel
  const upgradeSheet = useUpgradeSheet()
  const toast = useToast()
  const [gateOpen, setGateOpen] = useState(false)
  const [state, setState] = useState<'idle' | 'sending' | 'done'>(
    applied || applyBlock?.kind === 'applied' ? 'done' : 'idle',
  )
  const [notice, setNotice] = useState<string | null>(null)
  // Set the moment THIS session applies, so the reason line reads today's date.
  const [appliedNow, setAppliedNow] = useState<string | null>(null)
  const [saved, setSaved] = useState(initiallySaved)
  const [savingBusy, setSavingBusy] = useState(false)

  const toggleSave = async () => {
    if (savingBusy) return
    const next = !saved
    setSaved(next) // optimistic
    setSavingBusy(true)
    try {
      const res = await fetch('/api/saved-jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId: job.id, action: next ? 'add' : 'remove' }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? 'Could not update your saved list.')
      toast.success(next ? 'Saved to your list.' : 'Removed from your saved list.')
      onSavedChange?.(next)
    } catch (e) {
      setSaved(!next) // revert
      toast.error(e instanceof Error ? e.message : 'Could not update your saved list.')
    } finally {
      setSavingBusy(false)
    }
  }
  // The tuition's own page. Until migration 40 there was none, and every
  // "View details" on the platform went to the unfiltered browse list --
  // which is to say, back to the page the reader was already on.
  const detailHref = href ?? tuitionPath(job)
  const mode = tuitionMode({ jobType: job.teaching_mode, title: job.headline ?? job.title, city: job.city })
  const underReview = !!job.under_review
  // The reason the button is inactive, first-reason-wins (lib/applyBlock.ts).
  const block: ApplyBlock | null =
    state === 'done'
      ? applyBlock?.kind === 'applied'
        ? applyBlock
        : { kind: 'applied', appliedAt: appliedNow }
      : (applyBlock ?? null)

  const apply = async () => {
    if (!signedIn) return setGateOpen(true)
    setState('sending')
    setNotice(null)
    try {
      // PR-42: remember this tuition across the payment (an unpaid tutor gets the verify sheet).
      setVerifyIntent({ path: detailHref, action: 'apply' })
      const r = await postGated('/api/applications', { jobId: job.id }, upgradeSheet?.showGate)
      if (r.ok) {
        setVerifyIntent(null) // nothing to come back to
        setState('done')
        setAppliedNow(new Date().toISOString())
        setNotice('Application sent.')
        toast.success('Application sent.')
      } else {
        // A gate has already been explained by the sheet. Repeating it as a
        // red line under the button says the same thing twice and reads as a
        // second, different problem.
        setNotice(r.gated ? null : r.error)
        if (!r.gated) toast.error(r.error)
        setState('idle')
      }
    } catch {
      setNotice('Could not send your application.')
      toast.error('Could not send your application.')
      setState('idle')
    }
  }

  const gate = (
    <AuthGateModal
      open={gateOpen}
      intent="apply"
      // Back to THIS tuition's page with Apply ready, not to the list the
      // card sat on (owner, 15 Oct 2026).
      next={detailHref}
      draft={{ jobId: job.id, title: job.title }}
      onClose={() => setGateOpen(false)}
    />
  )

  if (compact) {
    const chips = subjectChips(job.subjects)
    const tag = genderTag(job.gender_preference)
    // PR-40: the short fee ("Rs 20,000+/month"), its own run so it is never cut.
    const fee = compactBudgetLabel(job.budget_min_pkr, job.budget_max_pkr, job.budget_pkr)
    const meta = compactMetaParts({ place: placeLabel(job.area, job.city) || 'Flexible', mode, fee: null })
    const applyLabel = underReview ? 'Under review' : state === 'done' ? 'Applied' : state === 'sending' ? 'Sending…' : 'Apply'
    return (
      <>
        <article data-compact-card="" className="relative rounded-2xl border border-gray-200 bg-white p-3 transition-shadow hover:shadow-md sm:p-4">
          {saveable && (
            <button
              type="button"
              onClick={toggleSave}
              disabled={savingBusy}
              aria-pressed={saved}
              aria-label={saved ? 'Remove from saved tuitions' : 'Save this tuition'}
              className={`absolute right-1 top-1 z-10 inline-flex h-11 w-11 items-center justify-center rounded-full transition-colors ${saved ? 'text-tm-red' : 'text-gray-500 hover:text-tm-red'}`}
            >
              <Icon name="heart" size={18} fill={saved ? 'currentColor' : 'none'} />
            </button>
          )}
          <Heading className={`text-sm font-black leading-snug text-tm-navy sm:text-base ${saveable ? 'pr-9' : ''}`}>
            {/* The title is the card's link; its ::after covers the whole card so
                a tap anywhere opens the tuition page (Apply and the heart sit
                above it, z-10). */}
            <Link prefetch={false} href={detailHref} className="line-clamp-2 after:absolute after:inset-0 after:rounded-2xl after:content-[''] hover:underline">
              {job.posted_by_team && (
                <span data-team-poster="" title={VERIFIED_TUITION_LABEL} className="mr-1 inline-flex translate-y-0.5 text-tm-green-deep">
                  <Icon name="shield-check" size={14} />
                  <span className="sr-only">{VERIFIED_TUITION_LABEL}: </span>
                </span>
              )}
              {job.title}
            </Link>
          </Heading>
          {/* PR-40: never cut the fee. Two runs — place · mode, then fee · posted
              time; on a phone each is its own line, from 640px they sit on one
              line. Only the place may shorten (…); the fee never does. */}
          <p data-compact-meta="" className="mt-1 text-[11px] leading-snug text-slate-700 sm:flex sm:flex-wrap sm:items-center">
            {/* PR-41: the school first — its own line on a phone, then "·" from 640px. */}
            {schoolName && (
              <span data-compact-school="" className="flex min-w-0 items-center font-bold text-tm-navy">
                <span className="min-w-0 truncate">{schoolName}</span>
                <span aria-hidden="true" className="mx-1 hidden sm:inline">·</span>
              </span>
            )}
            <span className="flex min-w-0 items-center">
              <span className="min-w-0 truncate">{meta[0]}</span>
              {meta.slice(1).map((m, i) => (
                <span key={i} className="shrink-0 whitespace-nowrap">
                  <span aria-hidden="true" className="mx-1">·</span>
                  {m}
                </span>
              ))}
            </span>
            <span className="flex items-center whitespace-nowrap">
              {fee && (
                <>
                  <span aria-hidden="true" className="mx-1 hidden sm:inline">·</span>
                  <span data-compact-fee="" className="font-black text-tm-navy">{fee}</span>
                  <span aria-hidden="true" className="mx-1">·</span>
                </>
              )}
              {!fee && <span aria-hidden="true" className="mx-1 hidden sm:inline">·</span>}
              <TimeAgo iso={job.created_at} />
            </span>
          </p>
          {/* PR-40: chips left, Apply right, centred on ONE row — no gap above the chips on desktop. */}
          <div data-compact-actions="" className="mt-1.5 flex items-center gap-2">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
              {matchesYou && (
                <span data-matches-you="" className="rounded-full bg-tm-tint-green px-2 py-0.5 text-[10px] font-black text-tm-green-deep">Matches you</span>
              )}
              {underReview && (
                <span className="rounded-full bg-tm-tint-gold px-2 py-0.5 text-[10px] font-black text-tm-gold-ink">Under review</span>
              )}
              {tag && <span className="rounded-full bg-tm-tint-navy px-2 py-0.5 text-[10px] font-bold text-tm-navy">{tag}</span>}
              {chips.shown.map((s) => (
                <span key={s} className="max-w-[9rem] truncate rounded-full bg-tm-bg px-2 py-0.5 text-[10px] font-bold text-slate-700 ring-1 ring-gray-200">{s}</span>
              ))}
              {chips.more > 0 && <span className="text-[10px] font-bold text-slate-700">+{chips.more}</span>}
            </div>
            {showApply && (
              <button
                type="button"
                onClick={underReview || block ? undefined : apply}
                disabled={underReview || state !== 'idle' || !!block}
                className="tm-cta relative z-10 inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-tm-red px-4 text-xs font-bold text-white hover:bg-tm-red-hover disabled:bg-gray-200 disabled:text-slate-800"
              >
                <Icon name="send" size={14} />
                {applyLabel}
              </button>
            )}
          </div>
          {showApply && !underReview && block && (
            <div className="relative z-10 mt-1">
              <ApplyReasonLine block={block} align="right" />
            </div>
          )}
          {notice && <p className="relative z-10 mt-1 text-[11px] font-semibold leading-snug text-slate-700">{notice}</p>}
        </article>
        {gate}
      </>
    )
  }

  return (
    <>
      <article className="relative rounded-2xl border border-gray-200 bg-white p-4 transition-shadow hover:shadow-md sm:p-6">
        {/* The Featured tag and the "can complete a hire" line below both derive
            from the parent's CURRENT Featured status (parent_can_hire), not the
            stale jobs.is_featured cache — otherwise a job stayed tagged Featured
            after the parent's plan lapsed while the line read "cannot complete a
            hire yet". A team post carries the "Posted by TutorMint" pill instead. */}
        {!job.posted_by_team && job.parent_can_hire && (
          <FeaturedTag
            className={`absolute top-3 sm:top-4 ${saveable ? 'right-14 sm:right-16' : 'right-3 sm:right-4'}`}
          />
        )}
        {/* The heart — a signed-in tutor saves the tuition. Free, no plan. z-10
            so the card's own links do not swallow the tap; 44px target. */}
        {saveable && (
          <button
            type="button"
            onClick={toggleSave}
            disabled={savingBusy}
            aria-pressed={saved}
            aria-label={saved ? 'Remove from saved tuitions' : 'Save this tuition'}
            className={`absolute right-3 top-3 z-10 inline-flex h-11 w-11 items-center justify-center rounded-full transition-colors sm:right-4 sm:top-4 ${
              saved ? 'text-tm-red' : 'text-gray-500 hover:text-tm-red'
            }`}
          >
            <Icon name="heart" size={20} fill={saved ? 'currentColor' : 'none'} />
          </button>
        )}

        <div className="space-y-3">
          {underReview && (
            <p className="inline-flex items-center gap-1.5 rounded-full bg-tm-tint-gold px-2.5 py-1 text-[10px] font-black text-tm-gold-ink">
              Under review
            </p>
          )}
          {/* A trusted team tuition. Shown prominently so a tutor can always
              tell a TutorMint-posted job from a parent's, and knows it carries
              the platform's own vetting. */}
          {job.posted_by_team && (
            <p className="inline-flex items-center gap-1.5 rounded-full bg-tm-tint-navy px-2.5 py-1 text-[11px] font-black text-tm-navy" data-team-poster="">
              <Icon name="shield-check" size={12} />
              {VERIFIED_TUITION_LABEL}
            </p>
          )}
          <div className="space-y-1 pr-16 sm:pr-20">
            <Heading className="text-base font-black leading-snug text-tm-navy sm:text-lg">
              {/* min-h-[44px], not py-0.5: the title is the thing people tap on
                  a card, and at a 22px line box it was half the minimum target.
                  inline-flex rather than block so a two-line title still wraps
                  and the box grows with it. */}
              <Link
                prefetch={false}
                href={detailHref}
                className="inline-flex min-h-[44px] items-center py-1 hover:underline"
              >
                {job.title}
              </Link>
            </Heading>
            {/* Who posted it. The avatar is here because a job board of
                identical cards gives a tutor nothing to recognise between
                visits, and a face is what people actually remember. It is a
                picture, not contact information -- the number, WhatsApp and
                email stay behind canViewContact. */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-gray-500">
              {/* A team tuition shows only the date and TM number here — no
                  TutorMint logo or name (PR72 §D). A parent post shows their
                  avatar and name as before. */}
              {!job.posted_by_team && job.parent_name && (
                <Avatar
                  name={job.parent_name}
                  src={job.parent_avatar_url}
                  decorative
                  ring="border border-gray-200"
                  className="h-7 w-7 text-[10px]"
                  px={28}
                />
              )}
              <Icon name="clock" size={12} />
              <TimeAgo iso={job.created_at} />
              {job.ref_id && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold tabular-nums text-slate-700">{job.ref_id}</span>
                </>
              )}
              {publicAppliedLine(job.applied_count) && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-slate-700">{publicAppliedLine(job.applied_count)}</span>
                </>
              )}
              {!job.posted_by_team && job.parent_name && (
                <>
                  <span aria-hidden="true">·</span>
                  {/* Every member name is a link. relative z-10 so the card's
                      own stretched link does not swallow it -- same reason the
                      four buttons on a TutorCard carry it. */}
                  {job.parent_id && job.parent_public ? (
                    <Link
                      prefetch={false}
                      href={`/parent/${job.parent_id}`}
                      className="relative z-10 inline-flex min-h-[24px] items-center font-semibold text-slate-700 hover:text-tm-red hover:underline"
                    >
                      {job.parent_name}
                    </Link>
                  ) : (
                    <span className="font-semibold text-slate-700">{job.parent_name}</span>
                  )}
                </>
              )}
              {!job.posted_by_team && job.parent_badges.length > 0 && <BadgeRow badges={job.parent_badges} size="sm" />}
            </div>
          </div>

          {job.grade_groups && job.grade_groups.length > 0 ? (
            <SubjectsByGrade
              groups={job.grade_groups}
              links={job.subject_links}
              city={job.city}
              max={4}
              chipClass="rounded-full bg-tm-bg px-2.5 py-1 text-[11px] font-bold text-slate-700 ring-1 ring-gray-200"
            />
          ) : job.subjects && job.subjects.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {job.subjects.map((s) => {
                const link = job.subject_links?.find((l) => l.label === s)
                const cls =
                  'rounded-full bg-tm-bg px-2.5 py-1 text-[11px] font-bold text-slate-700 ring-1 ring-gray-200'
                // Every mention of a thing links to the thing. relative z-10 for
                // the same reason the parent's name carries it -- the card's own
                // links must not swallow it.
                return link ? (
                  <Link
                    key={s}
                    prefetch={false}
                    href={
                      link.href ??
                      `/browse/tutors?subject=${link.masterId}${job.city ? `&city=${encodeURIComponent(job.city)}` : ''}`
                    }
                    className={`${cls} relative z-10 hover:ring-tm-navy`}
                  >
                    {s}
                  </Link>
                ) : (
                  <span key={s} className={cls}>
                    {s}
                  </span>
                )
              })}
            </div>
          )}

          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {job.class_level && (
              <p className="flex items-center gap-2 text-xs text-slate-700">
                <Icon name="graduation-cap" size={14} className="text-gray-500" />
                {job.class_level}
              </p>
            )}
            <p className="flex items-center gap-2 text-xs text-slate-700">
              <Icon name="map-pin" size={14} className="text-gray-500" />
              {placeLabel(job.area, job.city) || 'Flexible'}
              {job.distance_note && (
                <span className="ml-1 rounded-full bg-tm-tint-navy px-2 py-0.5 text-[11px] font-bold text-tm-navy">{job.distance_note}</span>
              )}
            </p>
            {/* PR-27: the Job type (the title) and the Mode (how it happens)
                are two rows — "Mode: STEM Teacher" was the title under the wrong label. */}
            {jobType(job.teaching_mode) && (
              <p className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                <span className="font-semibold">Job type:</span>
                <JobTypeChip mode={job.teaching_mode} />
                {showsOnlineChipCities(job.teaching_mode, job.city, viewerJobTypes, viewerCities ?? (viewerCity ? [viewerCity] : [])) && (
                  <OnlineSuitableChip />
                )}
              </p>
            )}
            {mode && (
              <p className="flex items-center gap-2 text-xs text-slate-700">
                <Icon name="building-2" size={14} className="text-gray-500" />
                <span>
                  <span className="font-semibold">Mode:</span> {mode}
                </span>
              </p>
            )}
            {/* The BAND the parent chose, when there is one. Rendering only
                its lower bound would under-state a band-posted job by up to
                ten thousand rupees. */}
            {budgetLabel(job.budget_min_pkr, job.budget_max_pkr, job.budget_pkr) ? (
              <p className="flex items-center gap-2 text-xs font-black text-tm-navy">
                <Icon name="wallet" size={14} className="text-gray-500" />
                {budgetLabel(job.budget_min_pkr, job.budget_max_pkr, job.budget_pkr)} / month
              </p>
            ) : null}
            {/* PR73 §A: the schedule as the short slot line. */}
            {job.schedule && (
              <p className="flex items-center gap-2 text-xs text-slate-700">
                <Icon name="clock" size={14} className="text-gray-500" />
                {job.schedule}
              </p>
            )}
          </div>

          {/* PR91: numbers inside the description stay masked inline. */}
          {job.description && (
            <p className="line-clamp-2 text-xs leading-relaxed text-slate-700">{job.description}</p>
          )}

          {/* PR92 Part A: the always-visible masked contact line — a tutor SEES a
              number exists (drawing them to verify), and "View number" (a plain
              inline link → the tuition page, where a counted reveal shows it). */}
          {!job.contactHidden && job.contactTeaser && (
            <p className="text-xs font-semibold text-tm-navy">
              Contact: <span className="tabular-nums">{job.contactTeaser}</span>{' '}
              <Link href={detailHref} className="font-bold text-tm-red hover:underline">
                View number
              </Link>
            </p>
          )}

          {/* The tutor-gender preference, shown plainly (owner, 11 Sep 2026). The
              job is still visible to everyone; a non-matching tutor is only
              stopped at Apply, with this same sentence as the reason. */}
          {genderPrefSentence(job.gender_preference) && (
            <p className="flex items-center gap-2 rounded-lg bg-tm-tint-navy px-2.5 py-1.5 text-[11px] font-semibold text-tm-navy">
              <Icon name="user-round" size={13} />
              {genderPrefSentence(job.gender_preference)}
            </p>
          )}

          {/* Tutor-side steering: say plainly who can finish a hire. A team
              tuition carries the "Verified tuition" pill above and shows NO
              poster line at all (PR72 §D) — the pill already conveys the trust. */}
          {!job.posted_by_team && (
            <p className="text-[11px] font-semibold text-gray-500">
              {job.parent_can_hire
                ? 'Featured parent — can complete a hire'
                : 'Verified parent — cannot complete a hire yet'}
            </p>
          )}

          {/* One non-wrapping row at every width (was stacked on mobile). Two
              actions, so no More menu is needed. */}
          <div className="pt-1">
            <CardActions
              actions={
                [
                  {
                    key: 'view',
                    label: 'View details',
                    icon: <Icon name="file-text" size={14} />,
                    className: 'border border-gray-200 bg-tm-bg text-slate-700 hover:bg-gray-100',
                    href: detailHref,
                    tooltip: 'See the full tuition details',
                  },
                  ...(showApply
                    ? [
                        {
                          key: 'apply',
                          label: underReview
                            ? 'Under review'
                            : state === 'done' ? 'Applied' : state === 'sending' ? 'Sending…' : 'Apply',
                          icon: <Icon name="send" size={14} />,
                          // Grey when disabled, with DARK text and icon (slate-800 on
                          // gray-200, WCAG AA) so "Applied" reads in daylight on a phone.
                          className: 'tm-cta bg-tm-red text-white hover:bg-tm-red-hover disabled:bg-gray-200 disabled:text-slate-800',
                          solidDisabled: true,
                          // Under review pauses applications — the button says so
                          // and does nothing (the server refuses regardless).
                          onClick: underReview || block ? () => {} : apply,
                          disabled: underReview || state !== 'idle' || !!block,
                          tooltip: underReview ? 'This tuition is under review' : 'Apply to this tuition',
                        } as CardAction,
                      ]
                    : []),
                ] as CardAction[]
              }
            />
            {/* Why Apply is inactive — one small line, English + Urdu (owner,
                5 Oct 2026). Only when the button is shown and blocked. */}
            {showApply && !underReview && <ApplyReasonLine block={block} align="right" />}
          </div>

          {/* Reporting a post is only meaningful once signed in -- an
              anonymous report has nobody to answer questions about it. */}
          {signedIn && job.parent_id && (
            <ReportButton
              reportedId={job.posted_by_team ? null : job.parent_id}
              targetType="job"
              targetId={job.id}
              teamJob={!!job.posted_by_team}
              label="Report this post"
            />
          )}

          {/* Plain outcomes only. Anything a plan or a suspension caused is
              now the upgrade sheet's job, so there is no second 'See options'
              link competing with it. */}
          {notice && (
            <p className="text-[11px] font-semibold leading-snug text-slate-700">{notice}</p>
          )}
        </div>
      </article>

      {gate}
    </>
  )
}
