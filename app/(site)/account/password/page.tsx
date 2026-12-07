import Breadcrumbs from '@/components/Breadcrumbs'
import { redirect } from 'next/navigation'
import { getSessionUser, homeForRole } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import PasswordForm from './PasswordForm'
import { hasResetTicket } from '@/lib/passwordReset'
import { afterPasswordNext, showPasswordForm, staffPasswordCopy } from '@/lib/passwordResetCore'
import { hasVerifiedFactor } from '@/lib/adminMfa'
import { ROLE_LABEL, type AdminRole } from '@/lib/adminAccessCore'

// Replace a temporary password. The first screen an imported tutor or a newly
// invited staff member sees.
//
// Not skippable by typing the next URL: everything downstream still works
// because the flag is on the profile, and the claim flow checks it too. But it
// is also not a trap — a member who has already changed their password is sent
// on rather than shown a form they do not need.

export const dynamic = 'force-dynamic'

export default async function PasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>
}) {
  const { next } = await searchParams
  const session = await getSessionUser()
  if (!session) redirect(`/login?next=${encodeURIComponent('/account/password')}`)

  const admin = createAdminClient()
  const { data: profile } = admin
    ? await admin
        .from('profiles')
        .select('must_change_password, role, admin_role')
        .eq('id', session.user.id)
        .maybeSingle()
    : { data: null }

  // PR-28 Part A: a reset or invite link opened in this browser always shows the
  // form — before, a cleared must_change_password sent a staff member straight
  // on to /admin, where the two-factor gate asked for a code instead.
  const mustChange = !!profile?.must_change_password
  const ticket = await hasResetTicket(session.user.id)
  if (profile && !showPasswordForm({ mustChange, ticket })) {
    redirect(next ?? homeForRole(session.profile?.role))
  }

  // A staff member chooses a password, then goes to /admin, where the
  // two-factor gate asks them to set it up or to enter their code.
  const isStaff = profile?.role === 'admin' && !!profile?.admin_role
  const staffCopy = isStaff
    ? staffPasswordCopy({
        firstPassword: mustChange,
        hasFactor: await hasVerifiedFactor(session.user.id),
        roleLabel: ROLE_LABEL[profile?.admin_role as AdminRole] ?? 'staff',
      })
    : null
  const heading = staffCopy?.heading ?? (ticket && !mustChange ? 'Choose a new password' : 'Choose your own password')
  const subtext =
    staffCopy?.subtext ??
    (ticket && !mustChange
      ? 'Set a new password for your account. You will use it the next time you sign in.'
      : 'You signed in with a temporary password that somebody else generated. Replace it now — it stops working once you do.')

  // An imported tutor goes on to claim their profile; anyone else (staff) goes
  // to their dashboard.
  const isImportedTutor = admin
    ? !!(
        await admin
          .from('tutor_profiles')
          .select('id')
          .eq('id', session.user.id)
          .eq('imported', true)
          .is('claimed_at', null)
          .maybeSingle()
      ).data
    : false

  return (
    <main className="flex min-h-screen flex-col bg-tm-bg p-4 text-slate-700 sm:p-6">
      <Breadcrumbs items={[{ label: 'Change your password' }]} />
      <div className="flex flex-1 items-center justify-center">
      <div className="w-full max-w-md space-y-5 rounded-3xl border border-gray-200 bg-white p-6 shadow-xl sm:p-8">
        <div className="space-y-2 text-center">
          <p className="text-xl font-black text-tm-navy">
            Tutor<span className="text-tm-red">Mint</span>
          </p>
          <h1 className="text-lg font-black text-tm-navy">{heading}</h1>
          <p className="text-xs leading-relaxed text-gray-500">{subtext}</p>
        </div>

        <PasswordForm next={isImportedTutor ? '/tutor/claim' : isStaff ? afterPasswordNext({ isStaff, next: next ?? null, home: '/admin' }) : (next ?? null)} />
      </div>
      </div>
    </main>
  )
}
