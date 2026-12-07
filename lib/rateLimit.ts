// lib/rateLimit.ts
//
// Request rate limiting, in the database rather than in process memory.
//
// On Vercel every request may land on a different lambda, each with its own
// heap. An in-memory counter there does not limit anything -- it limits each
// instance separately, and the platform will happily give an attacker a fresh
// instance. The counter has to live somewhere both instances can see, and the
// database is somewhere we already are.
//
// The cost is one round trip on the limited routes. That is acceptable on
// login, register, OTP, apply and message; it would not be on a browse page,
// which is why those are not limited here.
//
// consume_rate_limit() (migration 28) does the increment and the test in one
// statement. Read-then-write from here would let two concurrent requests both
// see "one left" and both proceed -- which for the OTP bucket means the attempt
// limit is not really a limit.

import { createAdminClient } from '@/lib/supabase/admin'

export type BucketName =
  | 'login'
  | 'register'
  | 'register_bridge'
  | 'otp_send'
  | 'otp_verify'
  | 'apply'
  | 'job_post'
  | 'payment'
  | 'message'
  | 'report'
  | 'password_change'
  | 'search'
  | 'anon_search'
  | 'ai_generate'
  | 'ai_blog'
  | 'ai_blog_fix'
  | 'cnic_read'
  | 'cnic_read_member'
  | 'contact_reveal'
  | 'client_error'
  | 'activity'
  | 'tutor_alert'
  | 'site_visit'
  | 'sms_test'
  | 'paypro_callback'
  | 'tuition_ai_fill'
  | 'contact_form'
  | 'number_removal'
  | 'number_removal_verify'

/**
 * The budgets.
 *
 * Two shapes of number here, for two different threats:
 *
 *   Credential buckets (login, otp_verify) are tight, because the attack is
 *   guessing and every extra attempt is a free guess. Ten sign-in attempts an
 *   hour from one address is generous for a person who has forgotten a password
 *   and miserly for a script.
 *
 *   Activity buckets (apply, message) are loose, because the attack is spam and
 *   the honest user genuinely does burst. A tutor working through the job board
 *   on a Sunday evening should never meet this; the plan quota is what actually
 *   governs their volume. This exists to stop a script, not to enforce policy.
 */
const BUDGETS: Record<BucketName, { windowSeconds: number; max: number }> = {
  // "Paste a post" on staff Post a tuition (PR-18 A.4): 200 AI fills a day per
  // staff member (lib/aiTuitionExtractCore AI_DAILY_CAP). Every call costs money.
  tuition_ai_fill: { windowSeconds: 86_400, max: 200 },
  // The public /contact form (PR-20): 5 messages an hour per address — a person
  // with a question never meets it; a script does.
  contact_form: { windowSeconds: 3600, max: 5 },
  // "This is my number — please remove it" (PR-28 Part E): at most 3 code
  // requests a day per internet address and per device (each SMS costs money;
  // lib/otp also caps 3 codes a number a day), and 10 code checks an hour.
  number_removal: { windowSeconds: 86_400, max: 3 },
  number_removal_verify: { windowSeconds: 3600, max: 10 },
  login: { windowSeconds: 900, max: 10 }, // 10 per 15 min per IP
  // Loosened (PR76 §A.1): 5/hour turned honest households and shared-IP retries
  // away. 10 per 10 minutes is roomy for a person mistyping and re-trying, still
  // far below scriptable, and short-windowed so a genuine wait clears fast. NOTE
  // this does NOT touch otp_send — each SMS costs money and stays at 8/hour.
  register: { windowSeconds: 600, max: 10 }, // 10 per 10 min per IP
  // A tighter cap that applies ONLY while the shared BRIDGE_OTP code is active
  // (lib/sms bridgeStatus): a single code verifies every signup, so a batch
  // from one IP is the fake-account vector. Three an hour is more than a real
  // household setting up tutor + parent accounts needs, and far below scriptable.
  register_bridge: { windowSeconds: 3600, max: 3 },
  otp_send: { windowSeconds: 3600, max: 8 }, // costs real money per message
  otp_verify: { windowSeconds: 900, max: 10 },
  apply: { windowSeconds: 3600, max: 40 },
  // Posting a tuition and starting/submitting a payment (PR48 §5). The plan
  // quota is what actually governs a member's posting volume and the provider
  // governs payments; these are sized far above any real member so an honest
  // parent never meets them, and only exist to stop a script hammering the route.
  job_post: { windowSeconds: 3600, max: 30 },
  payment: { windowSeconds: 3600, max: 30 },
  message: { windowSeconds: 3600, max: 120 },
  report: { windowSeconds: 3600, max: 20 },
  password_change: { windowSeconds: 3600, max: 10 },
  // A typeahead is chatty by design: one request per 250ms pause, and an
  // honest visitor refining a search genuinely produces dozens a minute. This
  // is sized to stop a scraper walking the directory through the suggest
  // endpoint, not to ration typing. Anyone who meets it is not searching.
  search: { windowSeconds: 60, max: 90 },
  // Anonymous browse-search telemetry, keyed on the per-device anon session id
  // (lib/anonSearch.ts). The browse page logs at most one collapsed event per
  // filter change, so an honest visitor never approaches this; it stops a
  // scraper from writing our demand signal for us by walking the board.
  anon_search: { windowSeconds: 60, max: 20 },
  // Writing a job post with the Claude API. Tighter than the other activity
  // buckets and for a different reason: every call costs real money, the way
  // otp_send does. Twenty an hour is far more than a parent posting one
  // tuition needs -- they press Generate, read it, maybe press it again -- and
  // it is nowhere near enough to be worth scripting.
  ai_generate: { windowSeconds: 3600, max: 20 },
  // Drafting a blog post with the Claude API. Sized like ai_generate and for
  // the same reason: every call costs real money. Owner and manager only reach
  // the route, and twenty an hour is far more drafting than a person does and
  // nowhere near worth scripting.
  ai_blog: { windowSeconds: 3600, max: 20 },
  // 'Fix with AI' on one checklist item (owner, 7 Oct 2026). Each call is small
  // and a manager clears several items on one post, so it has its own bucket
  // rather than eating the drafting allowance.
  ai_blog_fix: { windowSeconds: 3600, max: 60 },
  // Reading a CNIC number from the photo (a billable vision call). Staff: 10 a
  // minute each. A member's own screen asks at most once per uploaded image
  // (the result is cached on the document), so 6 an hour is a script-stop.
  cnic_read: { windowSeconds: 60, max: 10 },
  cnic_read_member: { windowSeconds: 3600, max: 6 },
  // Revealing a parent's contact (PR56). The plan quota (Basic 5/month) is what
  // actually governs volume; this is a loose script-stop, sized well above any
  // real tutor working through the board.
  contact_reveal: { windowSeconds: 3600, max: 60 },
  // Swallowed client-side errors (lib/silentFailure.ts). Sized to be generous
  // to a browser that is genuinely having a bad time -- one broken page can
  // legitimately report several distinct failures -- and small enough that a
  // script cannot write our logs for us. The caller is a fire-and-forget
  // beacon and is told nothing when it meets this.
  client_error: { windowSeconds: 3600, max: 60 },
  // Member activity telemetry (PR99 §2). A fire-and-forget beacon: a heartbeat
  // every ~30s plus batched page views and events. Sixty writes a minute is far
  // above an honest tab and bounds a tampered client; meeting it silently drops
  // the batch (the member is never blocked or told).
  activity: { windowSeconds: 60, max: 60 },
  // "Notify me when a matching tutor joins": each one can cost a message later.
  tutor_alert: { windowSeconds: 3600, max: 5 },
  // One page-view count per beacon (owner, 15 Oct 2026): generous for a person
  // browsing quickly, small enough that one device cannot inflate the funnel.
  site_visit: { windowSeconds: 600, max: 120 },
  // Admin → Settings → SMS "Send test SMS" (owner, 15 Oct 2026): each one costs
  // a real message. Five an hour, keyed on the Owner's account.
  sms_test: { windowSeconds: 3600, max: 5 },
  // PR-14: the PayPro callback no longer checks credentials (PayPro ended,
  // PR-12), so a caller can hit it freely — 20 an hour per address.
  paypro_callback: { windowSeconds: 3600, max: 20 },
}

