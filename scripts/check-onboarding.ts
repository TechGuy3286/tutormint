// scripts/check-onboarding.ts — PR-35 gate: ONE source decides which tutor
// onboarding steps are required (Before fee) and which are optional (After
// fee): the Owner's Tutor onboarding settings, read through
// lib/onboardingSettingsCore (pure) / lib/onboardingSettings (server).
//
// Fails when shipped code (app/, lib/, components/) still decides it on its own:
//   1. a retired hard-coded list (REQUIRED_ITEM_KEYS, OPTIONAL_STEPS,
//      ONBOARDING_DONE_STEPS) is defined or used anywhere;
//   2. a constant named like a required / optional / before-fee / after-fee
//      list holds onboarding step keys outside lib/onboardingSettingsCore;
//   3. a rule that needs the settings is called without them (the split
//      argument), or a pipeline / badge / index call in shipped code leaves
//      them out (those have conservative defaults only for old tests);
//   4. the settings are read anywhere but lib/onboardingSettings (the stored
//      key 'onboarding.tutor_steps').
//
// PR-36 — every ADMIN label, filter, count and stage decides document and
// verified status through the shared rules (lib/badgeRule via
// lib/tutorDocSummaryCore adminTutorVerified, tutorDocKind / docSummary,
// lib/tutorPipelineCore pipelineStage / docsReadyForReview), never from the
// CNIC photos on their own:
//   5. the document-status rules (docSummary, tutorDocKind,
//      loadTutorDocSummaries, docsReadyForReview, readyForReviewFrom,
//      docFactsFrom, closestStage, closestMissing, docOverall) are called
//      without the settings, or the member page's Tutor status line
//      (tutorStatusFact) without the shared badge answer (`verified`);
//   6. the old CNIC-only labels or decisions appear outside the rule homes:
//      a "CNIC missing" label, a "Verified" / badge decided from a CNIC (or a
//      Documents kind) being 'approved', or "missing" decided from the CNIC
//      being 'none'.
// PR-43 — 8. no tutor Verified badge decided from an approved CNIC alone
//      anywhere in shipped code (public and member pages too); the SQL copies
//      (listed_tutor_slugs, the rank cache, live ranking) read the stored
//      before_fee_done flag; and, run on the pure rules, an earlier sign-up
//      with the fee + every Before-fee step (the CNIC number, no approval)
//      is Verified.
// Every run first feeds planted violations through the same scan and fails if
// one is not caught (the self-test), then scans the code.
// Static and read-only.  npm run check:onboarding

import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { tutorVerifiedBadgeOk } from '../lib/badgeRule'
import { beforeFeeStatus } from '../lib/profileRequired'
import { DEFAULT_SPLIT, splitForTutor } from '../lib/onboardingSettingsCore'

const root = path.resolve(__dirname, '..')
const DIRS = ['app', 'lib', 'components']
const HOME = 'lib/onboardingSettingsCore.ts'
const STEP_KEYS = ['whatsapp', 'cnic_number', 'cnic_photos', 'degree', 'jobtype', 'experience', 'fee', 'availability', 'photo', 'selfie', 'tagline']

/** PR-36: the files that ARE the shared rules (they may compare raw states). */
const RULE_HOMES = new Set([
  'lib/badgeRule.ts',
  'lib/tutorDocSummaryCore.ts',
  'lib/tutorPipelineCore.ts',
  'lib/tutorPipelineCardCore.ts',
  'lib/closestToPayCore.ts',
  'lib/tutorFollowUpCore.ts',
  'lib/feePayersCore.ts',
  'lib/onboardingSettingsCore.ts',
  'lib/onboardingState.ts',
])
/** PR-36: admin code — the labels, filters, counts and stages staff read. */
const isAdminScope = (r: string) => /^(app\/admin\/|app\/api\/admin\/|components\/admin\/|lib\/)/.test(r)

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const p = path.join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(p)
  }
  return out
}
const rel = (p: string) => path.relative(root, p).split(path.sep).join('/')
/** Source without comments and string contents of template literals kept. */
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

