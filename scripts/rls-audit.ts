/**
 * scripts/rls-audit.ts
 *
 * The CI gate for row-level security. Exits non-zero if anything outside an
 * explicit, hand-maintained allowlist is readable or writable by an anonymous
 * caller holding nothing but the publishable key.
 *
 *   npm run rls:audit
 *
 * Two halves, because neither one alone is sufficient:
 *
 *   READS are probed live over HTTPS with the anon key. This is exactly what an
 *   attacker with the publishable key can do, and it is the only way to be sure:
 *   the key is in every browser bundle, so "what does that key see" is a
 *   question with a real answer and no need to guess at policy expressions.
 *
 *   WRITES are checked structurally against pg_policies, and NOT probed. A live
 *   write probe would work fine today and would insert a row on the day the
 *   audit finally has something to catch -- the exact day you least want the
 *   test suite writing to your database. So the rule is applied to the policy
 *   text instead: a permissive write policy must constrain the row to the
 *   caller (auth.uid()) or to staff (is_admin / is_admin_with). A policy that
 *   references neither admits anon, because auth.uid() is null for anon and any
 *   expression that never looks at it cannot tell the two apart.
 *
 * The write half needs SUPABASE_DB_URL. Pass --http-only to run just the read
 * probe (useful from a machine without database credentials); CI runs both.
 *
 * T8a, after the audit that found `parent_jobs` and `parents` accepting
 * anonymous INSERTs -- policies named "Enable insert for authenticated users"
 * that carried no TO clause and checked (true). That is the class of mistake
 * this script exists to catch: it reads as though it is scoped, and is not.
 */

import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs'
import { resolveTarget, PRODUCTION_PROJECT_REF } from './target'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// ---------------------------------------------------------------------------
// The allowlists. Everything here is a deliberate decision with a reason, and
// adding a line is the thing a reviewer should notice.
// ---------------------------------------------------------------------------

/**
 * Tables and views an anonymous visitor is SUPPOSED to be able to read.
 *
 * TutorMint's whole product philosophy is that browsing is free and the public
 * pages are the organic-search surface, so this list is not short -- but every
 * entry is data we would print on a page for a stranger.
 */
const PUBLIC_READ: Record<string, string> = {
  // Reference data. Powers the taxonomy selector and the packages page for
  // signed-out visitors.
  plans: 'package names and prices, shown on /tutor/packages and /parent/packages',
  taxonomy_categories: 'subject taxonomy, rendered in the selector and filters',
  taxonomy_levels: 'subject taxonomy',
  taxonomy_subjects: 'subject taxonomy',
  taxonomy_master: 'subject taxonomy: the allowed (category, level, subject) set',
  location_cities: 'curated city list, rendered in every city/area picker (migration 73)',
  location_areas: 'curated area list, dependent on its city (migration 73)',
  location_area_aliases: 'which typed area spellings count as a curated area (migration 166) — reference data, no member detail',
  job_titles: 'curated Job Type titles, rendered in every Job Type picker (migration 77)',

  // The public browse and profile surface.
  tutor_directory: 'the listing view -- already filtered to complete, unsuspended, claimed tutors',
  jobs: 'tuitions on /browse/tuitions and the tuition detail page; anon may read a tuition in any status (PR28 — a paused/closed/hired page renders 200 + noindex rather than 404), and the jobs row carries no contact/personal data (that lives in admin-only job_contacts)',
  job_subjects: 'which subjects a job wants, for the job cards',
  tutor_subjects: 'which subjects a tutor teaches, for the tutor cards',
  tutor_main_subjects: "each tutor's main subject — one of their own taxonomy ids, how it was chosen and whether they picked it (migration 249, PR-24); what the profile title and the first card chip show, nothing personal. No write policy",
  reviews: 'ratings shown on public tutor profiles',
  posts:
    'blog posts on /blog; the SELECT policy returns published rows only (drafts are gated behind is_admin()), so anon reads published content — exactly what the pages render',
  landing_combinations:
    'listed-tutor and open-tuition counts per (city, subject) for the T9.1 landing pages; a security_invoker view, so anon sees only what it already can (listed tutors, open jobs) — counts, no personal data',
  slug_history:
    'retired tutor URLs -> the account they belong to; the redirect map, and exactly what the old URL already told anybody holding it. No write policy at all',
  advertisements: 'the banner rotation; the RLS policy returns only live ads, and created_by is stripped by a column privilege',

  // Payment channel details, shown on the manual-transfer page.
  app_settings: 'bank/JazzCash/Easypaisa account details printed on the manual payment page',
}

