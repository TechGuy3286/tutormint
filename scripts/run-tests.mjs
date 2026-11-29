#!/usr/bin/env node
// scripts/run-tests.mjs — run the test:* suites faster without weakening them
// (PR-24 Part F, owner 29 Nov 2026).
//
//   npm run test:all                 every test:* suite except *:live, in parallel
//   npm run test:quick               only suites affected by changed files + the core suites
//   node scripts/run-tests.mjs --concurrency=1   the old one-at-a-time loop (for timing)
//   node scripts/run-tests.mjs --list            print what would run, run nothing
//   node scripts/run-tests.mjs test:pr24 test:pr23   just these
//
// Each suite runs exactly the command in package.json, in its own process, so a
// suite behaves as under `npm run`. Bounded concurrency: by default min(6, CPUs
// − 2) at once; suites that read the database (--env-file) share a smaller lane
// (2) so the one Supabase project is not flooded; SERIAL suites run alone at the
// end. The final gate is always the full run (`test:all`) — quick mode is for
// the edit loop only.
//
// Quick mode: the changed files are `git diff --name-only <base>` (default HEAD)
// plus untracked files. A suite is affected when its test file — or anything it
// imports, transitively (relative and @/ imports) — is a changed file, or when it
// names a changed file as a path string (tests that read source text, e.g.
// readFileSync('lib/faqContent.ts')). A change to package.json, tsconfig.json or
// this runner runs everything. The core suites always run.