// Functions that take the split, and where it goes (0-based argument index).
const NEEDS_SPLIT: Record<string, number> = {
  missingSteps: 1, firstMissingStep: 1, nextMissingAfter: 2, onboardingStepsComplete: 1, onboardingDoneSteps: 0,
  optionalSteps: 0, isOptionalStep: 1, requiredDoneIn: 3, missingSummary: 1, onboardingItems: 1,
  stoppedAtLabel: 1, stoppedAtStep: 1, tutorRequiredItems: 1, tutorRequired: 1, tutorProgressItems: 1,
  beforeFeeStatus: 2, phaseTwoItems: 1, requiredItemKeys: 0, afterFeeFlowSteps: 0, whatsappBeforeFee: 0,
  // PR-36: the document / verified rules behind every admin label.
  docSummary: 2, tutorDocKind: 1, loadTutorDocSummaries: 1, docsReadyForReview: 1, readyForReviewFrom: 2,
  docFactsFrom: 1, closestStage: 1, closestMissing: 1, docOverall: 1,
}
/** Calls whose settings / stored flag are optional in the type but required in shipped code. */
const OBJECT_NEEDS: Record<string, RegExp> = {
  // PR-42: the card carries the document period (People chips, badge).
  pipeCardFrom: /\bsplit\b[\s\S]*\bdocPeriod\b|\bdocPeriod\b[\s\S]*\bsplit\b/,
  pipelineStage: /\bsplit\b/,
  tutorVerifiedBadgeOk: /,[^,]+,[^,]+,[^,]+/, // PR-42: four arguments (the document period)
  // PR-36: the Tutor status line takes the shared badge answer.
  tutorStatusFact: /\bverified\b/,
}

