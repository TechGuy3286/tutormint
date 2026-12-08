/**
 * scripts/time-applications.ts — READ ONLY (PR-30 Part D).
 * Times Admin → Applications the way the page loads it (sign-in skipped):
 *   • the PR-29 path — the board and the forward board read step by step
 *     (`stepwise`), then the tutors' pictures, as the page did;
 *   • the PR-30 path — lib/applicationsPage (one database call each for the
 *     board and the forward inputs, everything else beside them);
 * with the number of database requests per run. Then it builds both outputs
 * back to back and compares them: the board rows (same rows, same order),
 * staff list, owner names, pictures, the forward board, and every tab × date
 * view with its counts. Prints timings, counts and yes/no only — never a name,
 * phone, email or id.
 *
 *   npx tsx --conditions=react-server --env-file=.env.local scripts/time-applications.ts [runs=3]
 */
import assert from 'node:assert/strict'

type Stat = { n: number; ms: number }
const stat: Stat = { n: 0, ms: 0 }
const base = globalThis.fetch
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (!url.includes('supabase.co')) return base(input, init)
  const t0 = performance.now()
  try {
    return await base(input, init)
  } finally {
    stat.n++
    stat.ms += performance.now() - t0
  }
}) as typeof fetch

const runs = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 3)
const sorted = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)))

async function main() {
  const { createAdminClient } = await import('../lib/supabase/admin')
  const { loadApplicationsPage } = await import('../lib/applicationsPage')
  const { loadApplicationBoard } = await import('../lib/applicationTracking')
  const { loadForwardBoard } = await import('../lib/applicantForwards')
  const { applicationDateCountsFresh } = await import('../lib/counts')
  const { loadAvatarFacts } = await import('../lib/memberAvatars')
  const { loadAppTemplates, loadSupportWhatsApp } = await import('../lib/applicationTemplates')
  const { applicationsView } = await import('../lib/applicationsPagingCore')
  const admin = createAdminClient()
  if (!admin) throw new Error('service role unavailable')
  const { data: owner } = await admin.from('profiles').select('id').eq('admin_role', 'owner').maybeSingle()
  const actor = { id: owner!.id as string, adminRole: 'owner' as const, email: null }

  const oldPage = async () => {
    const now = Date.now()
    const [board, forward] = await Promise.all([
      loadApplicationBoard({ stepwise: true }),
      loadForwardBoard({ stepwise: true }),
      loadAppTemplates(),
      loadSupportWhatsApp(),
      applicationDateCountsFresh(now),
    ])
    const avatars = await loadAvatarFacts(board.rows.map((r) => r.tutorId))
    return { board: { ...board, avatars }, forward, now }
  }
  const newPage = async () => {
    const now = Date.now()
    const p = await loadApplicationsPage(now)
    return { board: p.board, forward: p.forward, now }
  }

  const time = async (label: string, fn: () => Promise<unknown>) => {
    const wall: number[] = []
    const n: number[] = []
    for (let i = 0; i < runs; i++) {
      stat.n = 0
      stat.ms = 0
      const t0 = performance.now()
      await fn()
      wall.push(Math.round(performance.now() - t0))
      n.push(stat.n)
    }
    const best = Math.min(...wall)
    console.log(`${label.padEnd(30)} wall ${wall.join(' / ')} ms (best ${best}) · requests ${n.join(' / ')}`)
  }
  // The date chips are held a minute in the page; warm them once so both
  // paths are timed the same way (the PR-29 line below reads them fresh).
  await time('PR-29 path (step by step)', oldPage)
  await time('PR-30 path (one call each)', newPage)
  await time('  board, PR-29', () => loadApplicationBoard({ stepwise: true }))
  await time('  board, PR-30', () => loadApplicationBoard())
  await time('  forward board, PR-29', () => loadForwardBoard({ stepwise: true }))
  await time('  forward board, PR-30', () => loadForwardBoard())
  await time('  date chips (fresh)', () => applicationDateCountsFresh(Date.now()))

  // Same output? Built back to back on the same data.
  const [a, b] = [await oldPage(), await newPage()]
  assert.deepEqual(b.board.rows, a.board.rows, 'board rows (same rows, same order)')
  assert.deepEqual(b.board.staff, a.board.staff, 'staff list')
  assert.deepEqual(b.board.ownerNames, a.board.ownerNames, 'owner names')
  assert.deepEqual(sorted(b.board.avatars), sorted(a.board.avatars), 'pictures')
  assert.deepEqual(b.forward, a.forward, 'forward board')
  const now = a.now
  let views = 0
  for (const tab of ['todo', 'sent', 'older'] as const)
    for (const date of ['all', 'today', 'yesterday', 'last7', 'month'] as const)
      for (const view of ['tuition', 'tutor'] as const) {
        const v = (x: typeof a) =>
          applicationsView({
            rows: x.board.rows, nowMs: now, staffFilter: 'all', stageFilter: 'any', tab, view, q: '', date, shown: 25, viewedShown: 25,
            forwardCards: x.forward.cards, names: new Map(Object.entries(x.board.ownerNames)), actor,
          } as Parameters<typeof applicationsView>[0])
        assert.deepEqual(v(b), v(a), `view ${tab}/${date}/${view}`)
        views++
      }
  console.log(`IDENTICAL: ${a.board.rows.length} board rows in the same order, staff, owner names, pictures, forward board (${a.forward.cards.length} cards), ${views} tab × date × view results`)
}
main().then(() => process.exit(0), (e) => { console.error(e instanceof Error ? e.message : 'failed'); process.exit(1) })
