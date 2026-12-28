// lib/jobs.ts
//
// Posting, editing, closing and filling a tuition.
//
// The gates, all server-side:
//
//   * Only a parent with a VERIFIED MOBILE may post (owner, 8 Oct 2026; was
//     CNIC + address approved, which is now optional). That is the
//     owner's rule and it is checked here, not in the form.
//   * Quota comes from the plan: 5/month free-verified, 100/month featured
//     shown as "Unlimited". Spent only after the insert succeeds.
//   * is_featured is stamped from the parent's plan AT POST TIME, so a job
//     posted while Featured keeps its tag for its life and a job posted on the
//     free tier does not gain one when the parent upgrades later.
//   * HIRING is restricted to parent_featured. A free parent sees an upgrade
//     path, never a disabled button -- and the route refuses regardless of
//     what the page rendered.

import { PARENT_MOBILE_GATE_MESSAGE, PARENT_MOBILE_HREF } from '@/lib/parentGate'
import { recordConsent } from '@/lib/tuitionConsent'
import { CONSENT_UI_ENABLED, consentInputProblem, isStaffConsentMethod, type StaffConsentMethod } from '@/lib/tuitionConsentCore'
import { recordParentHire, recordPoster } from '@/lib/applicationTracking'
import { assignNewTuitionOwner } from '@/lib/cityOwners'
import { pageAll, pageAllIn } from '@/lib/pageAll'
import { createClient } from '@/lib/supabase/server'
import { sanitizeGradeSubjects, gradesWithoutIds, unionMasterIds } from '@/lib/gradeSubjects'
import { findExistingDuplicate, type ExistingTuition } from '@/lib/duplicates'
import { createAdminClient } from '@/lib/supabase/admin'
import { getEntitlements } from '@/lib/entitlements'
import { parentHireAllowance } from '@/lib/parentHire'
import { HIRE_CAP_MESSAGE, HIRE_LIMIT_MESSAGE } from '@/lib/parentHireCore'
import { flagIfAbusive } from '@/lib/abuse/flag'
import { detectAbuse } from '@/lib/abuse/filter'
import { WITHHELD_TUITION_LINE } from '@/lib/abuse/warnings'
import { checkQuota, consumeQuota } from '@/lib/quota'
import { cleanTuitionTitle, tidyTitle } from '@/lib/cleanTitle'
import { upgradeHref } from '@/lib/upgradePath'
import { buildGate, type Gate } from '@/lib/gate'
import { logActivity } from '@/lib/activityLog'
import { logAdminAction } from '@/lib/auditLog'
import { linkTuitionToParentByNumber } from '@/lib/numberFirst'
import { notify, notifyMany } from '@/lib/notifications'
import { tuitionPath } from '@/lib/slugs'
import { normaliseGenderPref, genderApplyBlocked } from '@/lib/genderPref'
import { deliverEmail } from '@/lib/notify'
import { normalizeSlots, type DaySlot } from '@/lib/timeSlots'

/**
 * Persist the structured schedule to jobs.schedule_slots — BEST-EFFORT: the
 * column is added by a migration applied after this code deploys, so a missing
 * column (42703) is ignored (the timings text is already written and is the
 * display source). PR73 §A.
 */
async function writeScheduleSlots(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  jobId: string,
  slots: DaySlot[] | undefined,
): Promise<void> {
  if (!slots) return
  try {
    await client.from('jobs').update({ schedule_slots: normalizeSlots(slots) }).eq('id', jobId)
  } catch { /* pre-migration: column absent — timings text stands in */ }
}
import { tutorAtIncomingCap, refuseIncomingRequest, recordIncoming } from '@/lib/incomingRequests'
import { sendMatchEmails } from '@/lib/matchEmail'
import { revalidateLanding } from '@/lib/landingRevalidate'
import { queueIndexingUpdate, queueIndexingDelete } from '@/lib/googleIndexing'
import { matchCuratedCity } from '@/lib/staffAreaCore'
import { teamParentId } from '@/lib/teamAccount'
import { buildJobContact } from '@/lib/jobContactCore'
import { matchVisibility, isOnlineType } from '@/lib/matchChip'
import { collapseLevels } from '@/lib/levelDisplay'
import type { AdminRole } from '@/lib/adminAuth'
import { formatName } from '@/lib/formatName'
import { placeLabel } from '@/lib/place'
import { parseContactNumber, resumeContactProblem } from '@/lib/tuitionContactCore'
import { normalisePkMobile } from '@/lib/phone'
import { contactFactsForJobs } from '@/lib/tuitionContact'
import { doNotUseRefusal } from '@/lib/contactWithdraw'
import { auditOwnerOverride, postingBlock, recordPostSource, runContactChecks } from '@/lib/postingChecks'
import { postDecision, type BlockKind, type RepeatHit } from '@/lib/postingChecksCore'
import { tuitionNumbers } from '@/lib/contactWithdrawCore'
import { cleanPostalCode, isEmploymentType, parentJobFieldProblem, resolveEmploymentType, staffJobFieldProblem } from '@/lib/jobFieldsCore'

// Level is multi-select now (migration 79): jobs.class_levels is the array, and
// jobs.class_level (+ the legacy `grade` mirror) hold the collapsed display run.
function levelArr(input: { classLevels?: string[] | null; classLevel: string | null }): string[] {
  if (input.classLevels && input.classLevels.length > 0) return input.classLevels
  return input.classLevel ? [input.classLevel] : []
}
function levelDisplay(input: { classLevels?: string[] | null; classLevel: string | null }): string {
  return collapseLevels(levelArr(input)) || input.classLevel || ''
}

export type JobInput = {
  title: string
  masterIds: number[]
  /** Legacy single level (a collapsed display string). Kept for callers that
   *  send one; classLevels is the multi-select source of truth (migration 79). */
  classLevel: string | null
  /** The selected levels (migration 79). Stored as jobs.class_levels; the
   *  collapsed run is written to class_level for display. */
  classLevels?: string[]
  city: string | null
  area: string | null
  /**
   * The job's single Job Type title (migration 77), stored verbatim in the
   * `teaching_mode` column (kept its name). '' or null means the parent left the
   * select empty and is coerced to 'Home Tutor' at both write sites — the column
   * is NOT NULL, so an explicit null would fail the insert.
   */
  teachingMode: string | null
  budgetPkr: number | null
  /**
   * The budget BAND the parent chose (migration 37). A band has two ends and
   * `budget_pkr` is one integer, so both are stored: the range is what the
   * parent actually said, and `budget_pkr` stays the single figure every
   * existing query, index and card already reads.
   */
  budgetMin?: number | null
  budgetMax?: number | null
  schedule: string | null
  /** PR73 §A: the structured day+slot schedule; written to jobs.schedule_slots
   *  best-effort (the timings text stays the display/AI copy). */
  scheduleSlots?: DaySlot[]
  description: string | null
  childId: string | null
  /**
   * Optional preferred tutor gender ('male'|'female'|'trans'), NULL = no
   * preference (migration 72). Stored on the jobs row; shown plainly and gates
   * only the Apply action. Never required.
   */
  genderPreference?: string | null
  /**
   * Team (admin-posted) tuitions only: the REAL poster's contact, for a seeded
   * job copied from a public hiring ad (school/academy). All of these are stored
   * in the locked `job_contacts` table (NOT on the anon-readable jobs row), shown
   * openly to signed-in tutors, never to a parent, a crawler, or any public
   * metadata. Ignored on a normal parent post.
   */
  contactName?: string | null
  contactPhone?: string | null
  contactWhatsapp?: string | null
  contactEmail?: string | null
  contactAddress?: string | null
  contactSocial?: string | null
  /** Staff posts only (owner, 27 Oct 2026): the parent agreed to be listed on
   *  TutorMint, and how. REQUIRED by createTeamJob and updateTeamJob. */
  consentAgreed?: boolean
  consentMethod?: string | null
  consentNote?: string | null
  /** Staff only (owner, 16 Oct 2026): the block / landmark split off a typed
   *  area ("Clifton Block 1" → Clifton + "Block 1"). Stored as jobs.area_landmark. */
  areaLandmark?: string | null
  /**
   * Duplicate prevention (owner, 6 Oct 2026, item 16). Before publishing, the
   * post is checked against open/paused tuitions that are the same requirement
   * (lib/duplicatesCore.sameRequirement: place, levels, subjects, Job Type and
   * contact number, within 30 days). When one is
   * found the create is REFUSED with `duplicate` set, and the form offers
   * "Reopen this one" or "Post anyway". "Post anyway" sends allowDuplicate=true
   * (a staff post must also carry a one-line duplicateReason, which is stored).
   */
  allowDuplicate?: boolean
  duplicateReason?: string | null
  /**
   * Subjects PER GRADE (owner, 7 Oct 2026): [{ grade, masterIds }]. When sent,
   * it is cleaned (only this tuition's grades, whole ids), every grade must have
   * at least one subject, and `masterIds` is REPLACED by their union — so
   * job_subjects, which everything else reads, is always the combined list.
   * Stored on jobs.grade_subjects. Absent (an older client) → null, and the
   * tuition behaves exactly as before.
   */
  gradeSubjects?: { grade: string; masterIds: number[] }[] | null
  /** Job Posting fields (owner, 28 Oct 2026; migration 213). Staff posts
   *  REQUIRE an employment type ('part_time' | 'full_time' | 'contract'), a fee
   *  and an area; parents may leave them empty (the employment type is then
   *  derived from the Job Type). The postal code is five digits or empty. */
  employmentType?: string | null
  postalCode?: string | null
  /** PR-18 A.3 (staff): the staff member ticked "This is a different tuition"
   *  over a same-number repeat (lib/postingChecksCore). */
  confirmedDifferent?: boolean
  /** PR-18 A.3: the Owner's logged reason for posting a withdrawn / erased /
   *  on-hold number. Refused for anyone else. */
  ownerOverrideReason?: string | null
  /** PR-18 A.4: the form was filled by "Paste a post" (counts only). */
  filledByAi?: boolean
}