/** PR-36: the old CNIC-only decisions in admin code (rule 6). */
const OLD_RULES: { re: RegExp; why: string }[] = [
  { re: /['"`][^'"`\n]*\bCNIC (photos? )?missing\b/i, why: 'an old "CNIC missing" label — the Documents status comes from tutorDocKind / docSummary with the settings' },
  { re: /\b(cnic(State|Status|Kind)?|docKind|kind)\s*===\s*'approved'[^\n]*('Verified'|\bbadge\b)/i, why: 'decides "Verified" / the badge from the CNIC being approved — use the shared badge rule (adminTutorVerified / tutorVerifiedBadgeOk)' },
  { re: /\b(badge|verified)\s*[:=][^\n]*\bcnic(State|Status|Kind)?\s*===\s*'approved'/i, why: 'decides "Verified" / the badge from the CNIC being approved — use the shared badge rule (adminTutorVerified / tutorVerifiedBadgeOk)' },
  { re: /\bcnic(State|Status|Kind)?\s*===\s*'none'/i, why: 'decides "missing" from the CNIC photos alone — use pipelineStage / missingDocs / tutorDocKind with the settings' },
]

function calls(s: string, name: string): { at: number; args: string[] }[] {
  const out: { at: number; args: string[] }[] = []
  const re = new RegExp(`(?<![\\w.])${name}\\(`, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(s))) {
    const lineStart = s.lastIndexOf('\n', m.index) + 1
    const line = s.slice(lineStart, s.indexOf('\n', m.index))
    if (/^\s*(export\s+)?(async\s+)?function\b/.test(line)) continue
    let depth = 1
    let j = m.index + m[0].length
    let last = j
    let q: string | null = null
    const args: string[] = []
    for (; j < s.length && depth > 0; j++) {
      const c = s[j]
      if (q) {
        if (c === '\\') j++
        else if (c === q) q = null
        continue
      }
      if (c === "'" || c === '"' || c === '`') q = c
      else if ('([{'.includes(c)) depth++
      else if (')]}'.includes(c)) {
        depth--
        if (depth === 0) args.push(s.slice(last, j))
      } else if (c === ',' && depth === 1) {
        args.push(s.slice(last, j))
        last = j + 1
      }
    }
    out.push({ at: m.index, args: args.length === 1 && args[0].trim() === '' ? [] : args })
  }
  return out
}
const lineOf = (s: string, at: number) => s.slice(0, at).split('\n').length

/** Every problem in one file (r = its path from the repo root). */
function scanFile(r: string, raw: string): string[] {
  const problems: string[] = []
  const s = stripComments(raw)

  // 1. retired lists
  for (const old of ['REQUIRED_ITEM_KEYS', 'OPTIONAL_STEPS', 'ONBOARDING_DONE_STEPS']) {
    if (new RegExp(`\\b${old}\\b`).test(s)) problems.push(`${r}: still uses the retired ${old} — read the Owner's settings instead`)
  }

  // 2. own required/optional lists
  if (r !== HOME) {
    const re = /\b(?:const|let)\s+([A-Za-z_]*(?:REQUIRED|OPTIONAL|BEFORE_FEE|AFTER_FEE|PHASE_ONE|PHASE_TWO|required|optional|beforeFee|afterFee)[A-Za-z_]*)\s*(?::[^=]+)?=\s*([^\n;]*)/g
    let m: RegExpExecArray | null
    while ((m = re.exec(s))) {
      const rhs = m[2]
      const keys = STEP_KEYS.filter((k) => new RegExp(`['"]${k}['"]`).test(rhs))
      if (keys.length >= 2) problems.push(`${r}:${lineOf(s, m.index)}: "${m[1]}" lists onboarding steps (${keys.join(', ')}) — only lib/onboardingSettingsCore decides`)
    }
  }

  // 3a / 5. rules called without the settings
  for (const [name, idx] of Object.entries(NEEDS_SPLIT)) {
    if (r === HOME && ['requiredItemKeys', 'afterFeeFlowSteps', 'whatsappBeforeFee'].includes(name)) continue
    for (const c of calls(s, name)) {
      if (c.args.length <= idx) problems.push(`${r}:${lineOf(s, c.at)}: ${name}(…) is called without the onboarding settings`)
    }
  }
  // 3b / 5. shipped calls that must pass them even though the type allows leaving them out
  for (const [name, need] of Object.entries(OBJECT_NEEDS)) {
    for (const c of calls(s, name)) {
      const text = c.args.join(',')
      if (name === 'tutorVerifiedBadgeOk' ? c.args.length < 4 : !need.test(text)) {
        problems.push(`${r}:${lineOf(s, c.at)}: ${name}(…) in shipped code must pass the onboarding settings / stored flag / shared badge answer`)
      }
    }
  }
  for (const name of ['tutorProfileIndexable', 'tutorIndexRequirements']) {
    for (const c of calls(s, name)) {
      const a = c.args[0]?.trim() ?? ''
      if (a.startsWith('{') && !/beforeFeeDone/.test(a)) problems.push(`${r}:${lineOf(s, c.at)}: ${name}({…}) must pass beforeFeeDone`)
    }
  }
  // PR-42 (rule 7): every status, badge, Browse, index and sitemap decision
  // reads the document period (tutors who sign up from 1 Jan 2027).
  if (!PERIOD_HOMES.has(r)) {
    for (const name of ['adminTutorVerified', 'adminNotVerifiedReason', 'notVerifiedReason']) {
      for (const c of calls(s, name)) if (c.args.length < 4) problems.push(`${r}:${lineOf(s, c.at)}: ${name}(…) must pass the document period (4th argument)`)
    }
    for (const name of ['tutorProfileIndexable', 'tutorIndexRequirements', 'tutorProfileNoindex', 'tutorSitemapEligible']) {
      for (const c of calls(s, name)) {
        const a = c.args[0]?.trim() ?? ''
        if (a.startsWith('{') && !/\bdocPeriod\b/.test(a)) problems.push(`${r}:${lineOf(s, c.at)}: ${name}({…}) must pass docPeriod`)
      }
    }
    for (const c of calls(s, 'directoryBlockers')) {
      const a = c.args[0]?.trim() ?? ''
      if (a.startsWith('{') && !/\bdocsLocked\b/.test(a)) problems.push(`${r}:${lineOf(s, c.at)}: directoryBlockers({…}) must pass docsLocked (the document period)`)
    }
    // One tutor's page reads that tutor's own split (the 1 Jan 2027 group gives the CNIC after the fee).
    if (PER_TUTOR_SPLIT.has(r) && !/\b(splitForTutor|loadTutorSplit|followStageOf)\b/.test(s)) {
      problems.push(`${r}: reads the Owner's split for one tutor without splitForTutor / loadTutorSplit — the 1 Jan 2027 group gives the CNIC after the fee`)
    }
    // PR-49 (rule 9): a server file that works out a tutor's People stage
    // (pipelineStage) reads that tutor's own split — the call / follow-up save
    // used the Owner's split alone and refused every 1 Jan 2027 sign-up with
    // "Documents missing". Pure *Core files take the split as an argument.
    if (!/Core\.tsx?$/.test(r) && calls(s, 'pipelineStage').length > 0 && !/\b(splitForTutor|loadTutorSplit)\b/.test(s)) {
      problems.push(`${r}: works out a tutor's stage (pipelineStage) without the tutor's own split — use followStageOf (lib/callRecordCore) or splitForTutor`)
    }
  }

  // PR-43 (rule 8): a tutor's Verified badge is never decided from the CNIC
  // being approved on its own, anywhere in shipped code (members' and public
  // pages too, not only admin) — earlier sign-ups are Verified with the fee +
  // every Before-fee step (the CNIC NUMBER, no approval), the stored flag.
  if (!RULE_HOMES.has(r) && !PERIOD_HOMES.has(r)) {
    s.split('\n').forEach((line, i) => {
      if (PR43_CNIC_ONLY.test(line) && !/beforeFeeDone|before_fee_done|address|parent/i.test(line))
        problems.push(`${r}:${i + 1}: decides the tutor Verified badge from an approved CNIC alone — use the shared rule (tutorVerifiedBadgeOk with the stored beforeFeeDone flag)`)
    })
  }

  // 4. one reader of the stored setting
  if (r !== 'lib/onboardingSettings.ts' && r !== HOME && /['"]onboarding\.tutor_steps['"]/.test(s)) {
    problems.push(`${r}: reads 'onboarding.tutor_steps' itself — use loadOnboardingSplit()`)
  }

  // 6. old CNIC-only decisions in admin code, outside the rule homes
  if (isAdminScope(r) && !RULE_HOMES.has(r)) {
    s.split('\n').forEach((line, i) => {
      for (const rule of OLD_RULES) if (rule.re.test(line)) problems.push(`${r}:${i + 1}: ${rule.why}`)
    })
  }
  return problems
}

/** PR-42: the files that ARE the document-period rules (they may call the badge rule with fewer arguments). */
const PERIOD_HOMES = new Set(['lib/badgeRule.ts', 'lib/tutorDocSummaryCore.ts', 'lib/seo/indexable.ts', 'lib/planBadges.ts', 'lib/docPeriodCore.ts'])
/** PR-43 (rule 8): "verified / badge = … cnicApproved / cnic_verified_at …" with no stored flag. */
const PR43_CNIC_ONLY = /\b(verified|badge|badgeOk|isVerified|verifiedBadge)\b\s*[:=][^=][^\n]*\bcnic(Approved|_verified_at|Verified|Marker)\b/i

/** PR-43 (rule 8): the database's copies of the badge rule read the stored
 *  flag — listed_tutor_slugs() (its latest definition) and the rank cache /
 *  live ranking (patched in place by the PR-35 migration). */
function sqlBadgeProblems(): string[] {
  const dir = path.join(root, 'supabase', 'migrations')
  const files = readdirSync(dir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
  const read = (f: string) => readFileSync(path.join(dir, f), 'utf8')
  const out: string[] = []
  const lts = [...files].reverse().find((f) => /create\s+or\s+replace\s+function\s+(public\.)?listed_tutor_slugs\b/i.test(read(f)))
  if (!lts || !/before_fee_done/.test(read(lts))) out.push(`supabase/migrations/${lts ?? '?'}: the latest listed_tutor_slugs() does not read before_fee_done (the shared Verified rule)`)
  const patch = files.find((f) => {
    const t = read(f)
    return /PR-35 Verified rule/.test(t) && /refresh_tutor_rank_cache/.test(t) && /rank_tutors_live/.test(t) && /before_fee_done/.test(t)
  })
  if (!patch) out.push('supabase/migrations: no migration puts the stored before_fee_done flag into refresh_tutor_rank_cache / rank_tutors_live')
  return out
}

/** PR-43 (rule 8), behaviour: an earlier sign-up who paid and finished every
 *  Before-fee step — with the default settings that is the CNIC NUMBER, no
 *  photo and no approval — is Verified at once. */
function behaviourProblems(): string[] {
  const out: string[] = []
  const none = { present: false, rawStatus: 'none' as const, reasonPresent: false }
  const facts = {
    fullName: 'A Tutor', gender: 'female', city: 'Lahore', area: 'Gulberg', avatarUrl: null, headline: null, bio: null,
    experienceYears: null, hourlyRate: null, jobTypes: [], degreesCount: 0, degreeDocCount: 0, degrees: [],
    cnicNumber: '0000000000000', cnicImagePath: null, subjectCount: 2, selfieDone: false, availabilityCount: 0,
    phoneVerified: true, whatsapp: '03000000000', feePaid: true, noDegreeYet: false, isSeed: false, isTeamAccount: false,
    isBanned: false, isSuspended: false, underReview: false, verificationStatus: null, imported: false, claimedAt: null,
    signedUpAt: '2026-11-01T10:00:00.000Z',
  }
  const split = splitForTutor(DEFAULT_SPLIT, facts.signedUpAt)
  const st = beforeFeeStatus(facts, { cnicPhotosApproved: false, photoApproved: false, selfieApproved: false, rejected: false }, split)
  if (!st.done) out.push(`lib/profileRequired beforeFeeStatus: an earlier sign-up with the CNIC number (no photos, no approval) is not "every Before-fee step done" (missing: ${st.missing.join(', ')})`)
  if (!tutorVerifiedBadgeOk(true, { cnic: none, photo: none, selfie: none }, st.done, null))
    out.push('lib/badgeRule tutorVerifiedBadgeOk: fee paid + every Before-fee step done is not Verified without an approved CNIC')
  return out
}

/** PR-42: per-tutor pages that must read the tutor's own split. */
const PER_TUTOR_SPLIT = new Set(['app/admin/users/[id]/page.tsx', 'lib/tutorPipelineRecord.ts','app/(site)/tutor/onboarding/page.tsx', 'app/(site)/tutor/complete-profile/page.tsx'])

/** PR-42: the SQL mirrors must read the document period (the latest definition in the ledger). */
function sqlPeriodProblems(): string[] {
  const dir = path.join(root, 'supabase', 'migrations')
  const files = readdirSync(dir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
  const out: string[] = []
  const latest = (re: RegExp) => [...files].reverse().find((f) => re.test(readFileSync(path.join(dir, f), 'utf8')))
  const checks: { what: string; re: RegExp }[] = [
    { what: 'listed_tutor_slugs()', re: /create\s+or\s+replace\s+function\s+(public\.)?listed_tutor_slugs\b/i },
    { what: 'tutor_directory', re: /create\s+or\s+replace\s+view\s+(public\.)?tutor_directory\b|'public\.tutor_directory'/i },
    { what: 'tutor_visible_profiles', re: /create\s+or\s+replace\s+view\s+(public\.)?tutor_visible_profiles\b|'public\.tutor_visible_profiles'/i },
  ]
  for (const c of checks) {
    const f = latest(c.re)
    if (!f) out.push(`supabase/migrations: no definition of ${c.what} found`)
    else if (!/tutor_document_periods/.test(readFileSync(path.join(dir, f), 'utf8'))) out.push(`supabase/migrations/${f}: the latest ${c.what} does not read tutor_document_periods (PR-42 lock)`)
  }
  return out
}

// ── Self-test: planted violations must be caught, a clean file must pass ──
const PLANTED: { name: string; file: string; src: string }[] = [
  { name: 'old "CNIC missing" label on the member page', file: 'app/admin/users/[id]/page.tsx', src: "const label = kind === 'none' ? 'Pending: CNIC missing' : 'ok'\n" },
  { name: 'Verified decided from the CNIC on a People card', file: 'lib/peopleCards.ts', src: "const status = card.cnic === 'approved' ? 'Verified' : 'Pending'\n" },
  { name: 'badge decided from the CNIC in a loader', file: 'lib/somethingNew.ts', src: "const row = { badge: feePaid && d.cnic === 'approved' }\n" },
  { name: 'Documents missing decided from the raw CNIC (a to-do count)', file: 'lib/overviewTodo.ts', src: "const missing = tutors.filter((t) => t.cnic === 'none').length\n" },
  { name: 'Documents status without the settings', file: 'lib/myDayNew.ts', src: 'const s = docSummary(statuses, null)\n' },
  { name: 'Documents kind without the settings', file: 'components/admin/NewCard.tsx', src: 'const k = tutorDocKind(statuses)\n' },
  { name: 'batch Documents loader without the settings', file: 'lib/waQueue.ts', src: 'const docs = await loadTutorDocSummaries(ids)\n' },
  { name: 'Documents to approve count without the settings', file: 'lib/overviewItems.ts', src: 'const n = rows.filter((p) => readyForReviewFrom(docs.get(p.id), p.completion)).length\n' },
  { name: 'follow-up "documents done" without the settings', file: 'lib/followQueue.ts', src: 'const f = docFactsFrom(statuses)\n' },
  { name: 'Tutor status without the shared badge answer', file: 'app/admin/users/[id]/page.tsx', src: "const t = tutorStatusFact('pending', { feePaid, docKind })\n" },
  { name: 'badge rule without the stored flag', file: 'lib/paidList.ts', src: 'const ok = tutorVerifiedBadgeOk(feePaid, docs)\n' },
  { name: 'PR-42: badge rule without the document period', file: 'lib/paidList.ts', src: 'const ok = tutorVerifiedBadgeOk(feePaid, docs, beforeFeeDone)\n' },
  { name: 'PR-42: admin Verified without the document period', file: 'lib/memberCard.ts', src: 'const v = adminTutorVerified(feePaid, statuses, beforeFeeDone)\n' },
  { name: 'PR-42: Google index decision without the document period', file: 'lib/whatsMissing.ts', src: 'const ok = tutorProfileIndexable({ feePaid, cnicApproved, beforeFeeDone, profilePicApproved, selfieApproved })\n' },
  { name: 'PR-42: sitemap decision without the document period', file: 'lib/sitemaps.ts', src: 'const ok = tutorSitemapEligible({ feePaid, cnicApproved, beforeFeeDone })\n' },
  { name: 'PR-42: Browse listing blockers without the lock', file: 'lib/adminQueues.ts', src: 'const b = directoryBlockers({ role, isSuspended, isBanned })\n' },
  { name: 'PR-42: one tutor read with the Owner split only', file: 'app/(site)/tutor/onboarding/page.tsx', src: 'const split = await loadOnboardingSplit()\n' },
  { name: 'PR-42: People card without the document period', file: 'lib/tutorPipeline.ts', src: 'const c = pipeCardFrom({ name, feePaid, split })\n' },
  { name: 'PR-49: call / follow-up save reads the stage with the Owner split only', file: 'lib/tutorPipelineRecord.ts', src: 'const split = await loadOnboardingSplit()\nconst stage = pipelineStage({ ...docs, feePaid, completion, split, cnicNumber })\n' },
  { name: 'PR-49: a new server stage reader with the Owner split only', file: 'lib/newQueue.ts', src: 'const stage = pipelineStage({ ...docs, feePaid, completion, split: await loadOnboardingSplit(), cnicNumber })\n' },
  { name: 'paid-list document word without the settings', file: 'lib/feePayers.ts', src: 'const w = docOverall(docs)\n' },
  { name: 'PR-43: public profile Verified from the approved CNIC alone', file: 'app/(site)/tutor/[slug]/profile.tsx', src: 'const row = { verified: flags.verified && flags.cnicApproved }\n' },
  { name: 'PR-43: member badge from cnic_verified_at alone', file: 'components/tutor/NewBadge.tsx', src: 'const isVerified = feePaid && !!p.cnic_verified_at\n' },
]
const CLEAN = {
  file: 'lib/cleanExample.ts',
  src:
    "const split = await loadOnboardingSplit()\nconst s = docSummary(statuses, null, split)\nconst v = adminTutorVerified(feePaid, statuses, beforeFeeDone, period)\n" +
    "const t = tutorStatusFact('pending', { feePaid, verified: v, notVerified: null, stage, missing })\nconst ok = tutorVerifiedBadgeOk(feePaid, docs, beforeFeeDone, period)\n" +
    "const v2 = adminTutorVerified(feePaid, statuses, beforeFeeDone, period)\nconst i = tutorProfileIndexable({ feePaid, cnicApproved, beforeFeeDone, docPeriod })\nconst b = directoryBlockers({ role, docsLocked })\n" +
    "const row = { verified: flags.verified && (flags.cnicApproved || flags.beforeFeeDone) }\n",
}
const selfTest: string[] = []
for (const p of PLANTED) if (scanFile(p.file, p.src).length === 0) selfTest.push(`self-test: the planted violation "${p.name}" was NOT caught`)
const cleanHits = scanFile(CLEAN.file, CLEAN.src)
if (cleanHits.length) selfTest.push(`self-test: a correct file was flagged — ${cleanHits.join('; ')}`)
if (selfTest.length) {
  console.error(`check:onboarding FAILED its self-test (${selfTest.length}):`)
  for (const p of selfTest) console.error(`  - ${p}`)
  process.exit(1)
}

const problems: string[] = []
const files = DIRS.flatMap((d) => walk(path.join(root, d)))
for (const file of files) problems.push(...scanFile(rel(file), readFileSync(file, 'utf8')))
problems.push(...sqlPeriodProblems())
problems.push(...sqlBadgeProblems())
problems.push(...behaviourProblems())

// The home itself must define the defaults the spec names.
const home = readFileSync(path.join(root, HOME), 'utf8')
for (const k of ['whatsapp', 'cnic_number']) {
  if (!new RegExp(`${k}: 'before'`).test(home)) problems.push(`${HOME}: the default for ${k} should be Before fee`)
}

if (problems.length) {
  console.error(`check:onboarding FAILED (${problems.length}):`)
  for (const p of problems) console.error(`  - ${p}`)
  process.exit(1)
}
console.log(`check:onboarding OK — self-test caught all ${PLANTED.length} planted violations; ${files.length} files scanned; one source decides the onboarding steps and every admin document / verified label; every badge, Browse, index and sitemap decision reads the document period (PR-42); no tutor badge is decided from an approved CNIC alone and an earlier sign-up with every Before-fee step is Verified (PR-43).`)