export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number }

/**
 * Count one request against a bucket.
 *
 * FAILS OPEN. If the database is unreachable the request is allowed through,
 * because the alternative is that a database wobble logs out the entire
 * platform. A rate limiter is a mitigation, not the authentication control --
 * the password check behind it still has to be wrong for anything to happen.
 */
export async function rateLimit(
  bucket: BucketName,
  identifier: string,
): Promise<RateLimitResult> {
  const admin = createAdminClient()
  if (!admin) return { allowed: true }

  const budget = BUDGETS[bucket]

  try {
    const { data, error } = await admin.rpc('consume_rate_limit', {
      p_bucket: bucket,
      p_identifier: identifier.slice(0, 200),
      p_window_seconds: budget.windowSeconds,
      p_max_count: budget.max,
    })

    if (error) {
      console.error('[rateLimit] rpc failed, allowing through:', error.message)
      return { allowed: true }
    }

    return data === false
      ? { allowed: false, retryAfterSeconds: budget.windowSeconds }
      : { allowed: true }
  } catch (e) {
    console.error('[rateLimit] failed, allowing through:', e instanceof Error ? e.message : String(e))
    return { allowed: true }
  }
}

/**
 * The caller's IP, as far as it can be known behind Vercel's proxy.
 *
 * x-forwarded-for is client-controllable in general, but on Vercel the platform
 * overwrites it, so the LEFTMOST entry is the real client. Reading the rightmost
 * (the usual advice behind a proxy you control) would give Vercel's own edge
 * address and put every visitor in one bucket.
 *
 * Falls back to a constant when there is no header at all -- local development.
 * That means one shared bucket in dev, which is the right behaviour: it makes
 * the limit easy to hit deliberately while testing.
 */
export function callerIp(request: Request): string {
  const fwd = request.headers.get('x-forwarded-for')
  if (fwd) return fwd.split(',')[0].trim()
  return request.headers.get('x-real-ip') ?? 'local'
}

/** The standard 429, with a Retry-After the client can act on. */
export function tooManyRequests(retryAfterSeconds: number, what: string): Response {
  const minutes = Math.max(1, Math.round(retryAfterSeconds / 60))
  return new Response(
    JSON.stringify({
      error: `Too many ${what}. Please wait about ${minutes} minute${minutes === 1 ? '' : 's'} and try again.`,
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(retryAfterSeconds),
      },
    },
  )
}