/** Clean the per-grade payload and keep masterIds as its union. */
function prepareGradeSubjects(input: JobInput): { ok: true; input: JobInput } | { ok: false; error: string } {
  if (input.gradeSubjects === undefined || input.gradeSubjects === null) return { ok: true, input: { ...input, gradeSubjects: null } }
  const levels = levelArr(input)
  const groups = sanitizeGradeSubjects(input.gradeSubjects, levels)
  if (!groups) return { ok: false, error: 'Choose at least one subject for each grade.' }
  const missing = gradesWithoutIds(groups, levels)
  if (missing.length > 0) return { ok: false, error: `Choose at least one subject for ${missing.join(', ')}.` }
  return { ok: true, input: { ...input, gradeSubjects: groups, masterIds: unionMasterIds(groups) } }
}

type Fail = { ok: false; status: number; error: string; upgrade?: string; gate?: Gate; similarHref?: string; duplicate?: ExistingTuition; code?: string; repeats?: RepeatHit[] }

/**
 * PR-18 A.3 — the contact checks of a staff post (create and edit): withdrawn,
 * erased and on-hold numbers are refused unless the Owner gives a logged
 * reason; a same-number repeat (overlapping grade or subject, last 30 days)
 * needs "This is a different tuition". The reason is audited by the caller
 * once the job id exists.
 */
async function staffContactDecision(
  input: JobInput,
  msisdn: string,
  actor: { adminRole: AdminRole },
  excludeJobId: string | null,
): Promise<{ ok: true; override: BlockKind | null } | Fail> {
  const result = await runContactChecks({
    phone: msisdn,
    whatsapp: normalisePkMobile(input.contactWhatsapp ?? null),
    textNumbers: tuitionNumbers({ title: input.title, description: input.description, social: input.contactSocial }),
    levels: levelArr(input),
    masterIds: input.masterIds,
    excludeJobId,
    isOwner: actor.adminRole === 'owner',
  })
  // An edit re-checks the number (block) but is never asked to confirm a repeat.
  if (excludeJobId) result.repeats = []
  const d = postDecision({ result, isOwner: actor.adminRole === 'owner', overrideReason: input.ownerOverrideReason, confirmedDifferent: !!input.confirmedDifferent })
  if (!d.ok) return { ok: false, status: d.status, error: d.error, code: d.code, repeats: d.code === 'repeat' ? result.repeats : undefined }
  return { ok: true, override: d.override }
}

/** The fields the duplicate check compares (lib/duplicates). */
function duplicateFacts(input: JobInput, contact: string | null) {
  return {
    jobType: input.teachingMode || 'Home Tutor',
    contact,
    title: input.title,
    city: input.city,
    area: input.area ?? '',
    classLevels: levelArr(input),
    masterIds: input.masterIds,
    genderPreference: input.genderPreference ?? null,
    budgetPkr: bandFigure(input),
    budgetMinPkr: input.budgetMin ?? null,
    budgetMaxPkr: input.budgetMax ?? null,
    gradeSubjects: input.gradeSubjects ?? null,
  }
}

function newJobTxId(): string {
  return `JOB-TX-${Math.random().toString(36).slice(2, 9).toUpperCase()}`
}

function validate(input: JobInput): string | null {
  if (!input.title || input.title.trim().length < 6) {
    return 'Give the job a title of at least 6 characters.'
  }
  if (input.masterIds.length === 0) {
    return 'Choose at least one subject.'
  }
  if (!input.city) return 'Choose a city.'
  if (input.budgetPkr !== null && (input.budgetPkr < 0 || input.budgetPkr > 10_000_000)) {
    return 'Enter a realistic monthly budget.'
  }
  // The band's own ends, held to the same range. The form only ever sends one
  // of five fixed pairs, but this is a request body and the CHECK constraint
  // behind it only asserts min <= max -- it would happily store a nine-figure
  // "budget" that no card could render sensibly.
  for (const end of [input.budgetMin, input.budgetMax]) {
    if (end !== null && end !== undefined && (end < 0 || end > 10_000_000)) {
      return 'Enter a realistic monthly budget.'
    }
  }
  if (
    input.budgetMin !== null &&
    input.budgetMin !== undefined &&
    input.budgetMax !== null &&
    input.budgetMax !== undefined &&
    input.budgetMin > input.budgetMax
  ) {
    return 'That budget range runs backwards.'
  }
  return null
}

