import Breadcrumbs from '@/components/Breadcrumbs'
import { Info, Briefcase } from 'lucide-react'
import EmptyState from '@/components/EmptyState'
import { getSessionUser } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getEntitlements, isUnlimitedDisplay } from '@/lib/entitlements'
import { browseJobs, NO_JOB_FILTERS, resolveTutorScope, feedGenderFilter } from '@/lib/jobFeed'
import JobCard from '@/components/JobCard'
import MoreOpenJobs from './MoreOpenJobs'
import MyApplications, { type MyApplication } from './MyApplications'
import { applyBlocksFor } from '@/lib/applyBlockServer'
import { tidyTitle } from '@/lib/cleanTitle'

// Every open tuition, featured first, plus the tutor's own applications.
//
// Applying is real from T5: the button posts to /api/applications, which
// checks that the tutor is listed, not blocked, that the job is open, that
// they have not already applied, and that they have quota left. Withdrawal is
// here too, with the no-refund rule stated rather than discovered.

export const dynamic = 'force-dynamic'

const PAGE_SIZE = 12

export default async function TutorJobsPage() {
  const session = await getSessionUser()
  const userId = session!.user.id
  const supabase = await createClient()

  // The first window only. This page used to render every open tuition up to
  // a 50-row cap in one go -- 18,672px on production, and silently nothing at
  // all beyond the 51st. The rest arrives through /api/tutor/jobs on the same
  // keyset cursor the browse pages use.
  // PR85: the tutor's cities (up to 2), Job Types and gender — the board is
  // gender-filtered (Part C) and the online chip uses both cities.
  const resolved = await resolveTutorScope(supabase, userId)
  const viewerGender = feedGenderFilter(resolved?.gender)
  const viewerCities = resolved?.cities ?? null
  const viewerCity = resolved?.cities[0] ?? null
  const viewerJobTypes = resolved?.jobTypes ?? null

  const [{ jobs, total, nextCursor }, ent] = await Promise.all([
    browseJobs({ ...NO_JOB_FILTERS, viewerGender }, PAGE_SIZE, 0, null),
    getEntitlements(userId),
  ])

  const { data: mine } = await supabase
    .from('applications')
    .select('id, job_id, status, message, withdrawn_at, created_at')
    .eq('tutor_id', userId)
    .order('created_at', { ascending: false })

  const appliedIds = new Set((mine ?? []).map((a) => a.job_id as string))
  // Why Apply is inactive per card (owner, 5 Oct 2026) — the shared rule.
  const applyBlocks = await applyBlocksFor(supabase, userId, ent, jobs)

  // Which of these the tutor has saved (hearted). Free, no plan — every card
  // gets a heart, filled for the ones already saved.
  const { data: savedRows } = await supabase.from('saved_jobs').select('job_id').eq('user_id', userId)
  const savedIds = new Set((savedRows ?? []).map((s) => s.job_id as string))

  // Job titles for the tutor's own applications, including jobs that have
  // since closed and therefore no longer appear in the open list.
  const admin = createAdminClient()
  const titles = new Map<string, { title: string; status: string }>()
  const myJobIds = Array.from(new Set((mine ?? []).map((a) => a.job_id as string)))

  if (admin && myJobIds.length > 0) {
    const { data: jobRows } = await admin.from('jobs').select('id, title, status').in('id', myJobIds)
    for (const j of jobRows ?? []) {
      titles.set(j.id as string, {
        title: tidyTitle(j.title as string | null) || 'Tuition',
        status: (j.status as string) ?? 'open',
      })
    }
  }

  const applications: MyApplication[] = (mine ?? []).map((a) => ({
    id: a.id as string,
    jobId: a.job_id as string,
    jobTitle: titles.get(a.job_id as string)?.title ?? 'Tuition',
    jobStatus: titles.get(a.job_id as string)?.status ?? 'open',
    status: a.status as MyApplication['status'],
    withdrawn: !!a.withdrawn_at,
    createdAt: a.created_at as string,
  }))

  const firstName = (session?.profile?.full_name ?? 'there').split(' ')[0]

  return (
    <main className="min-h-screen bg-tm-bg px-4 py-6 text-slate-700 sm:px-6 sm:py-8 lg:px-8">
      <div className="mx-auto max-w-3xl space-y-5">
        <Breadcrumbs items={[{ label: 'Tutor dashboard', href: '/tutor/dashboard' }, { label: 'Jobs for you' }]} />
        <header className="space-y-1">
          <h1 className="text-xl font-black text-tm-navy sm:text-2xl">Open tuitions</h1>
          <p className="text-xs text-gray-500">
            {total === 0 ? `No open tuitions right now, ${firstName}.` : `${total} open`}
            {ent.plan
              ? isUnlimitedDisplay(ent.displayedQuota)
                ? ' · Unlimited applications'
                : ` · ${ent.quotaLeft} of ${ent.displayedQuota} applications left`
              : ''}
          </p>
        </header>

        <p className="flex items-start gap-2 rounded-2xl border border-gray-200 bg-white p-3 text-[11px] leading-relaxed text-slate-700">
          <Info size={14} className="mt-px shrink-0 text-gray-500" />
          Only Featured parents can complete a hire. Each card says which kind of parent posted it,
          so you know before you spend an application.
        </p>

        {applications.length > 0 && <MyApplications applications={applications} />}

        <section className="space-y-3">
          <h2 className="text-sm font-black text-tm-navy">All open tuitions</h2>
          {jobs.length === 0 ? (
            <EmptyState
              icon={<Briefcase aria-hidden size={18} />}
              title="No open tuitions right now. Keep your profile at 100% so parents find you in search, and check back — new tuitions are posted every day."
              action={{ label: 'Complete your profile', href: '/tutor/dashboard/settings' }}
            />
          ) : (
            <>
              <div className="space-y-3">
                {jobs.map((job) => (
                  <div key={job.id} id={job.id} className="scroll-mt-20">
                    <JobCard
                      job={job}
                      signedIn
                      showApply
                      applied={appliedIds.has(job.id)}
                      applyBlock={applyBlocks[job.id] ?? null}
                      viewerCity={viewerCity}
                      viewerCities={viewerCities}
                      viewerJobTypes={viewerJobTypes}
                      saveable
                      initiallySaved={savedIds.has(job.id)}
                    />
                  </div>
                ))}
              </div>
              <MoreOpenJobs
                savedIds={Array.from(savedIds)}
                initialCursor={nextCursor}
                total={total}
                serverCount={jobs.length}
                viewerCity={viewerCity}
                viewerCities={viewerCities}
                viewerJobTypes={viewerJobTypes}
              />
            </>
          )}
        </section>
      </div>
    </main>
  )
}
