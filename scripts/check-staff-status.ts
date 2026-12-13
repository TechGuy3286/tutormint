/**
 * scripts/check-staff-status.ts — `npm run check:staffstatus` (PR-31 Part B).
 *
 * 1. SOURCE: no file in app/, lib/ or components/ reads the raw staff-status
 *    columns (former_staff_at, staff_paused_at) or the retired
 *    formerStaffName() except the one helper (lib/staffStatusCore,
 *    lib/staffStatus) and the two writers (lib/formerStaff — Remove from team /
 *    Restore; lib/staffPause — Pause / Resume). Comments are ignored.
 * 2. DATA (read-only, production): every person who is or was staff has ONE
 *    status; the Team page's two lists, the staff pickers, Team activity's
 *    Tuitions posted groups and Paid sign-ups groups agree with it, and nobody
 *    is in two groups.
 * Prints counts and yes/no only — never a name, phone, email or id.
 *
 *   npx tsx --conditions=react-server --env-file=.env.local scripts/check-staff-status.ts [--source-only]
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = join(__dirname, '..')
const ALLOW = new Set(['lib/staffStatusCore.ts', 'lib/staffStatus.ts', 'lib/formerStaff.ts', 'lib/staffPause.ts'])
const RAW = /\b(former_staff_at|staff_paused_at)\b|\bformerStaffName\s*\(/

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(p)
  }
  return out
}

/** Source without comments (line and block); strings are kept. */
export function stripComments(src: string): string {
  let out = ''
  let i = 0
  let q: string | null = null
  while (i < src.length) {
    const c = src[i]
    const n = src[i + 1]
    if (q) {
      out += c
      if (c === '\\') {
        out += n ?? ''
        i += 2
        continue
      }
      if (c === q) q = null
      i++
      continue
    }
    if (c === "'" || c === '"' || c === '`') {
      q = c
      out += c
      i++
      continue
    }
    if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') i++
      continue
    }
    if (c === '/' && n === '*') {
      i += 2
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++
      i += 2
      continue
    }
    out += c
    i++
  }
  return out
}

export function sourceProblems(root = ROOT): string[] {
  const bad: string[] = []
  for (const dir of ['app', 'lib', 'components']) {
    for (const file of walk(join(root, dir))) {
      const rel = relative(root, file).split('\\').join('/')
      if (ALLOW.has(rel)) continue
      const code = stripComments(readFileSync(file, 'utf8'))
      if (RAW.test(code)) bad.push(rel)
    }
  }
  return bad
}

