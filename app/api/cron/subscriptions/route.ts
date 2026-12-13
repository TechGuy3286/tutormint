import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { runSubscriptionSweep } from '@/lib/payments/expiry'
import { publishDuePosts } from '@/lib/blogPublish'
import { rebuildContentQueue } from '@/lib/contentQueue/build'
import { deliverContentDigest } from '@/lib/contentQueue/digest'
import { runConversionSweep } from '@/lib/conversionSweep'
import { runTutorTeasers } from '@/lib/tutorTeasers'
import { expirePendingSignups } from '@/lib/pendingSignup'
import { purgeOldSmsSends } from '@/lib/smsLog'
import { purgeOldEmailSends } from '@/lib/emailHealth'
import { sweepAbandonedVideos } from '@/lib/videoCleanup'
import { pauseStaleTuitions } from '@/lib/tuitionPause'
import { drainIndexingQueue, queueGoneTuitionNotices, INDEXING_DAILY_LIMIT } from '@/lib/googleIndexing'
import { runDueErasures } from '@/lib/accountErase'
import { drainEmailQueue } from '@/lib/email/queue'
import { notifyStaffApprovalsDaily } from '@/lib/staffReceipt'
import { notifyStaffDocDecisionsDaily } from '@/lib/staffDocDecisions'

// Daily subscription sweep: remind at T-3, expire at zero.
//
// Protected by CRON_SECRET. Vercel Cron sends it as `Authorization: Bearer
// <CRON_SECRET>`; the same header works for a manual run. When CRON_SECRET is
// unset the route refuses every request rather than running open -- an
// unprotected endpoint that expires subscriptions is a denial-of-service
// anyone can point at paying members.
//
// GET, because that is what Vercel Cron issues. It is not read-only, but it IS
// idempotent, which is the property that actually matters here: reminders are
// guarded by reminded_at and expiry by status, so running it twice does
// nothing the second time.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// The nightly content-queue rebuild reads several tables and upserts dozens of
// rows on top of the billing sweep; 60s gives the whole tick room.
// 300 s (owner, 8 Oct 2026): the tuition pause backlog (150 a night, each with
// a notification and an email) does not fit in 60.
export const maxDuration = 300

function authorised(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false

  const header = request.headers.get('authorization') ?? ''
  const provided = header.startsWith('Bearer ') ? header.slice(7) : header

  const a = Buffer.from(secret, 'utf8')
  const b = Buffer.from(provided, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

async function handle(request: Request) {
  if (!authorised(request)) {
    return NextResponse.json({ error: 'Not authorised.' }, { status: 401 })
  }

  const result = await runSubscriptionSweep()

  // The blog's scheduled-publish sweep rides the same daily cron. Independent
  // of the subscription result — a blog error must not look like a billing one,
  // and vice versa — but its errors are surfaced the same way.
  const blog = await publishDuePosts()

  // The content queue is rebuilt nightly (CLAUDE.md 9.4), and the Monday digest
  // rides the same tick — it sends only on Monday and only once a day, so on
  // every other day deliverContentDigest is a cheap no-op. Both are wrapped so a
  // queue error cannot fail the billing sweep.
  const queue = await rebuildContentQueue().catch((e) => ({ errors: [String(e)] }) as { errors: string[] })
  const digest = await deliverContentDigest().catch((e) => ({ sent: false, recipients: 0, reason: String(e) }))

  // The 199 funnel's two nudges (Part 3): the weekly view teaser and the 80%
  // quota heads-up. Wrapped like the others so a conversion-sweep error cannot
  // fail the billing sweep, and its errors are surfaced the same way.
  const conversion = await runConversionSweep().catch(
    (e) => ({ teasersSent: 0, quotaNudgesSent: 0, errors: [String(e)] }),
  )

  // Paid-tutor teasers in the bell (PR-06, owner 18 Nov 2026): Monday summary,
  // Thursday profile views (or the 0-views tip), daily new matching tuitions —
  // at most 3 a week, nothing when the numbers are 0. Counts only in the result.
  const teasers = await runTutorTeasers().catch((e) => ({ eligible: 0, sent: {}, skippedCap: 0, errors: [String(e)] }))

  // Expired pending-signup drafts (migration 75). Rows are dead the moment their
  // 10-minute expiry passes — every read filters on it — so this is cleanup, not
  // correctness; wrapped so a sweep error cannot fail the billing sweep.
  const pending = await expirePendingSignups().catch((e) => ({ deleted: 0, error: String(e) }))

  // The SMS log keeps 90 days (owner, 15 Oct 2026). Wrapped like the others.
  const smsLogPurged = await purgeOldSmsSends().catch(() => 0)
  // The email log keeps 90 days too (migration 183).
  const emailLogPurged = await purgeOldEmailSends().catch(() => 0)

  // Abandoned YouTube introduction placeholders (owner PR13 §2.2): delete our
  // "processing" intro videos older than 24h that no tutor record points at.
  // Wrapped like the others; a YouTube error must not fail the billing sweep,
  // and it no-ops cleanly when YOUTUBE_* is unset.
  const videos = await sweepAbandonedVideos().catch(
    (e) => ({ ok: false, scanned: 0, deleted: 0, failed: 0, error: String(e) }),
  )

  // Auto-pause tuitions the Owner's setting (lib/tuitionPauseSetting, PR-31) after they were posted or last resumed (PR27
  // §3.5). Rides this same daily cron; wrapped so a pause-sweep error cannot
  // fail the billing sweep. Idempotent (guarded on status='open').
  const tuitions = await pauseStaleTuitions().catch(
    (e) => ({ paused: 0, ids: [] as string[], error: String(e) }),
  )
  // Tuitions whose page has become noindex since (closed, hidden, paused 60+
  // days) are told URL_DELETED (owner, 16 Nov 2026); open ones go first.
  const indexingGone = await queueGoneTuitionNotices().catch(() => -1)
  const indexing = await drainIndexingQueue(INDEXING_DAILY_LIMIT, 60_000).catch(() => ({ sent: 0, failed: 0, left: -1 }))
  // Account erases whose 7-day grace is over (owner, 27 Oct 2026).
  const erasures = await runDueErasures().catch(() => ({ due: 0, done: 0, failed: -1 }))
  // Held emails (owner, 27 Oct 2026): the daily-limit ones and the daily summaries.
  // Last, so the summaries carry what the sweeps above held today.
  const emailQueue = await drainEmailQueue().catch(() => null)
  // The Owner's daily "Approved by staff" list in the bell (owner, 31 Oct 2026).
  const staffApprovals = await notifyStaffApprovalsDaily().catch(() => null)
  // The Owner's daily 'Documents approved by staff' list (owner, 5 Nov 2026).
  const staffDocuments = await notifyStaffDocDecisionsDaily().catch(() => null)

  // Errors are reported, not swallowed: a sweep that silently half-ran is how
  // a member keeps a plan they stopped paying for.
  const errors = [
    ...result.errors,
    ...blog.errors,
    ...('errors' in queue ? queue.errors : []),
    ...conversion.errors,
  ]
  const status = errors.length > 0 ? 500 : 200
  return NextResponse.json(
    {
      ok: errors.length === 0,
      ...result,
      blog: { published: blog.published, slugs: blog.slugs, errors: blog.errors },
      queue,
      digest,
      conversion,
      teasers,
      pending,
      smsLogPurged,
      emailLogPurged,
      videos,
      tuitions,
      indexing,
      indexingGone,
      erasures,
      emailQueue,
      staffApprovals,
      staffDocuments,
    },
    { status },
  )
}

export const GET = handle
export const POST = handle
