import Link from 'next/link'
import { redirect } from 'next/navigation'
import { LifeBuoy, ShieldAlert, IdCard } from 'lucide-react'
import Breadcrumbs from '@/components/Breadcrumbs'
import { HeaderLogoutButton } from '@/components/MemberHeaderNav'
import { getSessionUser } from '@/lib/auth'
import { readDocPeriod } from '@/lib/docPeriodRead'
import { docsDue, docsLocked, PAUSED_TEXT, REMINDER_TEXT } from '@/lib/docPeriodCore'
import DocumentsUpload from './DocumentsUpload'

// PR-42: "Upload your CNIC" — the one page a tutor paused for missing
// documents can use (with Help & Support and Logout), and where every
// reminder's "Upload now" lands. The tutor never sees a date or a countdown.
// The account unlocks by itself the moment the number and both photos are on
// file (lib/docPeriod syncDocPeriod, called by the upload routes).

export const dynamic = 'force-dynamic'

export default async function DocumentsPage() {
  const session = await getSessionUser()
  if (!session) redirect(`/login?next=${encodeURIComponent('/account/documents')}`)
  if (session.profile?.role !== 'tutor') redirect('/')
  // A suspension by staff is a different page.
  const period = await readDocPeriod(session.user.id)
  const locked = docsLocked(period)
  if (session.profile?.is_suspended && !locked) redirect('/suspended')

  return (
    <main className="min-h-screen bg-tm-bg px-4 py-8 text-slate-700 sm:px-6">
      <div className="mx-auto max-w-lg space-y-4">
        <Breadcrumbs items={[{ label: 'Upload your CNIC' }]} />
        <section
          data-docs-status={locked ? 'paused' : docsDue(period) ? 'due' : 'done'}
          className={`space-y-2 rounded-2xl border bg-white p-5 ${locked ? 'border-tm-red/30' : 'border-gray-200'}`}
        >
          <p className="flex items-center gap-2 text-base font-black text-tm-navy">
            {locked ? <ShieldAlert aria-hidden size={20} className="text-tm-red" /> : <IdCard aria-hidden size={20} className="text-tm-navy" />}
            {locked ? 'Your account is paused' : 'Upload your CNIC'}
          </p>
          <p className="text-sm leading-relaxed text-slate-700">{locked ? PAUSED_TEXT : docsDue(period) ? REMINDER_TEXT : 'Your CNIC details are below.'}</p>
          <p className="text-xs leading-relaxed text-gray-600">
            Add your CNIC number and a clear photo of the front and the back. Nothing has been deleted
            {locked ? ' — your account opens again as soon as all three are uploaded.' : '.'}
          </p>
        </section>

        <DocumentsUpload />

        <div className="flex flex-col gap-2 sm:flex-row">
          <Link
            href="/support"
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-5 text-xs font-bold text-slate-700"
          >
            <LifeBuoy aria-hidden size={14} />
            Help &amp; Support
          </Link>
          {!locked && (
            <Link
              href="/tutor/dashboard"
              className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl border border-gray-200 bg-white px-5 text-xs font-bold text-slate-700"
            >
              Back to dashboard
            </Link>
          )}
          <div className="flex min-h-[44px] flex-1 items-center justify-center rounded-xl border border-gray-200 bg-white">
            <HeaderLogoutButton />
          </div>
        </div>
      </div>
    </main>
  )
}
