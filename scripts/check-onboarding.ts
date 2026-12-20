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
// Static and read-only.  npm run check:onboarding

import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

const root = path.resolve(__dirname, '..')
const DIRS = ['app', 'lib', 'components']
const HOME = 'lib/onboardingSettingsCore.ts'
const STEP_KEYS = ['whatsapp', 'cnic_number', 'cnic_photos', 'degree', 'jobtype', 'experience', 'fee', 'availability', 'photo', 'selfie', 'tagline']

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
}
/** Calls whose settings / stored flag are optional in the type but required in shipped code. */
const OBJECT_NEEDS: Record<string, RegExp> = {
  pipeCardFrom: /\bsplit\b/,
  pipelineStage: /\bsplit\b/,
  tutorVerifiedBadgeOk: /,[^,]+,[^,]+/, // three arguments
}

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

const problems: string[] = []
const files = DIRS.flatMap((d) => walk(path.join(root, d)))
for (const file of files) {
  const r = rel(file)
  const raw = readFileSync(file, 'utf8')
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

  // 3a. rules called without the settings
  for (const [name, idx] of Object.entries(NEEDS_SPLIT)) {
    if (r === HOME && ['requiredItemKeys', 'afterFeeFlowSteps', 'whatsappBeforeFee'].includes(name)) continue
    for (const c of calls(s, name)) {
      if (c.args.length <= idx) problems.push(`${r}:${lineOf(s, c.at)}: ${name}(…) is called without the onboarding settings`)
    }
  }
  // 3b. shipped calls that must pass them even though the type allows leaving them out
  for (const [name, need] of Object.entries(OBJECT_NEEDS)) {
    for (const c of calls(s, name)) {
      const text = c.args.join(',')
      if (name === 'tutorVerifiedBadgeOk' ? c.args.length < 3 : !need.test(text)) {
        problems.push(`${r}:${lineOf(s, c.at)}: ${name}(…) in shipped code must pass the onboarding settings / stored flag`)
      }
    }
  }
  for (const name of ['tutorProfileIndexable', 'tutorIndexRequirements']) {
    for (const c of calls(s, name)) {
      const a = c.args[0]?.trim() ?? ''
      if (a.startsWith('{') && !/beforeFeeDone/.test(a)) problems.push(`${r}:${lineOf(s, c.at)}: ${name}({…}) must pass beforeFeeDone`)
    }
  }

  // 4. one reader of the stored setting
  if (r !== 'lib/onboardingSettings.ts' && r !== HOME && /['"]onboarding\.tutor_steps['"]/.test(s)) {
    problems.push(`${r}: reads 'onboarding.tutor_steps' itself — use loadOnboardingSplit()`)
  }
}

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
console.log(`check:onboarding OK — ${files.length} files scanned; one source decides the onboarding steps.`)
