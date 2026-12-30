/**
 * scripts/report-pr43-verified.ts — READ-ONLY (PR-43 Part D). Earlier sign-ups
 * (before 1 Jan 2027 PKT) who paid the Verification Fee: how many show "Paid,
 * not verified", why, and how many of them gave a CNIC number. COUNTS ONLY —
 * never a name, number, id or CNIC. Writes nothing (computeOnboardingState is
 * the dry-run half: it works the flag out without storing it).
 *   npx tsx --conditions=react-server --env-file=.env.local scripts/report-pr43-verified.ts
 */
import { createClient } from '@supabase/supabase-js'
// @ts-expect-error pg ships no bundled types
import pg from 'pg'

import { pageAll, pageAllIn } from '../lib/pageAll'
import { tutorVerifiedBadgeOk, notVerifiedReason, type TutorDocs, type DocStatusValue } from '../lib/badgeRule'
import { deriveCnicStatus } from '../lib/cnicStatus'
import { isDocPeriodCohort } from '../lib/docPeriodCore'
import { computeOnboardingState } from '../lib/onboardingState'
import { loadOnboardingSplit } from '../lib/onboardingSettings'
import { SWITCH_KEYS } from '../lib/onboardingSettingsCore'

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

const st = (v: unknown): DocStatusValue => {
  const s = String(v ?? '').toLowerCase()
  return s === 'approved' || s === 'rejected' || s === 'pending' || s === 'submitted' ? (s as DocStatusValue) : 'none'
}
const blank = (v: unknown) => !(typeof v === 'string' && v.trim())

async function main() {
  const split = await loadOnboardingSplit()
  console.log('Owner split (Before fee):', SWITCH_KEYS.filter((k) => split[k] === 'before').join(', ') || '(none)')

  const paid = await pageAll((f, t) =>
    admin.from('tutor_profiles').select('id, verified_fee_paid_at').not('verified_fee_paid_at', 'is', null).order('id').range(f, t),
  )
  const ids = paid.map((r) => r.id as string)
  const profiles = await pageAllIn(ids, (part, f, t) =>
    admin
      .from('profiles')
      .select('id, created_at, role, is_seed, is_team_account, is_test_name, hidden_from_public, verification_state, cnic_verified_at, cnic_number, cnic_image_path, verification_rejection_reason, profile_pic_status, profile_pic_reason, avatar_url, selfie_status')
      .in('id', part)
      .order('id')
      .range(f, t),
  )
  const old = profiles.filter((p) => p.role === 'tutor' && !p.is_seed && !p.is_team_account && !p.is_test_name && !isDocPeriodCohort(p.created_at as string))
  const oldIds = old.map((p) => p.id as string)
  const stored = await pageAllIn(oldIds, (part, f, t) =>
    admin.from('tutor_onboarding_state').select('tutor_id, before_fee_done').in('tutor_id', part).order('tutor_id').range(f, t),
  )
  const storedDone = new Set(stored.filter((r) => r.before_fee_done).map((r) => r.tutor_id as string))
  const fresh = await computeOnboardingState(oldIds, split)
  const freshDone = new Set(fresh.writes.filter((w) => w.before_fee_done).map((w) => w.tutor_id as string))

  const docsOf = (p: Record<string, unknown>): TutorDocs => {
    const cnicApproved = deriveCnicStatus(p as never) === 'approved'
    return {
      cnic: { present: !blank(p.cnic_image_path), rawStatus: cnicApproved ? 'approved' : st(p.verification_state), reasonPresent: !cnicApproved && !blank(p.verification_rejection_reason) },
      photo: { present: !blank(p.avatar_url), rawStatus: st(p.profile_pic_status), reasonPresent: st(p.profile_pic_status) !== 'approved' && !blank(p.profile_pic_reason) },
      selfie: { present: st(p.selfie_status) !== 'none', rawStatus: st(p.selfie_status), reasonPresent: false },
    }
  }

  const tally = (flag: Set<string>) => {
    let notVerified = 0
    let withNumber = 0
    const reasons: Record<string, number> = {}
    for (const p of old) {
      const id = p.id as string
      const d = docsOf(p)
      if (tutorVerifiedBadgeOk(true, d, flag.has(id), null)) continue
      notVerified++
      if (!blank(p.cnic_number)) withNumber++
      const r = notVerifiedReason(true, d, flag.has(id), null) ?? '?'
      reasons[r] = (reasons[r] ?? 0) + 1
    }
    return { notVerified, withNumber, reasons }
  }
  console.log(`Paid earlier sign-ups (real accounts): ${old.length}`)
  console.log('Stored flag (what the site shows now):', JSON.stringify(tally(storedDone)))
  console.log('Flag worked out fresh with the shared rule:', JSON.stringify(tally(freshDone)))
  console.log(`Stored flag differs from fresh for ${fresh.changed.length} paid tutors`)
  // Which Before-fee steps the not-verified ones still lack (keys and counts only).
  const missingOf = new Map(fresh.writes.map((w) => [w.tutor_id as string, (w.missing as string[]) ?? []]))
  const steps: Record<string, number> = {}
  const steps_withNumber: Record<string, number> = {}
  for (const p of old) {
    const id = p.id as string
    if (tutorVerifiedBadgeOk(true, docsOf(p), freshDone.has(id), null)) continue
    for (const k of missingOf.get(id) ?? []) {
      steps[k] = (steps[k] ?? 0) + 1
      if (!blank(p.cnic_number)) steps_withNumber[k] = (steps_withNumber[k] ?? 0) + 1
    }
  }
  console.log('Missing Before-fee steps among them:', JSON.stringify(steps))
  console.log('…of those who gave a CNIC number:', JSON.stringify(steps_withNumber))

  // The database's copies of the badge rule (read-only: function bodies only).
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 60000 })
  await c.connect()
  try {
    const { rows } = await c.query(
      `select p.proname, pg_get_functiondef(p.oid) def from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('listed_tutor_slugs', 'refresh_tutor_rank_cache', 'rank_tutors_live')`,
    )
    for (const r of rows as { proname: string; def: string }[])
      console.log(`SQL ${r.proname}: reads before_fee_done=${/before_fee_done/.test(r.def)}`)
  } finally {
    await c.end()
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error('failed:', e instanceof Error ? e.message : 'unknown')
    process.exit(1)
  },
)