async function dataProblems(): Promise<{ lines: string[]; failed: number }> {
  const lines: string[] = []
  let failed = 0
  const check = (label: string, ok: boolean, detail: string) => {
    if (!ok) failed++
    lines.push(`${label.padEnd(44)} ${detail}  ${ok ? 'OK' : '✗ FAIL'}`)
  }
  const { createAdminClient } = await import('../lib/supabase/admin')
  const { loadStaffPeople } = await import('../lib/staffStatus')
  const { loadActiveStaff } = await import('../lib/activeStaff')
  const { loadTuitionPosting } = await import('../lib/tuitionPosting')
  const { loadTargetBoard } = await import('../lib/staffTargets')
  const { monthKeyOf } = await import('../lib/staffTargetsCore')
  const { holdsStaffRole } = await import('../lib/staffStatusCore')
  const admin = createAdminClient()
  if (!admin) throw new Error('no service role')

  const people = await loadStaffPeople(admin)
  const status = new Map<string, string>()
  let dup = 0
  for (const p of people) {
    if (status.has(p.id)) dup++
    status.set(p.id, p.status)
  }
  const n = (s: string) => people.filter((p) => p.status === s).length
  check('one status per person', dup === 0, `${people.length} people · active ${n('active')} · paused ${n('paused')} · former ${n('former')}`)

  // Team page: the staff list holds a role now; Former staff are only Former.
  const { data: roleRows } = await admin.from('profiles').select('id, role, admin_role, former_staff_at, staff_paused_at, is_suspended').eq('role', 'admin').not('admin_role', 'is', null)
  const teamList = new Set((roleRows ?? []).filter((r) => holdsStaffRole(r as never)).map((r) => r.id as string))
  const formerList = new Set(people.filter((p) => p.status === 'former').map((p) => p.id))
  const both = [...teamList].filter((id) => formerList.has(id)).length
  check('Team page: staff list ∩ Former staff', both === 0, `${teamList.size} on the staff list · ${formerList.size} former · ${both} in both`)
  const rejoined = people.filter((p) => p.status !== 'former' && p.history?.includes('Rejoined')).length
  lines.push(`${'Team page: rejoined with a history line'.padEnd(44)} ${rejoined}`)

  // Pickers: working staff = Active only.
  const picks = await loadActiveStaff(admin)
  const notActive = picks.filter((p) => status.get(p.id) !== 'active').length
  check('Staff pickers are Active only', notActive === 0, `${picks.length} in the picker · ${notActive} not Active`)

  // Team activity → Tuitions posted.
  const posted = await loadTuitionPosting()
  const wrong =
    posted.rows.filter((r) => status.get(r.id) !== 'active').length +
    posted.paused.filter((r) => status.get(r.id) !== 'paused').length +
    posted.former.filter((r) => status.get(r.id) !== 'former').length
  const ids = [...posted.rows, ...posted.paused, ...posted.former].map((r) => r.id)
  const twice = ids.length - new Set(ids).size
  check('Tuitions posted: Active / Paused / Former', wrong === 0 && twice === 0, `${posted.rows.length} / ${posted.paused.length} / ${posted.former.length} · ${wrong} in the wrong group · ${twice} twice`)
  const sum = (k: 'today' | 'allTime') => [...posted.rows, ...posted.paused, ...posted.former].reduce((s, r) => s + r.counts[k], 0)
  check('Tuitions posted: Team total counts everyone', posted.total.counts.today === sum('today') && posted.total.counts.allTime === sum('allTime'), `today ${posted.total.counts.today} · all time ${posted.total.counts.allTime}`)

  // Team activity → Paid sign-ups (as the Owner, who sees everything).
  const { data: owner } = await admin.from('profiles').select('id').eq('admin_role', 'owner').maybeSingle()
  if (owner) {
    const board = await loadTargetBoard({ id: owner.id as string, adminRole: 'owner' }, monthKeyOf(Date.now()))
    const bad =
      board.cards.filter((c) => (status.get(c.staffId) ?? 'active') !== 'active').length +
      board.paused.filter((r) => status.get(r.staffId) !== 'paused').length +
      board.former.filter((r) => status.get(r.staffId) !== 'former').length
    const all = [...board.cards.map((c) => c.staffId), ...board.paused.map((r) => r.staffId), ...board.former.map((r) => r.staffId), ...board.noTarget.map((r) => r.staffId)]
    const twiceB = all.length - new Set(all).size
    check('Paid sign-ups: cards Active, groups by status', bad === 0 && twiceB === 0, `${board.cards.length} cards · ${board.paused.length} paused · ${board.former.length} former · ${bad} wrong · ${twiceB} twice`)
  }
  return { lines, failed }
}

async function main() {
  const src = sourceProblems()
  console.log(`Source: ${src.length ? `✗ ${src.length} file(s) read staff status outside lib/staffStatus:` : 'every staff status comes from lib/staffStatus  OK'}`)
  for (const f of src) console.log(`    ${f}`)
  let failed = src.length ? 1 : 0
  if (!process.argv.includes('--source-only')) {
    const d = await dataProblems()
    for (const l of d.lines) console.log(l)
    failed += d.failed
  }
  console.log(failed ? `\nFAIL — ${failed} staff status problem(s).` : '\nPASS — one status per person, everywhere.')
  process.exit(failed ? 1 : 0)
}

if (process.argv[1] && /check-staff-status/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(String(e))
    process.exit(1)
  })
}