export async function createJob(
  parentId: string,
  rawInput: JobInput,
): Promise<{ ok: true; id: string; jobTxId: string } | Fail> {
  const prepared = prepareGradeSubjects(rawInput)
  if (!prepared.ok) return { ok: false, status: 400, error: prepared.error }
  const input = prepared.input
  const problem = validate(input) ?? parentJobFieldProblem(input)
  if (problem) return { ok: false, status: 400, error: problem }

  const supabase = await createClient()

  // A verified MOBILE is all a parent needs to post (owner, 8 Oct 2026). CNIC
  // and address are optional and only earn the Verified badge.
  const { data: profile } = await supabase
    .from('profiles')
    .select('phone_verified_at')
    .eq('id', parentId)
    .maybeSingle()

  if (!profile?.phone_verified_at) {
    return {
      ok: false,
      status: 403,
      error: PARENT_MOBILE_GATE_MESSAGE,
      upgrade: PARENT_MOBILE_HREF,
    }
  }

  const ent = await getEntitlements(parentId)

  // A suspended parent has no entitlements at all, so checkQuota would tell
  // them to buy a plan. They do not need a plan; they need the suspension
  // lifted, and an upsell here would be both useless and insulting.
  if (ent.suspended) {
    return {
      ok: false,
      status: 403,
      error: 'Your account is suspended, so you cannot post jobs. Contact support.',
      upgrade: '/support',
      gate: await buildGate('suspended', ent),
    }
  }

  const quota = checkQuota(ent, 'job_post')
  if (!quota.ok) {
    return { ...quota, gate: await buildGate('parent_post_quota', ent) }
  }

  // PR41 §2 — a tuition whose title or description contains banned wording is
  // NOT published. Checked before the insert: a flag is raised (withheld,
  // counting toward the third-strike suspension) and the post is refused with a
  // plain line. No job row is created and no quota is spent.
  {
    const abuseText = [input.title, input.description].filter(Boolean).join('\n\n')
    if (detectAbuse(abuseText).length > 0) {
      try {
        await flagIfAbusive({ source: 'tuition', subjectId: parentId, content: abuseText, withheld: true })
      } catch {
        /* the content stays unpublished whether or not the flag write succeeded */
      }
      return { ok: false, status: 400, error: WITHHELD_TUITION_LINE }
    }
  }

  // A child must belong to the parent posting the job.
  if (input.childId) {
    const { data: child } = await supabase
      .from('children')
      .select('id')
      .eq('id', input.childId)
      .eq('parent_id', parentId)
      .maybeSingle()
    if (!child) return { ok: false, status: 400, error: 'That child is not on your account.' }
  }

  // Duplicate check (item 16): an open/paused tuition that is the same
  // requirement from the same contact number (the parent's own verified mobile).
  // Refused unless the parent chose "Post anyway".
  const { data: own } = await supabase.from('profiles').select('phone_number, phone_verified_at').eq('id', parentId).maybeSingle()
  const ownNumber = own?.phone_verified_at ? normalisePkMobile(own.phone_number as string | null) : null
  // The Do not use list (owner, 27 Oct 2026): a number that asked not to be
  // contacted is refused — the parent's own, or one written in the post.
  const listed = await doNotUseRefusal(tuitionNumbers({ ownNumber, title: input.title, description: input.description }))
  if (listed) return { ok: false, status: 400, error: listed }
  // PR-18 A.3: a number of an erased member written in the post is refused too.
  const erasedBlock = await postingBlock(tuitionNumbers({ title: input.title, description: input.description }))
  if (erasedBlock) return { ok: false, status: 400, error: erasedBlock.message }
  const existing = await findExistingDuplicate(duplicateFacts(input, ownNumber))
  if (existing && !input.allowDuplicate) {
    return {
      ok: false,
      status: 409,
      error: `You already have a tuition like this one (${existing.refId ?? ''}). Reopen it, or post anyway.`,
      duplicate: existing,
    }
  }

  const labels = await subjectLabels(input.masterIds)
  const jobTxId = newJobTxId()

  // jobs.is_featured (a plan cache) is set here from the parent's entitlements,
  // so the INSERT goes through the SERVICE ROLE — is_featured is locked from the
  // member client on insert too (migration 105), so a member cannot POST a job
  // with is_featured already true. parent_id is the authenticated parentId, so
  // the row still belongs to them; RLS is bypassed only for this trusted write.
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now. Please try again in a few minutes, or message us on WhatsApp 0321 5872222.' }

  const { data: job, error } = await admin
    .from('jobs')
    .insert({
      job_tx_id: jobTxId,
      parent_id: parentId,
      title: cleanTuitionTitle(input.title),
      class_levels: levelArr(input),
      grade_subjects: input.gradeSubjects ?? null,
      class_level: levelDisplay(input),
      city: input.city,
      area: input.area ?? '',
      teaching_mode: input.teachingMode || 'Home Tutor',
      budget_pkr: bandFigure(input),
      budget_min_pkr: input.budgetMin ?? null,
      budget_max_pkr: input.budgetMax ?? null,
      gender_preference: normaliseGenderPref(input.genderPreference),
      employment_type: resolveEmploymentType(input.employmentType, input.teachingMode),
      postal_code: cleanPostalCode(input.postalCode),
      description: input.description,
      child_id: input.childId,
      status: 'open',
      is_featured: !!ent.tagLabel,
      // Browse sorts by bumped_at (migration 141); a Refresh moves it forward.
      bumped_at: new Date().toISOString(),
      // "Post anyway" over a detected repeat: which one, and (staff) why.
      duplicate_of: existing && input.allowDuplicate ? existing.id : null,
      duplicate_reason: existing && input.allowDuplicate ? (input.duplicateReason ?? null) : null,
      // Denormalised copy for listings that have not moved to job_subjects.
      subjects: labels,
      // Legacy NOT NULL columns, mirrored until T8 removes them.
      subject: labels.join(', ') || 'Tuition',
      grade: levelDisplay(input),
      budget: bandFigure(input) === null ? '' : String(bandFigure(input)),
      timings: input.schedule ?? '',
    })
    .select('id, job_tx_id, public_slug')
    .single()

  if (error) return { ok: false, status: 400, error: error.message }

  const { error: linkError } = await supabase
    .from('job_subjects')
    .insert(input.masterIds.map((master_id) => ({ job_id: job.id, master_id })))

  if (linkError) {
    // Without its subjects a job cannot be matched to anyone, so it is worse
    // than useless. Remove it rather than leave an unmatchable post behind.
    // Through the service role, since the row was inserted that way.
    await admin.from('jobs').delete().eq('id', job.id)
    return { ok: false, status: 400, error: linkError.message }
  }

  await writeScheduleSlots(admin, job.id as string, input.scheduleSlots)

  await consumeQuota(parentId, 'job_post')

  // Abusive tuition text was withheld and flagged before the insert (PR41 §2),
  // so a posted job here contains no flagged wording.

  await logActivity({
    userId: parentId,
    event: 'job_posted',
    targetType: 'job',
    targetId: job.id,
    meta: { jobTxId, city: input.city, masterIds: input.masterIds, featured: !!ent.tagLabel },
  })

  // Tell the tutors this job actually matches.
  //
  // Deliberately sent to tutors who CANNOT apply as well as those who can. The
  // point of the funnel is that a tutor sees the work they are missing; hiding
  // it from them until they pay would be selling something they have no reason
  // to want. The wording says plainly who can act on it, so it informs rather
  // than teases, and it carries no price -- that arrives only if they press
  // Apply.
  await notifyMatchingTutors(
    job.id as string,
    (job.public_slug as string) ?? null,
    input,
  )

  // A new open tuition can open a (city, subject) tuition landing page.
  revalidateLanding({ tutors: false })
  // Google Indexing API (item 3): published. Never blocks; skipped without credentials.
  queueIndexingUpdate({ public_slug: (job.public_slug as string) ?? null, city: input.city }, { newPost: true })

  // A parent's own tuition belongs to its city's owner (owner, 22 Oct 2026;
  // lib/cityOwners). No staff member posted it.
  await assignNewTuitionOwner(job.id as string)

  return { ok: true, id: job.id as string, jobTxId: job.job_tx_id as string }
}

/** Where an admin-posted tuition came from, recorded on the audit row. */
export type JobOrigin = 'support' | 'referral' | 'external'

/**
 * Post a tuition on the team-operated TutorMint parent account (owner, 9 Sep).
 *
 * This is the ONLY difference from a parent posting: the job is created for the
 * team account (a real parent_featured account) through the service-role client,
 * because the RLS insert CHECK is `parent_id = auth.uid()` and the caller is the
 * admin, not the team account. Everything downstream — applications, threads,
 * shortlisting, hiring — then runs through the ordinary parent flows with no
 * special-casing, because `parent_id` names a real account like any other job.
 *
 * The parent-side gates in createJob (CNIC/address verification, monthly quota)
 * are deliberately NOT applied here: a team post carries the platform's own
 * vetting rather than a CNIC-verified parent's, and the platform is not rate-
 * limited against a member's monthly cap. `is_featured` is stamped from the team
 * account's own entitlements, exactly as createJob stamps it from the parent's,
 * so a properly provisioned parent_featured team account gets the Featured tag.
 *
 * It refuses — rather than inventing a recipient — if the team account has not
 * been provisioned (scripts/provision-team-parent.ts).
 */
/** The curated city (location_cities) a value names — case, spaces and
 *  punctuation ignored — or null. Staff tuitions use only these (owner, 16 Oct 2026). */
export async function curatedCityName(raw: string | null | undefined): Promise<string | null> {
  if (!(raw ?? '').trim()) return null
  const admin = createAdminClient()
  if (!admin) return null
  const { data } = await admin.from('location_cities').select('name')
  return matchCuratedCity((data ?? []).map((c) => c.name as string), raw)
}

