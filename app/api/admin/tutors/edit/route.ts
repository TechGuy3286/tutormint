import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { refuseErasedMember } from '@/lib/erasedGuard'
import { checkAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'
import { refuseOwnerTarget, refuseUnlessOwnerModeration } from '@/lib/ownerGuard'
import { cnicNumberDecision } from '@/lib/adminDocUploadCore'
import { cnicApprovedMarker } from '@/lib/docLocks'
import { logAdminAction } from '@/lib/auditLog'
import { logActivity } from '@/lib/activityLog'
import { recomputeCompletion } from '@/lib/completion'
import { ensureTutorSlug } from '@/lib/tutorSlug'
import { refreshMainSubjectSoon } from '@/lib/mainSubject'
import { activatePausedIfListed } from '@/lib/payments/goLive'
import { numberSavedElsewhere, NUMBER_TAKEN_MESSAGE } from '@/lib/phoneAccount'
import { normalisePkMobile, formatPkMobile, syntheticEmail, isSyntheticEmail } from '@/lib/phone'
import { isValidCnic, formatCnic, CNIC_FORMAT_HINT } from '@/lib/cnic'
import { recordFieldChanges, maskCnicHistory, type Step1Field } from '@/lib/fieldHistory'
import { unknownNewMasterIds } from '@/lib/masterSubjectCheck'
import { subjectLimitRefusal } from '@/lib/subjectLimit'
import { NOT_A_MASTER_SUBJECT } from '@/lib/subjectDisplay'
import { TUTOR_SUBJECT_CAP, TOO_MANY_SUBJECTS } from '@/lib/tutorSubjectCap'
import { doNotUseRefusal } from '@/lib/contactWithdraw'
import { TAGLINE_MAX, BIO_MAX } from '@/lib/ai/taglineBrief'
import { detectAbuse } from '@/lib/abuse/filter'
import { syncDocPeriod } from '@/lib/docPeriod'

// PR83 (Part B) — staff edits of a tutor's step-1 TEXT/SET fields from
// /admin/tutors/[id]: mobile, CNIC number, subjects, city, areas. Images
// (CNIC front/back, profile picture, selfie) go through the sibling /media
// route. admin/operations only (SCREEN_ACCESS.tutorEdit).
//
// Every write goes through the SERVICE ROLE — which bypasses the PR72 member
// field-locks; those locks stay exactly as they are for members. Every action
// records a change-history row (best-effort), an admin_audit_log row and a
// member-timeline row, and requires a reason (the spec). A CNIC number is
// stored on the tutor as usual but recorded in history showing only the last 4.

export const runtime = 'nodejs'

type Body = {
  action?: string
  tutorId?: string
  reason?: string
  mobile?: string
  cnicNumber?: string
  subjectMasterIds?: number[]
  city?: string
  areas?: string[]
  areasByCity?: Record<string, string[]>
  headline?: string
  bio?: string
}

export async function POST(request: Request) {
  const gate = await checkAdminRole(...SCREEN_ACCESS.tutorEdit)
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status })

  const admin = createAdminClient()
  if (!admin) return NextResponse.json({ error: 'Server is not configured.' }, { status: 503 })

  let body: Body
  try {
    body = (await request.json()) as Body
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  }

  const action = body.action
  const tutorId = body.tutorId
  const reason = (body.reason ?? '').trim()

  if (!tutorId) return NextResponse.json({ error: 'Missing tutor.' }, { status: 400 })
  // PR-23: an erased member's page is read-only.
  const erasedRefusal = await refuseErasedMember(tutorId)
  if (erasedRefusal) return erasedRefusal
  const ownerRefusal = await refuseOwnerTarget(gate.actor, tutorId, "edit the Owner account")
  if (ownerRefusal) return ownerRefusal
  if (reason.length < 3) {
    return NextResponse.json({ error: 'A reason is required (at least 3 characters).' }, { status: 400 })
  }

  // The target must be a tutor.
  const { data: prof } = await admin
    .from('profiles')
    .select('role, email, phone_number, cnic_number')
    .eq('id', tutorId)
    .maybeSingle()
  if (!prof || prof.role !== 'tutor') {
    return NextResponse.json({ error: 'Not a tutor account.' }, { status: 404 })
  }

  const actorEmail = gate.actor.email
  const audit = (field: Step1Field, detail: Record<string, unknown> = {}) =>
    logAdminAction({
      actorId: gate.actor.id,
      actorRole: gate.actor.adminRole,
      actorEmail,
      action: 'tutor.edit',
      targetType: 'tutor_profile',
      targetId: tutorId,
      detail: { field, reason, ...detail },
    })
  const timeline = (field: Step1Field) =>
    logActivity({ userId: tutorId, event: 'profile_updated', targetType: 'tutor_profile', targetId: tutorId, meta: { field, by: 'staff' } })

  // ---------------------------------------------------------------- mobile ---
  if (action === 'set-mobile') {
    // Changing a member's mobile is the Owner's alone (owner, 15 Nov 2026).
    const refused = await refuseUnlessOwnerModeration(gate.actor, "change a tutor's mobile number", tutorId)
    if (refused) return refused
    const newMobile = normalisePkMobile(body.mobile ?? '')
    if (!newMobile) return NextResponse.json({ error: 'Enter a valid Pakistani mobile number.' }, { status: 400 })
    {
      const listed = await doNotUseRefusal([newMobile])
      if (listed) return NextResponse.json({ error: listed }, { status: 400 })
    }
    if (await numberSavedElsewhere(admin, newMobile, tutorId)) {
      return NextResponse.json({ error: NUMBER_TAKEN_MESSAGE }, { status: 409 })
    }
    const oldMobile = (prof.phone_number as string | null) ?? null
    // Move a synthetic (mobile-first) login address with the number.
    if (isSyntheticEmail(prof.email as string)) {
      const wanted = syntheticEmail(newMobile)
      if (wanted !== prof.email) {
        await admin.auth.admin.updateUserById(tutorId, { email: wanted, email_confirm: true })
      }
    }
    const { error } = await admin
      .from('profiles')
      .update({
        phone_number: newMobile,
        ...(isSyntheticEmail(prof.email as string) ? { email: syntheticEmail(newMobile) } : {}),
        // A staff edit vouches for the number — it stays a verified, usable
        // number (distinguishable as 'admin' from a real OTP verify).
        phone_verified_at: new Date().toISOString(),
        phone_verified: true,
        phone_verified_via: 'admin',
        phone_gate_required: false,
      })
      .eq('id', tutorId)
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    // Any outstanding code for this account is now moot.
    await admin.from('phone_otps').update({ consumed_at: new Date().toISOString() }).eq('user_id', tutorId).is('consumed_at', null)
    await activatePausedIfListed(tutorId)
    await recordFieldChanges([{ tutorId, field: 'mobile', oldValue: oldMobile ? formatPkMobile(oldMobile) : null, newValue: formatPkMobile(newMobile), changedBy: gate.actor.id, changedByRole: 'staff', changedByEmail: actorEmail, reason }])
    await audit('mobile')
    await timeline('mobile')
    return NextResponse.json({ ok: true })
  }

  // ----------------------------------------------------------- cnic number ---
  if (action === 'set-cnic-number') {
    // Editing a member's CNIC number is the Owner's alone (owner, 15 Nov 2026).
    const refusedNumber = await refuseUnlessOwnerModeration(gate.actor, "edit a tutor's CNIC number", tutorId)
    if (refusedNumber) return refusedNumber
    // (owner, 19 Oct 2026; lib/adminDocUploadCore cnicNumberDecision) A masked
    // or empty value never overwrites the stored number — it is kept as it is.
    // The Owner may always save a real number; another staff role only while
    // the CNIC is not approved (the number then waits with the CNIC for the
    // Owner). Every refusal is a 4xx with a plain message.
    const { data: cnicRow } = await admin
      .from('profiles')
      .select('cnic_verified_at, verification_state')
      .eq('id', tutorId)
      .maybeSingle()
    const numberDecision = cnicNumberDecision({
      input: body.cnicNumber,
      isOwner: gate.actor.adminRole === 'owner',
      cnicApproved: cnicApprovedMarker(cnicRow ?? {}),
    })
    if (numberDecision.action === 'keep') return NextResponse.json({ ok: true, kept: true })
    if (numberDecision.action === 'refuse') {
      return NextResponse.json({ error: numberDecision.error }, { status: numberDecision.status })
    }
    const raw = body.cnicNumber ?? ''
    if (!isValidCnic(raw)) return NextResponse.json({ error: CNIC_FORMAT_HINT }, { status: 400 })
    const oldCnic = (prof.cnic_number as string | null) ?? null
    const formatted = formatCnic(raw)
    // Saving the same number again changes nothing and is not logged again.
    if (oldCnic && formatCnic(oldCnic) === formatted) return NextResponse.json({ ok: true, kept: true })
    const { error } = await admin.from('profiles').update({ cnic_number: formatted }).eq('id', tutorId)
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    await recordFieldChanges([{ tutorId, field: 'cnic_number', oldValue: maskCnicHistory(oldCnic), newValue: maskCnicHistory(formatted), changedBy: gate.actor.id, changedByRole: 'staff', changedByEmail: actorEmail, reason }])
    await audit('cnic_number')
    await timeline('cnic_number')
    // PR-42: the number may be the last of the three — a paused account unlocks.
    await syncDocPeriod(tutorId)
    return NextResponse.json({ ok: true })
  }

  // -------------------------------------------------------------- subjects ---
  if (action === 'set-subjects') {
    const ids = Array.from(new Set((body.subjectMasterIds ?? []).filter((n) => Number.isInteger(n) && n > 0)))
    if (ids.length === 0) return NextResponse.json({ error: 'Choose at least one subject.' }, { status: 400 })
    // The same cap the tutor's own onboarding and Settings use (lib/tutorSubjectCap).
    if (ids.length > TUTOR_SUBJECT_CAP) return NextResponse.json({ error: TOO_MANY_SUBJECTS }, { status: 400 })
    // Master-list subjects only (owner, 17 Oct 2026).
    const { data: oldRows } = await admin.from('tutor_subjects').select('master_id').eq('tutor_id', tutorId)
    const oldIds = (oldRows ?? []).map((r) => r.master_id as number).sort((a, b) => a - b)
    // Only NEWLY ADDED non-list values are refused; saved ones are kept (owner, 19 Oct 2026).
    if ((await unknownNewMasterIds(admin, ids, oldIds)).length > 0) return NextResponse.json({ error: NOT_A_MASTER_SUBJECT }, { status: 400 })
    // At most 15 distinct subjects (owner, 21 Oct 2026) — the same rule as the tutor's own save.
    const limit = await subjectLimitRefusal(admin, ids, oldIds)
    if (limit) return NextResponse.json({ error: limit }, { status: 400 })
    const del = await admin.from('tutor_subjects').delete().eq('tutor_id', tutorId)
    if (del.error) return NextResponse.json({ error: del.error.message }, { status: 400 })
    const ins = await admin.from('tutor_subjects').insert(ids.map((master_id) => ({ tutor_id: tutorId, master_id })))
    if (ins.error) return NextResponse.json({ error: ins.error.message }, { status: 400 })
    await recordFieldChanges([{ tutorId, field: 'subjects', oldValue: oldIds.join(','), newValue: [...ids].sort((a, b) => a - b).join(','), changedBy: gate.actor.id, changedByRole: 'staff', changedByEmail: actorEmail, reason }])
    await audit('subjects', { count: ids.length })
    await timeline('subjects')
    await recomputeCompletion(tutorId)
    return NextResponse.json({ ok: true })
  }

  // ------------------------------------------------------------------ city ---
  if (action === 'set-city') {
    const city = (body.city ?? '').trim()
    if (!city) return NextResponse.json({ error: 'Enter a city.' }, { status: 400 })
    const { data: tp } = await admin.from('tutor_profiles').select('city').eq('id', tutorId).maybeSingle()
    const oldCity = (tp?.city as string | null) ?? null
    const upd = await admin.from('tutor_profiles').update({ city }).eq('id', tutorId)
    if (upd.error) return NextResponse.json({ error: upd.error.message }, { status: 400 })
    // Mirror onto profiles.city (the member save does the same).
    await admin.from('profiles').update({ city }).eq('id', tutorId)
    await recordFieldChanges([{ tutorId, field: 'city', oldValue: oldCity, newValue: city, changedBy: gate.actor.id, changedByRole: 'staff', changedByEmail: actorEmail, reason }])
    await audit('city')
    await timeline('city')
    // A city change can move an unlisted tutor's slug; the DB trigger fires the
    // refresh and slug_history captures the old URL for the permanent redirect.
    await refreshMainSubjectSoon(tutorId) // PR-24: before the address helper reads it
    await ensureTutorSlug(tutorId)
    await recomputeCompletion(tutorId)
    return NextResponse.json({ ok: true })
  }

  // ------------------------------------------------- tagline & about (Part F) ---
  // Staff edit the tutor's tagline and About (owner, 2 Nov 2026): reason
  // required, change history + Audit + timeline, the public profile rebuilt
  // (logActivity / logAdminAction revalidate it).
  if (action === 'set-about') {
    const headline = (body.headline ?? '').trim()
    const bio = (body.bio ?? '').trim()
    if (!headline || !bio) return NextResponse.json({ error: 'Write a tagline and an About.' }, { status: 400 })
    if (headline.length > TAGLINE_MAX || bio.length > BIO_MAX) {
      return NextResponse.json({ error: `Keep the tagline under ${TAGLINE_MAX} characters and About under ${BIO_MAX}.` }, { status: 400 })
    }
    if (detectAbuse(headline).length || detectAbuse(bio).length) {
      return NextResponse.json({ error: 'That text breaks the content rules. Please change it.' }, { status: 400 })
    }
    const { data: tp } = await admin.from('tutor_profiles').select('headline, bio').eq('id', tutorId).maybeSingle()
    const oldH = (tp?.headline as string | null) ?? null
    const oldB = (tp?.bio as string | null) ?? null
    if (oldH === headline && oldB === bio) return NextResponse.json({ ok: true, unchanged: true })
    const upd = await admin.from('tutor_profiles').update({ headline, bio }).eq('id', tutorId)
    if (upd.error) return NextResponse.json({ error: upd.error.message }, { status: 400 })
    const changes = [
      ...(oldH !== headline ? [{ field: 'headline' as const, oldValue: oldH, newValue: headline }] : []),
      ...(oldB !== bio ? [{ field: 'bio' as const, oldValue: oldB, newValue: bio }] : []),
    ]
    await recordFieldChanges(changes.map((c) => ({ tutorId, ...c, changedBy: gate.actor.id, changedByRole: 'staff' as const, changedByEmail: actorEmail, reason })))
    for (const c of changes) {
      await audit(c.field)
      await timeline(c.field)
    }
    await recomputeCompletion(tutorId)
    return NextResponse.json({ ok: true })
  }

  // ----------------------------------------------------------------- areas ---
  if (action === 'set-areas') {
    const { data: tp } = await admin.from('tutor_profiles').select('city').eq('id', tutorId).maybeSingle()
    const mainCity = ((tp?.city as string | null) ?? '').trim()

    // PR85: up to 2 cities each with areas (areasByCity) supersedes the single
    // `areas` list (all in the main city).
    let rows: { city: string; area: string }[]
    if (body.areasByCity && typeof body.areasByCity === 'object') {
      rows = []
      const seen = new Set<string>()
      for (const [rawCity, rawAreas] of Object.entries(body.areasByCity).slice(0, 2)) {
        const c = (rawCity ?? '').trim()
        if (!c || !Array.isArray(rawAreas)) continue
        for (const a of rawAreas as string[]) {
          const area = (typeof a === 'string' ? a : '').trim()
          if (!area) continue
          const k = `${c.toLowerCase()}|${area.toLowerCase()}`
          if (seen.has(k)) continue
          seen.add(k)
          rows.push({ city: c, area })
        }
      }
    } else {
      const areas = Array.from(new Set((body.areas ?? []).map((a) => (a ?? '').trim()).filter(Boolean)))
      rows = areas.map((area) => ({ city: mainCity, area }))
    }
    if (rows.length === 0) return NextResponse.json({ error: 'Add at least one area.' }, { status: 400 })

    const { data: oldRows } = await admin.from('tutor_areas').select('city, area').eq('tutor_id', tutorId)
    const oldAreas = (oldRows ?? []).map((r) => `${(r.city as string) ?? ''}: ${r.area as string}`).sort()
    // tutor_profiles.area follows the main city's first area.
    const mainFirst = rows.find((r) => r.city.toLowerCase() === mainCity.toLowerCase())?.area ?? rows[0].area
    const updOne = await admin.from('tutor_profiles').update({ area: mainFirst }).eq('id', tutorId)
    if (updOne.error) return NextResponse.json({ error: updOne.error.message }, { status: 400 })
    const del = await admin.from('tutor_areas').delete().eq('tutor_id', tutorId)
    if (del.error && del.error.code !== '42P01') return NextResponse.json({ error: del.error.message }, { status: 400 })
    const ins = await admin.from('tutor_areas').insert(rows.map((r) => ({ tutor_id: tutorId, city: r.city, area: r.area })))
    if (ins.error && ins.error.code !== '42P01') return NextResponse.json({ error: ins.error.message }, { status: 400 })
    await recordFieldChanges([{ tutorId, field: 'areas', oldValue: oldAreas.join(', '), newValue: rows.map((r) => `${r.city}: ${r.area}`).sort().join(', '), changedBy: gate.actor.id, changedByRole: 'staff', changedByEmail: actorEmail, reason }])
    await audit('areas', { count: rows.length })
    await timeline('areas')
    await recomputeCompletion(tutorId)
    return NextResponse.json({ ok: true })
  }

  return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
}