import { spawn, execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { cpus } from 'node:os'
import { dirname, join, normalize, relative, resolve } from 'node:path'

const ROOT = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const args = process.argv.slice(2)
const flag = (name) => args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
const val = (name, d) => {
  const f = flag(name)
  return f && f.includes('=') ? f.slice(f.indexOf('=') + 1) : d
}

/** Always run in quick mode: the security and page-shape guards. */
export const CORE_SUITES = ['test:authtrust', 'test:pagecap', 'test:deepscan', 'test:homepage', 'test:server-imports']
/** Run alone, after the rest (they read the build output or time it). */
export const SERIAL_SUITES = ['test:staticrender', 'test:phonebudget']
/** Changes that can affect any suite. */
const EVERYTHING = ['package.json', 'package-lock.json', 'tsconfig.json', 'scripts/run-tests.mjs', 'next.config.ts']

export function allSuites(scripts) {
  return Object.keys(scripts)
    .filter((k) => k.startsWith('test:') && !k.endsWith(':live') && k !== 'test:all' && k !== 'test:quick')
    .sort()
}

/** The test files a suite's command names (scripts/test-*.ts). */
export function suiteFiles(command) {
  return [...command.matchAll(/scripts\/[\w./-]+\.(?:ts|tsx|mjs|js)/g)].map((m) => m[0])
}

// ------------------------------------------------------------- import graph

const EXTS = ['.ts', '.tsx', '.mjs', '.js', '/index.ts', '/index.tsx']
function resolveSpec(fromFile, spec) {
  let base
  if (spec.startsWith('@/')) base = join(ROOT, spec.slice(2))
  else if (spec.startsWith('.')) base = resolve(dirname(join(ROOT, fromFile)), spec)
  else return null
  for (const e of ['', ...EXTS]) {
    const p = base + e
    if (existsSync(p) && statSync(p).isFile()) return normalize(relative(ROOT, p)).replace(/\\/g, '/')
  }
  return null
}

const IMPORT_RE = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"]([^'"]+)['"]/g
const PATH_RE = /['"`]((?:app|lib|components|scripts|supabase|public)\/[^'"`\s]+?\.(?:ts|tsx|sql|css|mjs|json|md))['"`]/g

const depsCache = new Map()
/** Files a file imports or names, one level. */
function directDeps(file) {
  if (depsCache.has(file)) return depsCache.get(file)
  const out = new Set()
  let src = ''
  try {
    src = readFileSync(join(ROOT, file), 'utf8')
  } catch {
    depsCache.set(file, out)
    return out
  }
  for (const m of src.matchAll(IMPORT_RE)) {
    const r = resolveSpec(file, m[1])
    if (r) out.add(r)
  }
  for (const m of src.matchAll(PATH_RE)) out.add(m[1])
  depsCache.set(file, out)
  return out
}

/** Every file a suite's test files reach. */
export function closure(files) {
  const seen = new Set()
  const stack = [...files]
  while (stack.length) {
    const f = stack.pop()
    if (seen.has(f)) continue
    seen.add(f)
    // Only follow source we own; a named data file is a leaf.
    if (/\.(ts|tsx|mjs|js)$/.test(f)) for (const d of directDeps(f)) if (!seen.has(d)) stack.push(d)
  }
  return seen
}

export function changedFiles(base) {
  const run = (a) => {
    try {
      return execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).split('\n').map((s) => s.trim()).filter(Boolean)
    } catch {
      return []
    }
  }
  return [...new Set([...run(['diff', '--name-only', base]), ...run(['ls-files', '--others', '--exclude-standard'])])].map((f) => f.replace(/\\/g, '/'))
}

/** The suites quick mode runs for these changed files. */
export function affectedSuites(scripts, changed) {
  const suites = allSuites(scripts)
  if (changed.some((f) => EVERYTHING.includes(f))) return suites
  const set = new Set(changed)
  const picked = suites.filter((s) => {
    const files = suiteFiles(scripts[s])
    if (files.some((f) => set.has(f))) return true
    const reach = closure(files)
    for (const f of set) if (reach.has(f)) return true
    return false
  })
  return [...new Set([...picked, ...CORE_SUITES.filter((s) => suites.includes(s))])].sort()
}

// ------------------------------------------------------------------- running

function runOne(name, command) {
  return new Promise((done) => {
    const t0 = Date.now()
    const binDir = join(ROOT, 'node_modules', '.bin')
    const sep = process.platform === 'win32' ? ';' : ':'
    const child = spawn(command, {
      cwd: ROOT,
      shell: true,
      env: { ...process.env, PATH: `${binDir}${sep}${process.env.PATH ?? process.env.Path ?? ''}`, FORCE_COLOR: '0' },
    })
    let out = ''
    const keep = (b) => {
      out += b.toString()
      if (out.length > 200_000) out = out.slice(-100_000)
    }
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    child.on('close', (code) => done({ name, ok: code === 0, ms: Date.now() - t0, out }))
  })
}

async function pool(items, limit, worker) {
  const results = []
  let i = 0
  const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (i < items.length) {
      const item = items[i++]
      results.push(await worker(item))
    }
  })
  await Promise.all(lanes)
  return results
}

async function main() {
  const scripts = pkg.scripts
  const named = args.filter((a) => !a.startsWith('--'))
  const quick = !!flag('quick')
  const base = val('base', 'HEAD')
  let suites = named.length ? named : quick ? affectedSuites(scripts, changedFiles(base)) : allSuites(scripts)
  suites = suites.filter((s) => scripts[s])
  const conc = Math.max(1, Number(val('concurrency', Math.min(6, Math.max(1, cpus().length - 2)))))
  const dbConc = Math.min(conc, Number(val('db-concurrency', 2)))

  const serial = suites.filter((s) => SERIAL_SUITES.includes(s))
  const rest = suites.filter((s) => !SERIAL_SUITES.includes(s))
  const db = rest.filter((s) => /--env-file/.test(scripts[s]))
  const plain = rest.filter((s) => !/--env-file/.test(scripts[s]))

  console.log(`${quick ? 'Quick' : 'Full'} run: ${suites.length} suites · ${conc} at a time (${dbConc} for database suites) · serial: ${serial.length}`)
  if (flag('list')) {
    console.log(suites.join('\n'))
    return
  }
  const t0 = Date.now()
  const report = (r) => {
    console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name} (${(r.ms / 1000).toFixed(1)}s)`)
    if (!r.ok) console.log(r.out.split('\n').slice(-40).join('\n'))
    return r
  }
  // The total at once never passes --concurrency: the database lane takes its
  // share out of it (at --concurrency=1 everything runs one at a time).
  const dbLane = db.length && conc > 1 ? Math.min(dbConc, conc - 1) : 0
  const [a, b] = dbLane
    ? await Promise.all([
        pool(plain, conc - dbLane, (s) => runOne(s, scripts[s]).then(report)),
        pool(db, dbLane, (s) => runOne(s, scripts[s]).then(report)),
      ])
    : [await pool([...plain, ...db], conc, (s) => runOne(s, scripts[s]).then(report)), []]
  const c = await pool(serial, 1, (s) => runOne(s, scripts[s]).then(report))
  const all = [...a, ...b, ...c]
  const failed = all.filter((r) => !r.ok)
  const wall = (Date.now() - t0) / 1000
  const sum = all.reduce((x, r) => x + r.ms, 0) / 1000
  console.log(`\n${all.length - failed.length}/${all.length} passed · wall ${wall.toFixed(0)}s · one-at-a-time total ${sum.toFixed(0)}s`)
  if (failed.length) {
    console.log(`Failed: ${failed.map((r) => r.name).join(', ')}`)
    process.exitCode = 1
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(ROOT, 'scripts', 'run-tests.mjs')) main()