export async function createTeamJob(
  rawInput: JobInput,
  actor: { id: string; adminRole: AdminRole; email: string | null },
  origin: JobOrigin | null,
): Promise<{ ok: true; id: string; jobTxId: string; publicSlug: string | null } | Fail> {
  const prepared = prepareGradeSubjects(rawInput)
  if (!prepared.ok) return { ok: false, status: 400, error: prepared.error }
  const input = prepared.input
  const problem = validate(input) ?? staffJobFieldProblem(input)
  if (problem) return { ok: false, status: 400, error: problem }

  // Validate the contact block BEFORE creating anything, so a bad phone / email
  // is a clean 400 rather than a create-then-delete. Normalisation (MSISDN,
  // email shape) happens here; only what was filled survives.
  const contact = buildJobContact({
    name: input.contactName,
    phone: input.contactPhone,
    whatsapp: input.contactWhatsapp,
    email: input.contactEmail,
    address: input.contactAddress,
    social: input.contactSocial,
  })
  if (!contact.ok) return { ok: false, status: 400, error: contact.error }
  // The parent contact number is REQUIRED on a staff-posted tuition (owner,
  // 12 Oct 2026): without it a tutor's "View number" shows nothing and staff
  // cannot forward applicants. Checked before anything is created.
  const number = parseContactNumber(input.contactPhone)
  if (!number.ok) return { ok: false, status: 400, error: number.error }
  // Parent consent is no longer required (owner, 27 Oct 2026, later the same
  // day): the check runs only while CONSENT_UI_ENABLED is on.
  const consentProblem = CONSENT_UI_ENABLED ? consentInputProblem({ agreed: input.consentAgreed, method: input.consentMethod }) : null
  if (consentProblem) return { ok: false, status: 400, error: consentProblem }
  // The contact checks (owner, 27 Oct 2026; PR-18 A.3): the contact number, the
  // WhatsApp and any number written in the post or the social field against
  // the Do not use list, the erased members and the holds; then same-number
  // repeats. One rule for the AI-filled and the typed form (lib/postingChecks).
  const checks = await staffContactDecision(input, number.msisdn, actor, null)
  if (!checks.ok) return checks
  // Staff choose the city from the curated list only (owner, 16 Oct 2026): a
  // typed or misspelt city is refused, and a curated one is saved as written there.
  const curatedCity = await curatedCityName(input.city)
  if (!curatedCity) return { ok: false, status: 400, error: 'Choose the city from the list.' }
  input.city = curatedCity

  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now. Please try again in a few minutes, or message us on WhatsApp 0321 5872222.' }

  const teamId = await teamParentId()
  if (!teamId) {
    return {
      ok: false,
      status: 409,
      error:
        'The TutorMint team account has not been provisioned yet. An owner must run ' +
        'scripts/provision-team-parent.ts before a team tuition can be posted.',
    }
  }

  // is_featured follows the team account's plan, like any parent's job.
  const ent = await getEntitlements(teamId)

  // PR41 §2 — a team tuition with banned wording is NOT posted either. Attributed
  // to the acting ADMIN (they wrote it), never the shared team account, so a
  // stray flag can never suspend the team account.
  {
    const abuseText = [input.title, input.description].filter(Boolean).join('\n\n')
    if (detectAbuse(abuseText).length > 0) {
      try {
        await flagIfAbusive({
          source: 'tuition', subjectId: actor.id, content: abuseText,
          context: { teamPost: true }, withheld: true,
        })
      } catch {
        /* the content stays unpublished whether or not the flag write succeeded */
      }
      return { ok: false, status: 400, error: WITHHELD_TUITION_LINE }
    }
  }

  // Duplicate check (item 16). A staff member who posts anyway must say why in
  // one line; the reason is stored on the row and shows on the Duplicates view.
  const existing = await findExistingDuplicate(duplicateFacts(input, number.msisdn))
  if (existing && !input.allowDuplicate) {
    return {
      ok: false,
      status: 409,
      error: `A tuition like this is already open: ${existing.refId ?? ''} — ${tidyTitle(existing.title)}. Reopen it, or post anyway with a reason.`,
      duplicate: existing,
    }
  }
  if (existing && input.allowDuplicate && (input.duplicateReason ?? '').trim().length < 3) {
    return { ok: false, status: 400, error: 'Give a one-line reason for posting this again (it is stored with the tuition).', duplicate: existing }
  }

  const labels = await subjectLabels(input.masterIds)
  const jobTxId = newJobTxId()

  const { data: job, error } = await admin
    .from('jobs')
    .insert({
      job_tx_id: jobTxId,
      parent_id: teamId,
      bumped_at: new Date().toISOString(),
      area_landmark: (input.areaLandmark ?? '').trim().slice(0, 120) || null,
      duplicate_of: existing && input.allowDuplicate ? existing.id : null,
      duplicate_reason: existing && input.allowDuplicate ? (input.duplicateReason ?? '').trim() : null,
      title: cleanTuitionTitle(input.title),
      class_levels: levelArr(input),
      grade_subjects: input.gradeSubjects ?? null,
      class_level: levelDisplay(input),
      city: input.city,
      area: input.area ?? '',
      teaching_mode: input.teachingMode || 'Home Tutor',
      budget_pkr: bandFigure(input),
      budget_min_pkr: input.budgetMin ?? null,
      budget_max_pkr: input.budgetMax ?? null,
      gender_preference: normaliseGenderPref(input.genderPreference),
      employment_type: resolveEmploymentType(input.employmentType, input.teachingMode),
      postal_code: cleanPostalCode(input.postalCode),
      description: input.description,
      child_id: null,
      status: 'open',
      is_featured: !!ent.tagLabel,
      subjects: labels,
      subject: labels.join(', ') || 'Tuition',
      grade: levelDisplay(input),
      budget: bandFigure(input) === null ? '' : String(bandFigure(input)),
      timings: input.schedule ?? '',
    })
    .select('id, job_tx_id, public_slug')
    .single()

  if (error) return { ok: false, status: 400, error: error.message }

  const { error: linkError } = await admin
    .from('job_subjects')
    .insert(input.masterIds.map((master_id) => ({ job_id: job.id, master_id })))

  if (linkError) {
    await admin.from('jobs').delete().eq('id', job.id)
    return { ok: false, status: 400, error: linkError.message }
  }

  // The real poster's contact, when the admin supplied any. Stored in the locked
  // job_contacts table (never on the anon-readable job); already normalised and
  // validated above. Only what was filled is written.
  const hasContact = contact.hasContact
  if (hasContact) {
    const { error: contactError } = await admin.from('job_contacts').insert({
      job_id: job.id,
      ...contact.record,
      created_by: actor.id,
    })
    if (contactError) {
      await admin.from('job_subjects').delete().eq('job_id', job.id)
      await admin.from('jobs').delete().eq('id', job.id)
      return { ok: false, status: 400, error: contactError.message }
    }
    // Number first (owner, 31 Oct 2026): a number that belongs to a parent
    // account links the tuition to it (job_contacts.parent_account_id).
    await linkTuitionToParentByNumber(job.id as string, number.msisdn).catch(() => null)
  }

  await writeScheduleSlots(admin, job.id as string, input.scheduleSlots)

  // A consent given anyway is still recorded (the insert trigger wrote Not recorded).
  if (input.consentAgreed && isStaffConsentMethod(input.consentMethod)) {
    await recordConsent(actor, job.id as string, { method: input.consentMethod, note: input.consentNote ?? null }, 'post')
  }

  // The staff member who posts a tuition owns its applications (owner, 22 Oct
  // 2026; lib/applicationTracking). Only the Owner reassigns it later.
  await recordPoster(admin, job.id as string, actor.id)
  // PR-18: the Owner's override of a blocked number is logged with its reason;
  // AI-filled vs typed is counted (no text kept).
  if (checks.override) await auditOwnerOverride(actor, { jobId: job.id as string, kind: checks.override, reason: input.ownerOverrideReason ?? '', where: 'post' })
  await recordPostSource(job.id as string, input.filledByAi ? 'ai' : 'manual', actor.id)

  // Abusive tuition text was withheld and flagged before the insert (PR41 §2),
  // so a posted team job here contains no flagged wording.

  // On the team account's own timeline, so a team post appears there like any
  // other posted job — flagged as admin-posted with the origin and acting admin.
  await logActivity({
    userId: teamId,
    event: 'job_posted',
    targetType: 'job',
    targetId: job.id as string,
    meta: { jobTxId, city: input.city, masterIds: input.masterIds, adminPosted: true, origin, byAdmin: actor.id },
  })

  // Every admin-posted job is audit-logged with the admin who created it and,
  // where known, its origin.
  await logAdminAction({
    actorId: actor.id,
    actorRole: actor.adminRole,
    actorEmail: actor.email,
    action: 'job.post',
    targetType: 'job',
    targetId: job.id as string,
    detail: { jobTxId, city: input.city, title: input.title.trim(), masterIds: input.masterIds, origin, hasContact },
  })

  await notifyMatchingTutors(job.id as string, (job.public_slug as string) ?? null, input)
  revalidateLanding({ tutors: false })
  queueIndexingUpdate({ public_slug: (job.public_slug as string) ?? null, city: input.city }, { newPost: true })

  return {
    ok: true,
    id: job.id as string,
    jobTxId: job.job_tx_id as string,
    publicSlug: (job.public_slug as string) ?? null,
  }
}

