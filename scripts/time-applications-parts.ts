/**
 * scripts/time-applications-parts.ts — READ ONLY (PR-31 Part D).
 * Breaks Admin → Applications' load into its parts (board, forward board,
 * date chips, templates, staff list) and, for each, the database requests by
 * table/RPC with their time. Paths and timings only — never a name, phone,
 * email, id or query value.
 *   npx tsx --conditions=react-server --env-file=.env.local scripts/time-applications-parts.ts
 */
type Hit = { n: number; ms: number }
let bucket: Map<string, Hit> | null = null
const base = globalThis.fetch
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (!url.includes('supabase.co')) return base(input, init)
  const path = new URL(url).pathname.replace(/^\/rest\/v1\//, '')
  const t0 = performance.now()
  try {
    return await base(input, init)
  } finally {
    if (bucket) {
      const h = bucket.get(path) ?? { n: 0, ms: 0 }
      h.n++
      h.ms += performance.now() - t0
      bucket.set(path, h)
    }
  }
}) as typeof fetch

async function part(label: string, fn: () => Promise<unknown>) {
  bucket = new Map()
  const t0 = performance.now()
  await fn()
  const wall = Math.round(performance.now() - t0)
  const rows = [...bucket.entries()].sort((a, b) => b[1].ms - a[1].ms)
  const total = rows.reduce((s, [, h]) => s + h.n, 0)
  console.log(`${label.padEnd(22)} wall ${wall} ms · ${total} requests`)
  for (const [p, h] of rows.slice(0, 8)) console.log(`    ${p.padEnd(40)} ${String(h.n).padStart(3)} req  ${Math.round(h.ms)} ms (summed)`)
  bucket = null
}

async function main() {
  const { loadApplicationBoard } = await import('../lib/applicationTracking')
  const { loadForwardBoard } = await import('../lib/applicantForwards')
  const { applicationDateCountsFresh, applicationDateCountsStored } = (await import('../lib/counts')) as typeof import('../lib/counts') & { applicationDateCountsStored?: (n: number) => Promise<unknown> }
  const { loadAppTemplates, loadSupportWhatsApp } = await import('../lib/applicationTemplates')
  const { loadApplicationsPage } = await import('../lib/applicationsPage')
  for (let i = 0; i < 2; i++) {
    console.log(`--- run ${i + 1}`)
    await part('board', () => loadApplicationBoard())
    await part('forward board', () => loadForwardBoard())
    await part('date chips (fresh)', () => applicationDateCountsFresh(Date.now()))
    if (applicationDateCountsStored) await part('date chips (stored)', () => applicationDateCountsStored(Date.now()))
    await part('templates + support', () => Promise.all([loadAppTemplates(), loadSupportWhatsApp()]))
    await part('WHOLE PAGE (parallel)', () => loadApplicationsPage(Date.now()))
  }
}
main().then(() => process.exit(0), (e) => { console.error(String(e)); process.exit(1) })

export {}
