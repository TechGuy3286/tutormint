// lib/applications.ts
//
// Applying to a tuition, withdrawing, and the parent's shortlist / reject.
//
// The gates on applying, all checked server-side and in this order so the
// cheapest refusals happen first:
//
//   1. the tutor is LISTED (one-time fee paid + verified, not suspended) -- an
//      unlisted tutor applying would put a profile in front of a parent that the
//      directory has decided is not ready to be seen
//   2. the pair is not blocked
//   3. the job's gender preference, if any, matches the tutor's gender (an
//      unset tutor gender is never blocked; a plain message, not an upgrade)
//   4. the job is still open
//   5. they have not already applied (a unique index backs this up)
//   6. quota: Basic 10 one time; Premium 100 / Featured "Unlimited" (300 real cap) per paid plan (PR-46)
//
// Quota is spent only after the row exists, and withdrawal never refunds it
// (the owner's rule) -- the application still cost a slot, which is what stops
// apply-everything-then-withdraw.

import { createClient } from '@/lib/supabase/server'
import { DOCS_PAUSED_HREF, PAUSED_TEXT } from '@/lib/docPeriodCore'
import { createAdminClient } from '@/lib/supabase/admin'
import { getEntitlements } from '@/lib/entitlements'
import { checkQuota, consumeQuota } from '@/lib/quota'
import { spendTuitionPool, poolExhaustedFail } from '@/lib/pool'
import { logActivity } from '@/lib/activityLog'
import { buildGate, buildDocRejectedGate, type Gate } from '@/lib/gate'
import { REUPLOAD_HREF } from '@/lib/badgeRule'
import { genderApplyBlocked, genderPrefSentence } from '@/lib/genderPref'
import { needsOnboarding } from '@/lib/onboardingGate'
import { notify } from '@/lib/notifications'
import { deliverEmail } from '@/lib/notify'
import { formatName } from '@/lib/formatName'
import { detectAbuse } from '@/lib/abuse/filter'
import { flagIfAbusive } from '@/lib/abuse/flag'
import { WITHHELD_CONTENT_LINE } from '@/lib/abuse/warnings'
import { tidyTitle } from '@/lib/cleanTitle'

type Fail = { ok: false; status: number; error: string; upgrade?: string; gate?: Gate; completeProfile?: boolean }