/**
 * Edit a TEAM-posted tuition (owner PR9 §2). Admin edit of an admin-posted job:
 * it saves to the SAME row, so the job id, TM reference, public_slug (URL) and
 * every application are unchanged — public_slug is INSERT-only (migration 40), so
 * changing the title never changes the address, and no redirect is needed. Only a
 * team-posted job is editable this way (§2.3); a parent's own job is not. Every
 * edit needs a reason and is logged to admin_audit_log with the changed fields.
 */
export async function updateTeamJob(
  jobId: string,
  rawInput: JobInput,
  actor: { id: string; adminRole: AdminRole; email: string | null },
  reason: string,
): Promise<{ ok: true; publicSlug: string | null } | Fail> {
  const prepared = prepareGradeSubjects(rawInput)
  if (!prepared.ok) return { ok: false, status: 400, error: prepared.error }
  const input = prepared.input
  const problem = validate(input) ?? staffJobFieldProblem(input)
  if (problem) return { ok: false, status: 400, error: problem }
  if (!reason || reason.trim().length < 3) {
    return { ok: false, status: 400, error: 'Give a reason for this change — it is recorded.' }
  }

  const contact = buildJobContact({
    name: input.contactName,
    phone: input.contactPhone,
    whatsapp: input.contactWhatsapp,
    email: input.contactEmail,
    address: input.contactAddress,
    social: input.contactSocial,
  })
  if (!contact.ok) return { ok: false, status: 400, error: contact.error }
  // Required on an edit too (owner, 12 Oct 2026): an edit cannot be saved
  // without the parent contact number.
  const number = parseContactNumber(input.contactPhone)
  if (!number.ok) return { ok: false, status: 400, error: number.error }
  // Parent consent: not required since 27 Oct 2026 (CONSENT_UI_ENABLED off).
  const consentProblem = CONSENT_UI_ENABLED ? consentInputProblem({ agreed: input.consentAgreed, method: input.consentMethod }) : null
  if (consentProblem) return { ok: false, status: 400, error: consentProblem }
  // The contact checks (owner, 27 Oct 2026; PR-18 A.3): the contact number, the
  // WhatsApp and any number written in the post or the social field against
  // the Do not use list, the erased members and the holds; then same-number
  // repeats. One rule for the AI-filled and the typed form (lib/postingChecks).
  const checks = await staffContactDecision(input, number.msisdn, actor, jobId)
  if (!checks.ok) return checks
  // Staff choose the city from the curated list only (owner, 16 Oct 2026): a
  // typed or misspelt city is refused, and a curated one is saved as written there.
  const curatedCity = await curatedCityName(input.city)
  if (!curatedCity) return { ok: false, status: 400, error: 'Choose the city from the list.' }
  input.city = curatedCity

  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now. Please try again in a few minutes, or message us on WhatsApp 0321 5872222.' }

  const teamId = await teamParentId()
  const { data: existing } = await admin
    .from('jobs')
    .select(
      'id, parent_id, status, public_slug, job_tx_id, ref_id, title, class_levels, city, area, area_landmark, teaching_mode, budget_min_pkr, budget_max_pkr, description, gender_preference, timings, subjects, employment_type, postal_code',
    )
    .eq('id', jobId)
    .maybeSingle()

  if (!existing) return { ok: false, status: 404, error: 'Tuition not found.' }
  // §2.3: only team-posted tuitions are editable by admin here. A parent's own
  // job is close/remove-only for admin.
  if (!teamId || existing.parent_id !== teamId) {
    return { ok: false, status: 403, error: 'Only team-posted tuitions can be edited here.' }
  }

  const labels = await subjectLabels(input.masterIds)
  const next = {
    title: cleanTuitionTitle(input.title),
    class_levels: levelArr(input),
      grade_subjects: input.gradeSubjects ?? null,
    class_level: levelDisplay(input),
    city: input.city,
    area: input.area ?? '',
    area_landmark: (input.areaLandmark ?? '').trim().slice(0, 120) || null,
    teaching_mode: input.teachingMode || 'Home Tutor',
    budget_pkr: bandFigure(input),
    budget_min_pkr: input.budgetMin ?? null,
    budget_max_pkr: input.budgetMax ?? null,
    gender_preference: normaliseGenderPref(input.genderPreference),
    employment_type: resolveEmploymentType(input.employmentType, input.teachingMode),
    postal_code: cleanPostalCode(input.postalCode),
    description: input.description,
    subjects: labels,
    subject: labels.join(', ') || 'Tuition',
    grade: levelDisplay(input),
    budget: bandFigure(input) === null ? '' : String(bandFigure(input)),
    timings: input.schedule ?? '',
    // NOT touched: id, job_tx_id, ref_id, public_slug, parent_id, status,
    // is_featured, applications.
  }

  // The changed fields, for the audit (§2.2). Compared in the reader's terms.
  const changed: string[] = []
  const diff = (k: string, a: unknown, b: unknown) => {
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) changed.push(k)
  }
  diff('title', existing.title, next.title)
  diff('grades', existing.class_levels, next.class_levels)
  diff('city', existing.city, next.city)
  diff('area', existing.area, next.area)
  diff('areaLandmark', existing.area_landmark, next.area_landmark)
  diff('jobType', existing.teaching_mode, next.teaching_mode)
  diff('budget', [existing.budget_min_pkr, existing.budget_max_pkr], [next.budget_min_pkr, next.budget_max_pkr])
  diff('genderPreference', existing.gender_preference, next.gender_preference)
  diff('employmentType', existing.employment_type, next.employment_type)
  diff('postalCode', existing.postal_code, next.postal_code)
  diff('description', existing.description, next.description)
  diff('schedule', existing.timings, next.timings)
  diff('subjects', existing.subjects, next.subjects)

  const { error } = await admin.from('jobs').update(next).eq('id', jobId)
  if (error) return { ok: false, status: 400, error: error.message }

  // Subjects replaced wholesale so a removed one really is removed.
  await admin.from('job_subjects').delete().eq('job_id', jobId)
  await admin
    .from('job_subjects')
    .insert(input.masterIds.map((master_id) => ({ job_id: jobId, master_id })))

  await writeScheduleSlots(admin, jobId, input.scheduleSlots)

  // Parent consent, as ticked on the edit (logged only when it changed).
  // Only when a consent was actually given; an edit never clears a stored one.
  if (input.consentAgreed && isStaffConsentMethod(input.consentMethod)) {
    const consent = await recordConsent(actor, jobId, { method: input.consentMethod as StaffConsentMethod, note: input.consentNote ?? null }, 'edit')
    if (consent.ok && consent.changed) changed.push('consent')
  }

  // The seeded parent-contact block, edited or cleared.
  if (contact.hasContact) {
    await admin
      .from('job_contacts')
      .upsert({ job_id: jobId, ...contact.record, created_by: actor.id }, { onConflict: 'job_id' })
    changed.push('contact')
    await linkTuitionToParentByNumber(jobId, number.msisdn).catch(() => null)
  } else {
    const { data: had } = await admin.from('job_contacts').select('job_id').eq('job_id', jobId).maybeSingle()
    if (had) {
      await admin.from('job_contacts').delete().eq('job_id', jobId)
      changed.push('contact')
    }
  }

  if (checks.override) await auditOwnerOverride(actor, { jobId, kind: checks.override, reason: input.ownerOverrideReason ?? '', where: 'edit' })

  await logActivity({
    userId: teamId,
    event: 'job_edited',
    targetType: 'job',
    targetId: jobId,
    meta: { adminPosted: true, byAdmin: actor.id, changed },
  })
  await logAdminAction({
    actorId: actor.id,
    actorRole: actor.adminRole,
    actorEmail: actor.email,
    action: 'job.edit',
    targetType: 'job',
    targetId: jobId,
    detail: { reason: reason.trim(), changed, jobTxId: existing.job_tx_id, refId: existing.ref_id },
  })

  // An edit that changes what the page shows tells Google (owner, 16 Oct 2026):
  // open, or paused (a paused page stays indexable for 60 days).
  if (changed.some((k) => k !== 'contact' && k !== 'consent') && (existing.status === 'open' || existing.status === 'paused')) {
    queueIndexingUpdate({ public_slug: (existing.public_slug as string | null) ?? null, city: next.city })
  }

  revalidateLanding({ tutors: false })
  return { ok: true, publicSlug: (existing.public_slug as string) ?? null }
}