/**
 * Permissive write policies allowed to exist without naming auth.uid() or an
 * is_admin helper. Empty, and it should stay that way: a write policy that
 * cannot tell one caller from another is the bug this script looks for.
 */
const UNSCOPED_WRITE_OK: Record<string, string> = {}

/**
 * Views that are granted to anon and deliberately run as their owner, so they
 * see past RLS on their base tables. That is the whole point of them -- they
 * ARE the public surface, and the filtering happens in the view body rather
 * than in a policy. Each one has to be read column by column before it goes on
 * this list, because a definer view is the one place a stray column becomes a
 * public column.
 */
const VIEW_DEFINER_OK: Record<string, string> = {
  tutor_directory:
    'the listing rule, in one place (owner, 15 Sep 2026): the one-time Rs 199 verification fee ' +
    '(verified_fee_paid_at) + mobile verified + verification not suspended/rejected + ' +
    'unsuspended/unbanned + not under review + (not an unclaimed import). Exposes public profile ' +
    'columns only — no phone, email, CNIC, address or document path.',
}

/**
 * Tables that legitimately have no policies at all. RLS is on, nothing has
 * access, and only the service role reads them.
 */
const NO_POLICY_OK: Record<string, string> = {
  payment_credits: 'staff conversion credit per paid Verification Fee (migration 250, PR-28) — payment, tutor and staff ids, rule, times, the Owner\'s reassign reason; service role only, read on the server behind SCREEN_ACCESS.tuitionPosting (Team activity)',
  staff_realistic_targets: 'the Owner\'s private realistic target per staff member and month (migration 250, PR-28) — service role only, shown to the Owner alone',
  application_parent_views: 'first time a parent opened their tuition page showing an application (migration 235, PR-06) — no parent id; service role only',
  whatsapp_update_sends: 'staff WhatsApp update sends with Undo stamps (migration 235, PR-06) — service role only; read on the server behind SCREEN_ACCESS.waUpdates',
  search_terms: 'Search words (migration 247, PR-22) — the words typed into Browse with counts per day, no identifier; service role only, written through bump_search_term(), read on the server behind SCREEN_ACCESS.searchWords',
  search_term_actions: 'Search words actions (migration 247, PR-22) — "Means the same as…" / "Real demand" with Undo stamps; service role only, behind SCREEN_ACCESS.searchWords',
  contact_messages: 'the /contact form messages (migration 246, PR-20) — service role only; read on the server behind SCREEN_ACCESS.inbox, the sender contact masked with a logged Show',
  member_work_claims: 'follow-up mode holds + "I\'m on it" (migration 245, PR-18) — staff and member ids and times only; service role only, behind SCREEN_ACCESS.unpaidSignups / signups',
  otp_alerts: 'OTP-verified staff alert queue (migration 245, PR-18) — member id, role, times, status only; service role only (lib/otpAlerts)',
  tuition_post_sources: 'AI-filled vs typed staff posts (migration 245, PR-18) — job id, source, staff id; service role only (counts for Insights)',
  tutor_rank_cache: 'precomputed Browse ranking per listed tutor (migration 243, PR-17) — derived, service role only; read only through SECURITY DEFINER rank_tutors() / rank_tutors_simple()',
  tutor_rank_cache_state: 'the ranking cache refresh time (migration 243, PR-17) — service role only; read by SECURITY DEFINER functions',
  landing_combination_counts: 'stored landing counts (migration 243, PR-17) — derived, service role only; read only through SECURITY DEFINER landing_combinations_fast()',
  featured_match_items:'tutor Featured "matched tuitions" WhatsApp items, ids only, Send/Undo stamps (migration 241, PR-14) — service role only; read on the server behind SCREEN_ACCESS.waUpdates',
  tuition_match_sends:'PR-37 Matching tutors "Sent ✓" rows: tuition, tutor, staff id + name, time (migration 259) — service role only; read and written on the server behind SCREEN_ACCESS.matchingTutors',
  tutor_onboarding_state: 'per tutor "every Before-fee step done" flag + the step keys still to do (migration 258, PR-35) — ids, booleans and step keys only; service role only, written by lib/onboardingState, read by the badge / index / pipeline readers on the server',
  tuition_deck_days: 'PR-43 daily tuition swipe deck — one row per tutor per Pakistan day (shown / closed times, card and match counts); ids and counts only; service role only (migration 264)',
  tuition_deck_visits: 'PR-45 tuition swipe deck — one showing per tutor per visit (visit start, shown / closed times, card and match counts); ids and counts only; service role only (migration 265)',
  member_visits: 'PR-45 when each member\'s current visit began (a new one after sign-in or 30 minutes without activity) — ids and times only; written by SECURITY DEFINER note_member_visit (service role); service role only (migration 265)',
  tuition_deck_skips: 'PR-43 tuitions a tutor skipped in the deck (tutor id, job id, time) — never shown in their deck again; service role only (migration 264)',
  tutor_pool_cutover: 'PR-46 the one moment the tutor application pool switched from months to one-time / per-plan keys (one row, a time only; migration 266) — service role only; read by the SECURITY DEFINER tutor_pool_baseline / tutor_pool_used',
  tutor_document_periods: 'PR-42 document period per tutor who signed up from 1 Jan 2027 (migration 262) — tutor id, paid / due / uploaded / locked / unlocked times and the reminder days sent; no document, number or image; service role only, the due date guarded by a trigger (never changed, extended or deleted)',
  insight_visitor_days: 'Admin → Insights signed-out visitors (migration 240, PR-12) — a daily-rotating keyed hash + device category, no IP or user-agent; written only by bump_insight_visit (service role), read by the Insights builder',
  insight_hour_counts: 'Admin → Insights visitor page views per PKT hour (migration 240, PR-12) — counts only; written only by bump_insight_visit (service role)',
  erased_fingerprints: 'keyed HMAC fingerprints of an erased member’s mobiles and CNIC — never the number (migration 239, PR-11) — service role only; read by lib/eraseFingerprint at sign-up',
  signup_block_attempts: 'refused re-sign-ups, last two digits only (migration 239, PR-11) — service role only; the Owner’s Blocked re-sign-ups list',
  address_suggestions: 'home address read from the CNIC back, a suggestion until the member confirms (migration 236, PR-07) — service role only; member reads own via /api/profile/address-suggestion, staff masked with a logged Show',
  application_forward_alerts: 'first forward of an application to the parent, once-only alert (migration 236, PR-07) — service role only',
  parent_interest_events: 'real parent shortlists and message/demo attempts on a tutor, the source of the parent-interest teasers (migration 237, PR-08) — service role only; no name, phone or email',
  interest_holds: 'parent accounts held from teasers by the burst check, Owner releases or keeps (migration 237, PR-08) — service role only',
  bank_statement_imports: 'Faysal statement uploads (migration 233): counts and totals only — service role only; the Owner reads them through a server route',
  bank_statement_rows: 'Faysal statement transactions (migration 233), Owner only — service role reads and writes; shown masked to the Owner through a server route',
  admin_summary: 'admin badges and Overview figures (migration 218) — service role only; pages read it on the server behind each screen role check',
  admin_list_rows: 'People and Follow-ups rows already worked out (migration 218) — service role only; read on the server behind each screen role check',
  _t1_degrees_unconverted: 'T1 migration receipt',
  _t1_unmatched_subjects: 'T1 migration receipt',
  _t1_unmigrated_messages: 'T1 migration receipt',
  _t1_unmigrated_rows: 'T1 migration receipt',
  _t2_remapped_subjects: 'T2 migration receipt',
  phone_otps: 'OTP codes: written and consumed by the server only, never read by a client',
  member_device_marks:
    'hashed device/IP of sign-ups and staff sign-ins (migration 220) for the self-referral rule — ' +
    'written and read by the server only, never by a client key.',
  pending_signups:
    'unverified mobile signup drafts (migration 75): a bcrypt password hash and a live code, ' +
    'written and read by the server only. No client key may touch it — the account is created ' +
    'from this row when the code verifies.',
  contact_holds:
    'numbers on hold after "Pause all their tuitions" (migration 210): a hash and a masked form ' +
    'only. Read and written by the server only; only the site Owner sees it, through a server route.',
  contact_hold_jobs:
    'each tuition a hold paused, with its exact earlier state for "Unpause all" (migration 210). ' +
    'Read and written by the server only.',
  do_not_use_numbers:
    'the Do not use list (migration 207): a hash of each number a person asked us not to use. ' +
    'Read and written by the server only; only the site Owner sees it, through a server route.',
  contact_withdrawals:
    'one row per "Withdraw a contact" (migration 207): hash, masked form, reason, summary. ' +
    'Server-written; read by the Owner through a server route.',
  ad_events: 'impressions and clicks: server-written, admin-read via the service role',
  admin_backup_codes:
    'staff two-factor backup codes (PR49), hashed: written and consumed by the server only, ' +
    'never read by a client — the phone_otps pattern.',
  match_email_sent:
    'which tuition was emailed to which tutor (PR54 §C dedupe): written and read ' +
    'by the server only, so the same tuition is never emailed twice. No client key touches it.',
  tutor_rank_snapshots:
    'where each tutor stood the last time the position widget ran, one row each. ' +
    'Written and read through the service role only: a tutor learns nothing from their own row ' +
    'that the widget does not already show them, and a readable table is a feed of where every ' +
    'listed tutor ranks.',
  rate_limits:
    'request counters: written only through consume_rate_limit(), which is granted to service_role alone. ' +
    'Readable by nobody with a client key on purpose — the counters would tell an attacker how much budget is left.',
}