export async function applyToJob(params: {
  tutorId: string
  jobId: string
  message?: string | null
}): Promise<{ ok: true; applicationId: string } | Fail> {
  const supabase = await createClient()

  const { data: job } = await supabase
    .from('jobs')
    .select('id, parent_id, status, title, job_tx_id, under_review, gender_preference')
    .eq('id', params.jobId)
    .maybeSingle()

  if (!job) return { ok: false, status: 404, error: 'Job not found.' }
  if (job.status !== 'open') {
    return { ok: false, status: 400, error: 'This job is no longer accepting applications.' }
  }
  // Under review: applications are paused while a report is checked. NO gate is
  // attached — this is not an upgrade opportunity, so the button shows the plain
  // message rather than the upgrade sheet (owner, Sunday 6 Sep).
  if (job.under_review) {
    return { ok: false, status: 403, error: 'This job is under review and is not accepting applications right now.' }
  }

  // 0. A parent pressing Apply is not an edge case worth a tutor-shaped
  //    error. Told plainly what happened rather than "complete your profile".
  const ent = await getEntitlements(params.tutorId)
  if (ent.audience !== 'tutor') {
    return { ok: false, status: 403, error: 'Only tutor accounts can apply for tuitions.' }
  }

  // 0b. Suspension is checked BEFORE the listing check, because a suspended
  //     tutor is also unlisted -- and being told to "complete your profile" when
  //     it is already at 100% sends someone to fix a thing that is not broken.
  if (ent.suspended) {
    return {
      ok: false,
      status: 403,
      error: ent.docsLocked ? PAUSED_TEXT : 'Your account is suspended, so you cannot apply for jobs. Contact support.',
      upgrade: ent.docsLocked ? DOCS_PAUSED_HREF : '/support',
      gate: await buildGate('suspended', ent),
    }
  }

  // 0c. FINISHED PROFILE (PR85 Part D). Browsing tuitions is open to everyone;
  //     applying needs a completed profile (onboarding complete per the flow's
  //     own rule). A plain refusal with completeProfile:true — the client routes
  //     to the next onboarding step and returns to this tuition.
  if (await needsOnboarding(params.tutorId)) {
    return {
      ok: false,
      status: 403,
      error: 'Complete your profile first to apply.',
      completeProfile: true,
    }
  }

  // 0d. REJECTED DOCUMENT (PR106-H4 §2). A paid tutor whose CNIC/photo/selfie was
  //     rejected is blocked from new activity until they re-upload and staff
  //     approve. Checked before the verify/quota gates so the member gets the
  //     "upload a correct {document}" screen, not an upgrade sheet.
  if (ent.audience === 'tutor' && ent.docRejected && ent.rejectedDoc) {
    return {
      ok: false,
      status: 403,
      error: `Please upload a correct ${ent.rejectedDoc.label} to continue.`,
      gate: buildDocRejectedGate(ent.rejectedDoc, ent.reuploadHref ?? REUPLOAD_HREF),
    }
  }

  const admin = createAdminClient()

  // 1. VERIFIED? Applying is gated on the one-time verification fee (PR16 §1.2),
  //    not on visibility — an unverified tutor is already visible in browse, but
  //    cannot apply until they verify. The gate is the CNIC + verify modal; no
  //    price wording (that lives on the payment page).
  if (ent.audience === 'tutor' && !ent.verified) {
    // PR-42: the verify funnel's first step (Insights → Verify sheet).
    await logActivity({ userId: params.tutorId, event: 'verify_sheet_tap', targetId: params.jobId, meta: { intent: 'apply' } }).catch(() => {})
    return {
      ok: false,
      status: 403,
      error: 'Verify your account to apply for tuitions.',
      gate: await buildGate('tutor_verify', ent),
    }
  }

  // 1b. The note to the parent (owner, 11 Nov 2026): a banned word is never
  //     delivered. The application is refused before any quota is spent, the
  //     note is flagged (withheld), and the tutor sees the plain line.
  const note = params.message?.trim() ?? ''
  if (note && detectAbuse(note).length > 0) {
    try {
      await flagIfAbusive({ source: 'message', subjectId: params.tutorId, content: note, context: { jobId: params.jobId, field: 'application_message' }, withheld: true })
    } catch {
      /* withheld whatever the flag write does */
    }
    return { ok: false, status: 400, error: WITHHELD_CONTENT_LINE }
  }

  // 2. Blocked either way?
  if (admin) {
    const { data: blocked } = await admin.rpc('is_blocked_pair', {
      a: params.tutorId,
      b: job.parent_id as string,
    })
    if (blocked) {
      return {
        ok: false,
        status: 403,
        error: 'You cannot apply to this job.',
        gate: await buildGate('blocked', ent),
      }
    }
  }

  // 3. Gender preference (owner, 11 Sep 2026). The job stays visible to everyone;
  //    only Apply is gated, and to a MATCHING tutor. A tutor who has not set their
  //    gender is never blocked (unset = no check, not a mismatch). NO gate — this
  //    is a plain refusal with the preference sentence, not an upgrade sheet; the
  //    UI offers similar tuitions so it is not a dead end.
  if (admin && job.gender_preference) {
    const { data: me } = await admin
      .from('tutor_profiles')
      .select('gender')
      .eq('id', params.tutorId)
      .maybeSingle()
    if (genderApplyBlocked(job.gender_preference as string, me?.gender as string | null)) {
      return {
        ok: false,
        status: 403,
        error: genderPrefSentence(job.gender_preference as string) ?? 'This tuition has a tutor gender preference you do not match.',
      }
    }
  }

  // 4. Already applied? Checked before quota so a repeat press does not cost
  //    an application.
  const { data: already } = await supabase
    .from('applications')
    .select('id, withdrawn_at')
    .eq('job_id', job.id)
    .eq('tutor_id', params.tutorId)
    .maybeSingle()

  if (already) {
    return {
      ok: false,
      status: 409,
      error: already.withdrawn_at
        ? 'You withdrew from this job and cannot apply again.'
        : 'You have already applied for this job.',
    }
  }

  // 5. Shared pool (PR91 Part B). Applying spends ONE pool unit — Basic 10,
  //    Premium 100, Featured 300 (shown "Unlimited") — drawn from the SAME
  //    allowance as viewing a number. If this tutor has ALREADY viewed this
  //    tuition's number (a per-tuition access row) or applied before, applying is
  //    free. The spend and the cap check are atomic (spend_tuition_pool), so a
  //    concurrent apply+view can never overspend. Pool empty → the next-plan
  //    offer (Basic → Premium, Premium → Featured, Featured just waits).
  const spend = await spendTuitionPool(params.tutorId, job.id, ent.quota, ent.quotaPeriod)
  if (!spend.ok && spend.reason === 'exhausted') {
    const fail = await poolExhaustedFail(ent, params.tutorId)
    return { ok: false, status: fail.status, error: fail.error, upgrade: fail.upgrade, gate: fail.gate }
  }
  // Pre-migration (the pool function is not there yet): fall back to the old
  // check→insert→consume path so applying still works during the deploy window.
  const poolUnavailable = !spend.ok
  if (poolUnavailable) {
    const quota = checkQuota(ent, 'job_application')
    if (!quota.ok) {
      if (quota.reason === 'no_plan') return { ...quota, gate: await buildGate('tutor_verify', ent) }
      const fail = await poolExhaustedFail(ent, params.tutorId)
      return { ...quota, gate: fail.gate }
    }
  }

  const { data: created, error } = await supabase
    .from('applications')
    .insert({
      job_id: job.id,
      tutor_id: params.tutorId,
      message: params.message?.trim() || null,
      status: 'applied',
    })
    .select('id')
    .single()

  if (error) return { ok: false, status: 400, error: error.message }

  // The pool RPC already recorded the spend (and the access row); only the
  // fallback path needs to count here.
  if (poolUnavailable) await consumeQuota(params.tutorId, 'job_application', ent.quotaPeriod)

  await notify({
    userId: job.parent_id as string,
    kind: 'application_received',
    title: 'New application',
    body: `A tutor applied for "${tidyTitle(job.title)}".`,
    href: `/parent/dashboard/job/${job.job_tx_id ?? job.id}`,
  })

  await logActivity({
    userId: params.tutorId,
    event: 'application_submitted',
    targetType: 'application',
    targetId: created.id as string,
    meta: { jobId: job.id },
  })

  return { ok: true, applicationId: created.id as string }
}