export async function updateJob(
  parentId: string,
  jobId: string,
  rawInput: JobInput,
): Promise<{ ok: true } | Fail> {
  const prepared = prepareGradeSubjects(rawInput)
  if (!prepared.ok) return { ok: false, status: 400, error: prepared.error }
  const input = prepared.input
  const problem = validate(input) ?? parentJobFieldProblem(input)
  if (problem) return { ok: false, status: 400, error: problem }

  const supabase = await createClient()

  const { data: existing } = await supabase
    .from('jobs')
    .select('id, parent_id, status, public_slug')
    .eq('id', jobId)
    .maybeSingle()

  if (!existing || existing.parent_id !== parentId) {
    return { ok: false, status: 404, error: 'Job not found.' }
  }
  if (existing.status !== 'open') {
    return { ok: false, status: 400, error: 'This job is closed and can no longer be edited.' }
  }
  // The Do not use list (owner, 27 Oct 2026): a number written into the edit.
  {
    const listed = await doNotUseRefusal(tuitionNumbers({ title: input.title, description: input.description }))
    if (listed) return { ok: false, status: 400, error: listed }
    const erasedBlock = await postingBlock(tuitionNumbers({ title: input.title, description: input.description }))
    if (erasedBlock) return { ok: false, status: 400, error: erasedBlock.message }
  }

  const labels = await subjectLabels(input.masterIds)

  const { error } = await supabase
    .from('jobs')
    .update({
      title: cleanTuitionTitle(input.title),
      class_levels: levelArr(input),
      grade_subjects: input.gradeSubjects ?? null,
      class_level: levelDisplay(input),
      city: input.city,
      area: input.area ?? '',
      teaching_mode: input.teachingMode || 'Home Tutor',
      budget_pkr: bandFigure(input),
      budget_min_pkr: input.budgetMin ?? null,
      budget_max_pkr: input.budgetMax ?? null,
      gender_preference: normaliseGenderPref(input.genderPreference),
      // A parent's edit changes the employment type / postal code only when
      // the form sends one; otherwise the stored value stays.
      ...(isEmploymentType(input.employmentType) ? { employment_type: input.employmentType } : {}),
      ...(input.postalCode !== undefined ? { postal_code: cleanPostalCode(input.postalCode) } : {}),
      description: input.description,
      child_id: input.childId,
      subjects: labels,
      subject: labels.join(', ') || 'Tuition',
      grade: levelDisplay(input),
      budget: bandFigure(input) === null ? '' : String(bandFigure(input)),
      timings: input.schedule ?? '',
    })
    .eq('id', jobId)

  if (error) return { ok: false, status: 400, error: error.message }

  // Editing does not re-check quota: the post was already paid for. Subjects
  // are replaced wholesale so a removed subject really is removed.
  await supabase.from('job_subjects').delete().eq('job_id', jobId)
  await supabase
    .from('job_subjects')
    .insert(input.masterIds.map((master_id) => ({ job_id: jobId, master_id })))

  await logActivity({
    userId: parentId,
    event: 'job_edited',
    targetType: 'job',
    targetId: jobId,
    meta: { masterIds: input.masterIds },
  })

  // The page's content changed: tell Google (owner, 16 Oct 2026).
  queueIndexingUpdate({ public_slug: (existing.public_slug as string | null) ?? null, city: input.city })

  return { ok: true }
}

export async function closeJob(parentId: string, jobId: string): Promise<{ ok: true } | Fail> {
  const supabase = await createClient()

  const { data: job } = await supabase
    .from('jobs')
    .select('id, parent_id, status, title, public_slug, city')
    .eq('id', jobId)
    .maybeSingle()

  if (!job || job.parent_id !== parentId) {
    return { ok: false, status: 404, error: 'Job not found.' }
  }
  if (job.status !== 'open') return { ok: true }

  // jobs.status is locked from the member's own client (migration 103), so the
  // status write goes through the service role — after the ownership check above
  // and re-scoped to this parent's own job (PR48 §2).
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now. Please try again in a few minutes, or message us on WhatsApp 0321 5872222.' }

  const { error } = await admin
    .from('jobs')
    .update({ status: 'closed', closed_at: new Date().toISOString() })
    .eq('id', jobId)
    .eq('parent_id', parentId)

  if (error) return { ok: false, status: 400, error: error.message }

  // Everyone who applied deserves to know the job is gone rather than being
  // left waiting on a post that will never be answered.
  {
    const { data: applicants } = await admin
      .from('applications')
      .select('tutor_id')
      .eq('job_id', jobId)
      .is('withdrawn_at', null)

    await notifyMany(
      (applicants ?? []).map((a) => a.tutor_id as string),
      {
        kind: 'job_closed',
        title: 'A job you applied for was closed',
        body: tidyTitle(job.title as string),
        // Not the tuition's own page: a closed tuition answers 410. The
        // tutor's applications list is where this application still exists.
        href: '/tutor/dashboard/applications',
      },
    )
  }

  await logActivity({ userId: parentId, event: 'job_closed', targetType: 'job', targetId: jobId })

  // A closed tuition can close its landing pages (drop the count below the
  // threshold), so refresh the landing cache.
  revalidateLanding({ tutors: false })
  // Closed: Google is told the page is gone (URL_DELETED).
  queueIndexingDelete({ public_slug: (job.public_slug as string | null) ?? null, city: (job.city as string | null) ?? null })

  return { ok: true }
}

/**
 * Mark an applicant hired.
 *
 * parent_featured only. This is the single most valuable thing Featured buys,
 * so the check is here, in the code path, and the UI merely reflects it.
 */
/**
 * Resume a paused tuition (PR27 §3.3). Poster-owned; sets a fresh 20-day clock
 * (resumed_at = now) and clears the pause. A no-op on a tuition that is not
 * paused, so a double tap does nothing.
 */