// ---------------------------------------------------------------------------
// psql plumbing, same shape as scripts/verify-schema.ts.
// ---------------------------------------------------------------------------

const SEP = '\u0001'

function loadEnv(): Record<string, string> {
  const out: Record<string, string> = { ...(process.env as Record<string, string>) }
  for (const f of ['.env.local', '.env']) {
    if (!existsSync(f)) continue
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
      if (m && !process.env[m[1]]) out[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
  }
  return out
}

const env = loadEnv()

function findPsql(): string | null {
  for (const c of [
    'psql',
    'C:/Program Files/PostgreSQL/17/bin/psql.exe',
    'C:/Program Files/PostgreSQL/16/bin/psql.exe',
    '/usr/bin/psql',
    '/usr/local/bin/psql',
  ]) {
    try {
      execFileSync(c, ['--version'], { stdio: 'ignore' })
      return c
    } catch {
      /* try the next one */
    }
  }
  return null
}

const PSQL = findPsql()

function query(sql: string): string[][] {
  const url = env.SUPABASE_DB_URL
  if (!url) throw new Error('SUPABASE_DB_URL is not set')

  let out: string
  if (PSQL) {
    out = execFileSync(PSQL, [url, '-At', '-F', SEP, '-f', '-'], { input: sql, encoding: 'utf8' })
  } else {
    const dir = mkdtempSync(join(tmpdir(), 'rls-'))
    const envFile = join(dir, 'db.env')
    writeFileSync(envFile, `SUPABASE_DB_URL=${url}\n`)
    out = execFileSync(
      'docker',
      [
        'run', '--rm', '-i', '--env-file', envFile, 'postgres:17',
        'sh', '-c', `psql "$SUPABASE_DB_URL" -At -F "${SEP}" -f -`,
      ],
      { input: sql, encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' } },
    )
  }
  return out
    .replace(/\r/g, '')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(SEP))
}

// ---------------------------------------------------------------------------

type Finding = { severity: 'FAIL' | 'OK'; area: string; subject: string; detail: string }
const findings: Finding[] = []

const fail = (area: string, subject: string, detail: string) =>
  findings.push({ severity: 'FAIL', area, subject, detail })
const ok = (area: string, subject: string, detail: string) =>
  findings.push({ severity: 'OK', area, subject, detail })

// --- 1. live read probe with the anon key ----------------------------------

async function probeReads(names: string[]) {
  const url = env.NEXT_PUBLIC_SUPABASE_URL
  const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL / _ANON_KEY are not set')

  for (const name of names) {
    let res: Response
    try {
      res = await fetch(`${url}/rest/v1/${name}?select=*&limit=1`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
      })
    } catch (e) {
      fail('read', name, `probe failed: ${e instanceof Error ? e.message : String(e)}`)
      continue
    }

    // A 404 means PostgREST does not expose it at all -- as good as denied.
    const body = res.ok ? ((await res.json()) as unknown[]) : []
    const readable = res.ok && Array.isArray(body) && body.length > 0

    if (name in PUBLIC_READ) {
      // Allowlisted. Nothing to fail on; note whether it actually returned a
      // row, because an allowlist entry that reads nothing is dead weight.
      ok('read', name, `public by design (${readable ? 'returned a row' : 'empty'}) — ${PUBLIC_READ[name]}`)
    } else if (readable) {
      fail('read', name, `anon read ${body.length} row(s) and is not on PUBLIC_READ`)
    } else {
      ok('read', name, `anon read denied or empty (HTTP ${res.status})`)
    }
  }
}