export async function withdrawApplication(
  tutorId: string,
  applicationId: string,
): Promise<{ ok: true } | Fail> {
  const supabase = await createClient()

  const { data: application } = await supabase
    .from('applications')
    .select('id, tutor_id, job_id, status, withdrawn_at')
    .eq('id', applicationId)
    .maybeSingle()

  if (!application || application.tutor_id !== tutorId) {
    return { ok: false, status: 404, error: 'Application not found.' }
  }
  if (application.withdrawn_at) return { ok: true }
  if (application.status === 'hired') {
    return {
      ok: false,
      status: 400,
      error: 'You have been hired for this job. Message the parent to discuss.',
    }
  }

  const { error } = await supabase
    .from('applications')
    .update({ withdrawn_at: new Date().toISOString() })
    .eq('id', applicationId)

  if (error) return { ok: false, status: 400, error: error.message }

  const admin = createAdminClient()
  if (admin) {
    const { data: job } = await admin
      .from('jobs')
      .select('parent_id, title, job_tx_id, id')
      .eq('id', application.job_id as string)
      .maybeSingle()

    if (job) {
      await notify({
        userId: job.parent_id as string,
        kind: 'application_withdrawn',
        title: 'An applicant withdrew',
        body: tidyTitle(job.title as string),
        href: `/parent/dashboard/job/${job.job_tx_id ?? job.id}`,
      })
    }
  }

  // No quota refund: the slot was spent when the application was made.
  await logActivity({
    userId: tutorId,
    event: 'application_withdrawn',
    targetType: 'application',
    targetId: applicationId,
    meta: { jobId: application.job_id, quotaRefunded: false },
  })

  return { ok: true }
}

/** Parent-side shortlist / reject. Hiring is deliberately NOT here. */
export async function setApplicationStatus(params: {
  parentId: string
  applicationId: string
  status: 'shortlisted' | 'rejected' | 'applied'
}): Promise<{ ok: true } | Fail> {
  const supabase = await createClient()

  const { data: application } = await supabase
    .from('applications')
    .select('id, job_id, tutor_id, status, withdrawn_at')
    .eq('id', params.applicationId)
    .maybeSingle()

  if (!application) return { ok: false, status: 404, error: 'Application not found.' }

  const { data: job } = await supabase
    .from('jobs')
    .select('id, parent_id, title, job_tx_id, ref_id')
    .eq('id', application.job_id as string)
    .maybeSingle()

  if (!job || job.parent_id !== params.parentId) {
    return { ok: false, status: 404, error: 'Application not found.' }
  }
  if (application.status === 'hired') {
    return { ok: false, status: 400, error: 'This tutor is already hired.' }
  }

  const { error } = await supabase
    .from('applications')
    .update({ status: params.status, status_changed_at: new Date().toISOString() })
    .eq('id', params.applicationId)

  if (error) return { ok: false, status: 400, error: error.message }

  if (params.status === 'shortlisted') {
    // Email only for the good news. A rejection email is a notification
    // somebody did not ask for about a thing that did not happen; the in-app
    // one below is enough, and adding an inbox item for every "no" is how a
    // platform trains people to ignore its email.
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
        outcome: 'shortlisted',
        jobTitle: tidyTitle(job.title as string),
        ref: (job.ref_id as string) ?? null,
        href: '/tutor/dashboard/applications',
      },
    )
  }

  if (params.status === 'shortlisted' || params.status === 'rejected') {
    await notify({
      userId: application.tutor_id as string,
      kind: params.status === 'shortlisted' ? 'application_shortlisted' : 'application_rejected',
      title:
        params.status === 'shortlisted'
          ? 'You have been shortlisted'
          : 'An application was not taken forward',
      body: tidyTitle(job.title as string),
      // The tutor's own applications, not the open board. This card used to
      // land on /tutor/dashboard/jobs -- a list of every open tuition, which
      // says nothing about the one they were just shortlisted for and does not
      // even contain it once it closes. The decision lives on their
      // applications list, and so does the next thing they can do about it.
      href: '/tutor/dashboard/applications',
    })
  }

  return { ok: true }
}