export async function resumeJob(parentId: string, jobId: string): Promise<{ ok: true } | Fail> {
  const supabase = await createClient()

  const { data: job } = await supabase
    .from('jobs')
    .select('id, parent_id, status, public_slug, city')
    .eq('id', jobId)
    .maybeSingle()

  if (!job || job.parent_id !== parentId) {
    return { ok: false, status: 404, error: 'Tuition not found.' }
  }
  if (job.status !== 'paused') return { ok: true }

  // jobs.status is locked from the member client (migration 103) — resume through
  // the service role, after the ownership check and re-scoped to this parent.
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now. Please try again in a few minutes, or message us on WhatsApp 0321 5872222.' }

  // A tuition cannot go live without a contact number (owner, 12 Oct 2026). A
  // parent's own tuition uses their verified mobile.
  const facts = (await contactFactsForJobs(admin, [{ id: jobId, parent_id: parentId }])).get(jobId)
  if (!facts || resumeContactProblem(facts)) {
    return {
      ok: false,
      status: 400,
      error: 'Verify your mobile number first, then reopen this tuition. Tutors need a number to reach you.',
    }
  }

  const { error } = await admin
    .from('jobs')
    .update({ status: 'open', resumed_at: new Date().toISOString(), bumped_at: new Date().toISOString(), paused_at: null, self_paused_at: null, pause_source: null })
    .eq('id', jobId)
    .eq('parent_id', parentId)
    .eq('status', 'paused')

  if (error) return { ok: false, status: 400, error: error.message }

  // Resuming can re-open a landing page (push a city×subject count back over the
  // threshold), so refresh the landing cache.
  revalidateLanding({ tutors: false })
  queueIndexingUpdate({ public_slug: (job.public_slug as string | null) ?? null, city: (job.city as string | null) ?? null })

  return { ok: true }
}

export async function hireApplicant(
  parentId: string,
  applicationId: string,
): Promise<{ ok: true; tutorId: string } | Fail> {
  const supabase = await createClient()

  const { data: application } = await supabase
    .from('applications')
    .select('id, job_id, tutor_id, status, withdrawn_at')
    .eq('id', applicationId)
    .maybeSingle()

  if (!application) return { ok: false, status: 404, error: 'Application not found.' }
  if (application.withdrawn_at) {
    return { ok: false, status: 400, error: 'That tutor has withdrawn their application.' }
  }

  const { data: job } = await supabase
    .from('jobs')
    .select('id, parent_id, status, title, job_tx_id, ref_id, public_slug, city')
    .eq('id', application.job_id as string)
    .maybeSingle()

  if (!job || job.parent_id !== parentId) {
    return { ok: false, status: 404, error: 'Job not found.' }
  }
  if (job.status === 'hired') {
    return { ok: false, status: 400, error: 'This job already has a hired tutor.' }
  }

  const ent = await getEntitlements(parentId)

  // Suspension first, and separately from canHire.
  //
  // getEntitlements() turns every power off for a suspended member, canHire
  // included, so without this the branch below tells them to buy Featured --
  // selling a plan to somebody a moderator has stopped, for a problem no plan
  // fixes. createJob, applyToJob and canStartThread were already ordered this
  // way; hire was the one that was not.
  if (ent.suspended) {
    return {
      ok: false,
      status: 403,
      error: 'Your account is suspended, so you cannot hire. Contact support.',
      upgrade: '/support',
      gate: await buildGate('suspended', ent),
    }
  }
  // PR-17 Part D: a free (Verified) parent may hire 5 tutors in total, ever;
  // Featured shows unlimited (a hidden cap — lib/parentHireCore).
  const allowance = await parentHireAllowance(parentId, ent.canHire)
  if (!allowance.allowed) {
    if (allowance.needsUpgrade) {
      return {
        ok: false,
        status: 403,
        error: HIRE_LIMIT_MESSAGE,
        upgrade: upgradeHref('parent', ent.plan, 'parent_featured'),
        gate: await buildGate('parent_hire', ent),
      }
    }
    return { ok: false, status: 403, error: HIRE_CAP_MESSAGE }
  }

  // Basic incoming-request limit (PR54 Part B): a hire is a hiring request the
  // tutor receives. A Basic or no-plan tutor at their monthly limit is not
  // hired here; the parent is pointed at similar tutors and the tutor is nudged
  // to upgrade. Fails open.
  if (await tutorAtIncomingCap(application.tutor_id as string)) {
    const refused = await refuseIncomingRequest(application.tutor_id as string)
    return { ok: false, status: 403, error: refused.error, similarHref: refused.similarHref }
  }

  const now = new Date().toISOString()

  // jobs.status / hired_tutor_id are locked from the member client (migration
  // 103), so the hire write goes through the service role — after the ownership,
  // suspension and Featured checks above, re-scoped to this parent's own job
  // (PR48 §2). The applications row is not locked and stays on the member client.
  const admin = createAdminClient()
  if (!admin) return { ok: false, status: 503, error: 'This is not working right now. Please try again in a few minutes, or message us on WhatsApp 0321 5872222.' }

  const { error: appError } = await supabase
    .from('applications')
    .update({ status: 'hired', status_changed_at: now })
    .eq('id', applicationId)
  if (appError) return { ok: false, status: 400, error: appError.message }

  const { error: jobError } = await admin
    .from('jobs')
    .update({
      status: 'hired',
      hired_tutor_id: application.tutor_id,
      hired_at: now,
      closed_at: now,
    })
    .eq('id', job.id)
    .eq('parent_id', parentId)
  if (jobError) return { ok: false, status: 400, error: jobError.message }

  // The application itself moves to Hired, recorded as changed by "Parent"
  // (owner, 22 Oct 2026; lib/applicationTracking). The other applicants' stages
  // are left as they are, and nothing here touches the tuition again.
  await recordParentHire({ jobId: job.id as string, tutorId: application.tutor_id as string, parentId })

  if (admin) {
    // Everyone else is rejected in one statement, and told. Leaving other
    // applicants on "applied" forever is how a marketplace loses its tutors.
    const { data: others } = await admin
      .from('applications')
      .select('id, tutor_id')
      .eq('job_id', job.id)
      .neq('id', applicationId)
      .is('withdrawn_at', null)
      .in('status', ['applied', 'shortlisted'])

    if ((others ?? []).length > 0) {
      await admin
        .from('applications')
        .update({ status: 'rejected', status_changed_at: now })
        .in(
          'id',
          (others ?? []).map((o) => o.id as string),
        )

      await notifyMany(
        (others ?? []).map((o) => o.tutor_id as string),
        {
          kind: 'job_filled',
          title: 'A job you applied for has been filled',
          body: tidyTitle(job.title as string),
          href: '/tutor/dashboard/applications',
        },
      )

      for (const o of others ?? []) {
        await logActivity({
          userId: o.tutor_id as string,
          event: 'verification_decision_received',
          targetType: 'application',
          targetId: o.id as string,
          meta: { outcome: 'job_filled', jobId: job.id },
        })
      }
    }
  }

  await notify({
    userId: application.tutor_id as string,
    kind: 'hired',
    title: 'You have been hired',
    body: tidyTitle(job.title as string),
    href: '/tutor/dashboard/applications',
  })

  // Being hired is the whole point of the platform for a tutor, and it can
  // happen while they are nowhere near the site. Essential mail.
  {
    const { data: tutor } = await supabase
      .from('profiles')
      .select('full_name')
      .eq('id', application.tutor_id as string)
      .maybeSingle()

    await deliverEmail(
      { userId: application.tutor_id as string },
      {
        id: 'application_progress',
        name: formatName(tutor?.full_name as string | null) || 'there',
        outcome: 'hired',
        jobTitle: tidyTitle(job.title as string),
        ref: (job.ref_id as string) ?? null,
        href: '/tutor/dashboard/applications',
      },
    )
  }

  await logActivity({
    userId: parentId,
    event: 'job_closed',
    targetType: 'job',
    targetId: job.id as string,
    meta: { outcome: 'hired', tutorId: application.tutor_id },
  })
  await logActivity({
    userId: application.tutor_id as string,
    event: 'application_submitted',
    targetType: 'application',
    targetId: applicationId,
    meta: { outcome: 'hired', jobId: job.id },
  })

  // Hiring closes the tuition, so it may close a landing page.
  revalidateLanding({ tutors: false })
  queueIndexingDelete({ public_slug: (job.public_slug as string | null) ?? null, city: (job.city as string | null) ?? null })

  // Counted only after the hire succeeded — same order as applications.
  await recordIncoming(application.tutor_id as string)

  return { ok: true, tutorId: application.tutor_id as string }
}