// --- 2. structural write check ---------------------------------------------

/** Does this policy expression tie the row to a specific caller? */
function isScoped(expr: string): boolean {
  return /auth\.uid\(\)|auth\.jwt\(\)|is_admin\s*\(|is_admin_writer\s*\(|is_admin_full_writer\s*\(|is_admin_with\s*\(|owns_thread\s*\(|can_review_tutor\s*\(/i.test(
    expr,
  )
}

function checkWritePolicies() {
  const rows = query(`
    -- Policy expressions are pretty-printed across several lines. This output
    -- is split on newlines, so flatten them here (translate, not a regex:
    -- a backslash class inside a TS template literal is eaten before it
    -- ever reaches Postgres) or every multi-line policy arrives truncated
    -- and gets reported as unscoped.
    select tablename, policyname, cmd, permissive,
           translate(coalesce(qual, ''), chr(10) || chr(13) || chr(9), '   '),
           translate(coalesce(with_check, ''), chr(10) || chr(13) || chr(9), '   ')
    from pg_policies
    where schemaname = 'public' and cmd <> 'SELECT'
    order by tablename, policyname
  `)

  for (const [table, policy, cmd, permissive, qual, check] of rows) {
    if (permissive !== 'PERMISSIVE') continue // restrictive policies only narrow
    const expr = `${qual} ${check}`.trim()
    const key = `${table}.${policy}`

    if (!expr || !isScoped(expr)) {
      if (key in UNSCOPED_WRITE_OK) {
        ok('write', key, `unscoped but allowlisted — ${UNSCOPED_WRITE_OK[key]}`)
      } else {
        fail('write', key, `${cmd} policy does not reference auth.uid() or an is_admin helper: "${expr || '(empty)'}"`)
      }
    } else {
      ok('write', key, `${cmd} scoped to the caller`)
    }
  }
}

// --- 3. RLS is on, and every table has a policy or a reason ----------------

function checkRlsEnabled() {
  const rows = query(`
    select c.relname, c.relrowsecurity::text,
           (select count(*)::text from pg_policies p
             where p.schemaname='public' and p.tablename = c.relname)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
    order by c.relname
  `)

  for (const [table, rls, policies] of rows) {
    if (rls !== 'true' && rls !== 't') {
      fail('rls', table, 'row-level security is DISABLED')
      continue
    }
    if (policies === '0' && !(table in NO_POLICY_OK)) {
      fail('rls', table, 'RLS on but no policies and no entry in NO_POLICY_OK — is this deliberate?')
    } else if (policies === '0') {
      ok('rls', table, `no policies, by design — ${NO_POLICY_OK[table]}`)
    } else {
      ok('rls', table, `enabled, ${policies} policies`)
    }
  }
}

/** Views run as their owner unless security_invoker is on. */
function checkViews() {
  const rows = query(`
    select c.relname,
           coalesce((select option_value from pg_options_to_table(c.reloptions)
                      where option_name = 'security_invoker'), 'false'),
           coalesce((select string_agg(distinct r.grantee, ',')
                       from information_schema.role_table_grants r
                      where r.table_schema='public' and r.table_name = c.relname
                        and r.grantee in ('anon','authenticated')), '(none)')
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname='public' and c.relkind = 'v'
    order by c.relname
  `)

  for (const [view, invoker, grantees] of rows) {
    if (grantees === '(none)') {
      ok('view', view, 'not granted to anon or authenticated')
    } else if (invoker !== 'true' && view in VIEW_DEFINER_OK) {
      ok('view', view, `owner-rights view, allowlisted — ${VIEW_DEFINER_OK[view]}`)
    } else if (invoker !== 'true') {
      fail('view', view, `granted to ${grantees} but security_invoker is off — it bypasses RLS on its base tables and is not in VIEW_DEFINER_OK`)
    } else {
      ok('view', view, `security_invoker on, granted to ${grantees}`)
    }
  }
}

// --- 3b. STRICTLY Owner-only tables (PR-32, migration 255) -------------------

/**
 * The Partners' ledger: the single Owner reads it (one permissive SELECT policy
 * on is_admin_with(ARRAY['owner'])), nobody writes it but the service role (no
 * write policy, anon / authenticated hold no INSERT, UPDATE or DELETE), and its
 * audit lines ('ledger.%') are cut out of admin_audit_log for everyone else by
 * a RESTRICTIVE select policy.
 */
const OWNER_ONLY_TABLES: Record<string, string> = {
  partner_ledger_entries: "the Partners' ledger entries (PR-32) — amounts, partners, notes, receipt paths; Owner only",
  partner_ledger_categories: "the Partners' ledger expense categories (PR-32) — Owner only",
  partner_ledger_settings: "the Partners' ledger profit-split setting (PR-32) — Owner only",
  partner_ledger_closed_years: "the Partners' ledger closed years (PR-33) — Owner only, never reopened",
}

function checkOwnerOnlyTables() {
  for (const table of Object.keys(OWNER_ONLY_TABLES)) {
    const pols = query(`
      select policyname, cmd, permissive, translate(coalesce(qual, '') || ' ' || coalesce(with_check, ''), chr(10) || chr(13) || chr(9), '   ')
      from pg_policies where schemaname = 'public' and tablename = '${table}'
    `)
    if (pols.length === 0) {
      fail('owner-only', table, 'no policy — expected one Owner-only SELECT policy')
      continue
    }
    for (const [policy, cmd, permissive, expr] of pols) {
      const ownerOnly = /is_admin_with\(ARRAY\['owner'::text\]\)/.test(expr)
      if (cmd !== 'SELECT' || permissive !== 'PERMISSIVE' || !ownerOnly) {
        fail('owner-only', `${table}.${policy}`, `${permissive} ${cmd} policy is not an Owner-only read: "${expr.trim()}"`)
      }
    }
    const grants = query(`
      select string_agg(grantee || ':' || privilege_type, ',') from information_schema.role_table_grants
      where table_schema = 'public' and table_name = '${table}' and grantee in ('anon', 'authenticated')
        and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
    `)
    const bad = grants[0]?.[0] ?? ''
    if (bad) fail('owner-only', table, `anon / authenticated may write: ${bad}`)
    else ok('owner-only', table, `Owner-only read, service-role writes — ${OWNER_ONLY_TABLES[table]}`)
  }
  const audit = query(`
    select count(*)::text from pg_policies
    where schemaname = 'public' and tablename = 'admin_audit_log' and policyname = 'admin_audit_log_ledger_owner_only'
      and permissive = 'RESTRICTIVE' and cmd = 'SELECT'
  `)
  if (audit[0]?.[0] === '1') ok('owner-only', 'admin_audit_log.ledger', "ledger audit lines readable by the Owner alone (restrictive)")
  else fail('owner-only', 'admin_audit_log.ledger', 'the restrictive Owner-only policy for ledger.% audit lines is missing')
}

// --- 4. allowlist hygiene ---------------------------------------------------

function checkAllowlistIsCurrent(names: string[]) {
  for (const name of Object.keys(PUBLIC_READ)) {
    if (!names.includes(name)) {
      fail('allowlist', name, 'on PUBLIC_READ but no such table or view exists — stale entry')
    }
  }
}

// ---------------------------------------------------------------------------

async function main() {
  // READ-ONLY. Named here anyway: there is one Supabase project and it serves
  // the live site, so knowing which database an audit result describes is not
  // optional information.
  const target = resolveTarget(env)
  console.log(
    `project ${target.apiRef ?? '(unknown)'}${target.apiRef === PRODUCTION_PROJECT_REF ? ' (PRODUCTION)' : ''} - read-only audit
`,
  )

  const httpOnly = process.argv.includes('--http-only')

  let names: string[]
  if (httpOnly) {
    // Without database access, probe what we know about.
    names = Object.keys(PUBLIC_READ)
    console.log('running in --http-only mode: read probe only, over the allowlist\n')
  } else {
    names = query(`
      select c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r','v')
      order by c.relname
    `).map((r) => r[0])
  }

  await probeReads(names)

  if (!httpOnly) {
    checkWritePolicies()
    checkRlsEnabled()
    checkViews()
    checkOwnerOnlyTables()
    checkAllowlistIsCurrent(names)
  }

  const failures = findings.filter((f) => f.severity === 'FAIL')

  const w = Math.max(...findings.map((f) => f.subject.length), 10)
  console.log(`| ${'AREA'.padEnd(9)} | ${'SUBJECT'.padEnd(w)} | RESULT | DETAIL`)
  console.log(`|${'-'.repeat(11)}|${'-'.repeat(w + 2)}|--------|--------`)
  for (const f of findings) {
    console.log(`| ${f.area.padEnd(9)} | ${f.subject.padEnd(w)} | ${f.severity === 'FAIL' ? ' FAIL ' : '  ok  '} | ${f.detail}`)
  }

  console.log('')
  console.log(`${findings.length - failures.length}/${findings.length} checks passed`)
  if (failures.length > 0) {
    console.log('')
    console.log(`${failures.length} FAILURE(S):`)
    for (const f of failures) console.log(`  ${f.area}: ${f.subject} — ${f.detail}`)
  }
  process.exit(failures.length === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
