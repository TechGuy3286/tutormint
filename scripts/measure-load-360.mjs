// scripts/measure-load-360.mjs — READ ONLY (PR-40, 28 Dec 2026).
// Page load on a 360×740 phone screen, live site, real network (Lighthouse
// "provided" throttling: no simulated slowdown, so the numbers are what this
// connection sees). RUNS runs per page (default 5); prints the median of:
//   load  — the page's load event (observedLoad)
//   lcp   — largest contentful paint (observed)
//   fcp   — first contentful paint (observed)
//   jsKb  — JavaScript downloaded (transfer size, KB)
//   node scripts/measure-load-360.mjs <out.json> [base]
// Env: RUNS, PAGES="/a,/b" (default Browse tuitions + two city pages),
// BLOCK="*pattern*,…" (requests Chrome refuses, e.g. the snowfall switch).
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const out = process.argv[2]
const base = process.argv[3] ?? 'https://www.tutormint.org'
const RUNS = Number(process.env.RUNS ?? 5)
const PAGES = (process.env.PAGES ?? '/browse/tuitions,/tuition-jobs/lahore,/tuition-jobs/karachi').split(',').filter(Boolean)
const dir = mkdtempSync(join(tmpdir(), 'lh360-'))
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}

const rows = []
for (const p of PAGES) {
  const runs = []
  for (let i = 0; i < RUNS; i++) {
    const file = join(dir, `${rows.length}-${i}.json`)
    try {
      execFileSync(
        process.platform === 'win32' ? 'npx.cmd' : 'npx',
        [
          '-y', 'lighthouse@12.8.2', `${base}${p}`, '--quiet', '--only-categories=performance',
          '--form-factor=mobile', '--screenEmulation.mobile', '--screenEmulation.width=360', '--screenEmulation.height=740',
          '--screenEmulation.deviceScaleFactor=2', '--throttling-method=provided',
          '--output=json', `--output-path=${file}`, '--chrome-flags=--headless=new',
          // PR-41: BLOCK="*api/seasonal*" measures a page with the snowfall kept off.
          ...(process.env.BLOCK ? process.env.BLOCK.split(',').map((u) => `--blocked-url-patterns=${u}`) : []),
        ],
        { stdio: 'ignore', timeout: 240000, shell: process.platform === 'win32' },
      )
      const j = JSON.parse(readFileSync(file, 'utf8'))
      const a = j.audits
      const m = a.metrics?.details?.items?.[0] ?? {}
      const js = (a['network-requests']?.details?.items ?? []).filter((x) => x.resourceType === 'Script').reduce((s, x) => s + (x.transferSize ?? 0), 0)
      runs.push({ load: (m.observedLoad ?? 0) / 1000, lcp: (m.observedLargestContentfulPaint ?? 0) / 1000, fcp: (m.observedFirstContentfulPaint ?? 0) / 1000, jsKb: js / 1024 })
    } catch (e) {
      console.log(p, 'run failed', String(e).slice(0, 100))
    }
  }
  if (!runs.length) {
    rows.push({ path: p, error: 'all runs failed' })
    continue
  }
  const pick = (k) => median(runs.map((r) => r[k]))
  const row = {
    path: p,
    runs: runs.length,
    load: +pick('load').toFixed(2),
    lcp: +pick('lcp').toFixed(2),
    fcp: +pick('fcp').toFixed(2),
    jsKb: Math.round(pick('jsKb')),
    all: runs.map((r) => +r.load.toFixed(2)),
  }
  rows.push(row)
  console.log(JSON.stringify(row))
}
if (out) writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), base, rows }, null, 2))