/** Display labels for taxonomy_master ids, in taxonomy order. */
/**
 * The one figure that represents a band, for `jobs.budget_pkr`.
 *
 * The band's lower bound, or its upper bound for the band that has no lower
 * one ("Under Rs 5,000"). Chosen so every band round-trips through the
 * EXISTING browse filter, which compares budget_pkr with >= budgetMin and
 * <= budgetMax -- see the table in migration 37. That is why /browse/tuitions
 * needed no change to find jobs posted through the new select.
 */
function bandFigure(input: JobInput): number | null {
  if (input.budgetMin !== null && input.budgetMin !== undefined) return input.budgetMin
  if (input.budgetMax !== null && input.budgetMax !== undefined) return input.budgetMax
  return input.budgetPkr
}

export async function subjectLabels(masterIds: number[]): Promise<string[]> {
  if (masterIds.length === 0) return []

  const supabase = await createClient()
  const { data: master } = await supabase
    .from('taxonomy_master')
    .select('id, level_slug, subject_slug')
    .in('id', masterIds)

  const levelSlugs = Array.from(new Set((master ?? []).map((m) => m.level_slug as string)))
  const subjectSlugs = Array.from(
    new Set((master ?? []).map((m) => m.subject_slug as string | null).filter(Boolean) as string[]),
  )

  const [{ data: levels }, { data: subjects }] = await Promise.all([
    supabase.from('taxonomy_levels').select('slug, name').in('slug', levelSlugs),
    subjectSlugs.length > 0
      ? supabase.from('taxonomy_subjects').select('slug, name').in('slug', subjectSlugs)
      : Promise.resolve({ data: [] as { slug: string; name: string }[] }),
  ])

  const levelName = new Map((levels ?? []).map((l) => [l.slug as string, l.name as string]))
  const subjectName = new Map((subjects ?? []).map((s) => [s.slug as string, s.name as string]))

  const out: string[] = []
  for (const m of master ?? []) {
    const subject = m.subject_slug ? subjectName.get(m.subject_slug as string) : null
    // Level-leaves (Test Preparations, Sports & Games, Holy Quran) have no
    // subject: the level itself is the item.
    const label = subject ?? levelName.get(m.level_slug as string)
    if (label && !out.includes(label)) out.push(label)
  }
  return out
}

/**
 * Notify every listed tutor whose subjects match a newly posted job.
 *
 * Best-effort and non-blocking in spirit: a failure here must never fail the
 * job post. The parent did their part, and losing a job because a notification
 * fan-out errored would be the worst possible trade.
 *
 * Capped at 50 recipients. A job matching more tutors than that is a taxonomy
 * problem, not a mailing list, and an uncapped fan-out on a popular subject is
 * how one job post becomes a thousand writes.
 */
async function notifyMatchingTutors(
  jobId: string,
  publicSlug: string | null,
  input: {
    masterIds: number[]
    city: string | null
    area?: string | null
    teachingMode?: string | null
    genderPreference?: string | null
  },
): Promise<void> {
  try {
    const admin = createAdminClient()
    // A job with no city cannot be matched to tutors by location, and a
    // nationwide fan-out is not what this is for.
    if (!admin || input.masterIds.length === 0 || !input.city) return

    // PAGED (owner, 8 Oct 2026): a common subject has 1,000+ tutor links.
    const matches = await pageAllIn(input.masterIds, (ids, from, to) =>
      admin.from('tutor_subjects').select('tutor_id, master_id').in('master_id', ids).order('tutor_id').order('master_id').range(from, to),
    )

    const tutorIds = [...new Set(matches.map((m) => m.tutor_id as string))]
    if (tutorIds.length === 0) return

    // Job Type aligns both sides (lib/matchChip.ts): a job matches tutors whose
    // OWN set of Job Types CONTAINS the job's title. Stored as job_types[], the
    // title text (migration 77). An EMPTY tutor set is "no filter" — they are a
    // candidate for any job (owner item 4) — so the buckets are decided in JS by
    // matchVisibility rather than by a `.contains()` that would drop empties.
    const jobTypeVal = input.teachingMode || 'Home Tutor'

    // tutor_directory, not tutor_profiles: only tutors the platform is actually
    // showing to parents. Telling a suspended or unlisted tutor about work they
    // cannot be found for is noise. Fetch the subject-matched candidates (already
    // a bounded set) with their job_types + city, then bucket by matchVisibility.
    const { data: candidates } = await admin
      .from('tutor_directory')
      .select('id, city, job_types, gender')
      .in('id', tutorIds)
      .limit(200)
    let cands = (candidates ?? []) as { id: string; city: string | null; job_types: string[] | null; gender: string | null }[]

    // PR85 Part C: never notify (or later email) a tutor about a tuition whose
    // gender preference they do not match. An unset tutor gender is not a
    // mismatch (same rule as apply).
    if (input.genderPreference) {
      cands = cands.filter((c) => !genderApplyBlocked(input.genderPreference as string, c.gender))
    }

    // Same city (or unknown city) AND the tutor offers this title or offers none.
    const sameCityIds = new Set(
      cands
        .filter((c) => c.city === input.city)
        .filter((c) => matchVisibility(jobTypeVal, input.city, c.job_types, input.city) !== 'exclude')
        .map((c) => c.id)
        .slice(0, 50),
    )

    // Cross-city tutors are a match ONLY for an ONLINE job, and only online
    // tutors (city-agnostic — matchVisibility returns 'online'). An empty-set
    // tutor is included as "no filter". A home/school post never fans out beyond
    // its own city. Capped hard — a popular subject taught online must not turn
    // one post into a nationwide mailing.
    let crossCityIds: string[] = []
    if (isOnlineType(jobTypeVal)) {
      crossCityIds = cands
        .filter((c) => matchVisibility(jobTypeVal, input.city, c.job_types, c.city) === 'online')
        .map((c) => c.id)
        .filter((id) => !sameCityIds.has(id))
        .slice(0, 30)
    }

    const subjectName = await subjectLabelFor(admin, input.masterIds[0])
    const where = placeLabel(input.area, input.city) || input.city
    // The tuition's own page. This used to be `/browse/tuitions?job=<id>` -- a
    // query parameter nothing on that page reads, so the tutor landed on the
    // unfiltered board and had to find the job the notification was about.
    const href = tuitionPath({ public_slug: publicSlug, city: input.city, id: jobId })

    for (const id of sameCityIds) {
      await notify({
        userId: id,
        kind: 'job_matched',
        title: `New ${subjectName} job in ${where}`,
        body: `New ${subjectName} job in ${where} — Verified tutors can apply.`,
        href,
      })
    }

    for (const id of crossCityIds) {
      await notify({
        userId: id,
        kind: 'job_matched',
        title: `New ${subjectName} job in ${where}`,
        body: `New ${subjectName} job in ${where}, teachable online — Verified tutors can apply.`,
        href,
        meta: { online_suitable: true },
      })
    }

    // On top of the in-app notification, email Premium/Featured tutors (PR54 §C).
    // Best-effort inside its own module; wrapped again here so it can never fail
    // the post even if the import path throws.
    await sendMatchEmails(
      {
        jobId,
        subject: subjectName,
        city: input.city,
        area: input.area ?? null,
        // teaching_mode stores the Job Type label verbatim (migration 77).
        mode: input.teachingMode ?? null,
        href,
      },
      [...sameCityIds, ...crossCityIds],
    )
  } catch {
    // See above: never fail a job post over a notification.
  }
}

/** Human name for a taxonomy_master row, for notification copy. */
async function subjectLabelFor(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  masterId: number,
): Promise<string> {
  const { data: m } = await admin
    .from('taxonomy_master')
    .select('subject_slug, level_slug')
    .eq('id', masterId)
    .maybeSingle()
  if (!m) return 'tuition'
  if (m.subject_slug) {
    const { data: s } = await admin
      .from('taxonomy_subjects')
      .select('name')
      .eq('slug', m.subject_slug)
      .maybeSingle()
    if (s?.name) return s.name as string
  }
  const { data: l } = await admin
    .from('taxonomy_levels')
    .select('name')
    .eq('slug', m.level_slug)
    .maybeSingle()
  return (l?.name as string) ?? 'tuition'
}
