import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'

import AdminSearch from '@/components/admin/AdminSearch'
import AdminShell from '@/components/admin/AdminShell'
import AdminSignOut from '@/components/admin/AdminSignOut'
import BridgeBanner from '@/components/admin/BridgeBanner'
import NotificationBell from '@/components/notifications/NotificationBell'
import { getAdminActor, alwaysNeedsTwoFactor, roleBadge, roleSatisfies, SCREEN_ACCESS, type AdminActor } from '@/lib/adminAuth'
import { seesAllRows, seesInsights } from '@/lib/staffAllRows'
import { canApprove, screenOpenFor } from '@/lib/adminAccessCore'
import { mayRevealCnic } from '@/lib/cnicRevealCore'
import { docDecider } from '@/lib/docDecisionCore'
import { AdminReadOnlyProvider, ViewOnlyChip } from '@/components/admin/ReadOnly'
import { senderRefCode } from '@/lib/staffSignups'
import { NAV_GROUPS, type NavGroup } from '@/lib/adminNav'
import { unreadCount } from '@/lib/notificationFeed'
import { readSummary } from '@/lib/adminSummary'
import { navBadgesFrom, type BadgesPayload } from '@/lib/adminSummaryCore'
import { createClient } from '@/lib/supabase/server'
import { mfaState, inMfaGrace } from '@/lib/adminMfa'
import MfaGate from '@/components/admin/MfaGate'

// Sidebar count badges (owner PR9 §6.5; one read since 1 Nov 2026): worked out
// by lib/adminSummary every minute something changes (at least every 10
// minutes) and read here as ONE row — they used to cost every admin page 226
// database calls and ~2 s. The same keys and role checks as before
// (lib/adminSummaryCore navBadgesFrom); a zero shows no badge.
async function navBadges(actor: AdminActor): Promise<Record<string, number>> {
  const b = (await readSummary(['badges'])).get('badges')?.payload as BadgesPayload | undefined
  if (!b) return {}
  return navBadgesFrom(b, actor, {
    followUps: roleSatisfies(actor.adminRole, SCREEN_ACCESS.unpaidSignups),
    paidTutors: roleSatisfies(actor.adminRole, SCREEN_ACCESS.paidTutors),
    parentFollowUps: roleSatisfies(actor.adminRole, SCREEN_ACCESS.signups),
    users: roleSatisfies(actor.adminRole, SCREEN_ACCESS.usersView),
    waUpdates: roleSatisfies(actor.adminRole, SCREEN_ACCESS.waUpdates),
    // PR-12: the Owner and Project Managers by role, granted accounts by id.
    interestAll: await seesAllRows(actor, SCREEN_ACCESS.interestInboxAll),
    appsAll: await seesAllRows(actor, SCREEN_ACCESS.applicationsAll),
    interestOwn: roleSatisfies(actor.adminRole, SCREEN_ACCESS.interestInbox),
  })
}

// Server gate for the whole /admin subtree, plus the shell.
//
// role='admin' plus a non-null admin_role, both settable only by SQL --
// 14_handle_new_user.sql refuses to mint an admin from signup metadata. This
// replaced a client-side password prompt whose literals shipped in the browser
// bundle and which localStorage could bypass.
//
// The nav lists only the screens this admin_role may open, and a group whose
// items were all filtered out does not render at all. Every screen and every
// mutation route re-checks independently: hiding a link is presentation, never
// the control.
//
// The page title and breadcrumbs come from the @pagehead slot rather than from
// here -- see that file for why a layout cannot know its own URL.

export default async function AdminLayout({
  children,
  pagehead,
}: {
  children: React.ReactNode
  pagehead: React.ReactNode
}) {
  const actor = await getAdminActor()

  // Not an admin: the existence of this area is not worth advertising.
  if (!actor) redirect('/')

  // Two-factor gate (PR49 §2). Every staff account must set up an authenticator
  // and enter a code each sign-in. This is the ONE place it is decided, so the
  // panel is shown only to a verified session; the enrol/verify screen renders
  // in place of it otherwise, and cannot lock itself out. A staff member with no
  // factor keeps working during the grace window (mid-deploy) and enrols after.
  const supabase = await createClient()
  const mfa = await mfaState(supabase)
  if (mfa === 'unverified') return <MfaGate mode="verify" email={actor.email} />
  // Every staff role ALWAYS needs two-factor (owner, 15 Oct 2026; it was the
  // Partner only) — never a grace window: until it is set
  // up, every admin page shows the setup screen.
  // The Partner edits tutors, parents and tuitions and views everything else
  // (owner, 13 Oct 2026). Which pages are view-only is decided per page address
  // in components/admin/ReadOnly; the server refuses the writes regardless.
  const readOnly = actor.adminRole === 'partner'
  if (mfa === 'none' && (alwaysNeedsTwoFactor(actor.adminRole) || !inMfaGrace())) return <MfaGate mode="setup" email={actor.email} />

  // PR-16: the named account on the Insights grant sees the Insights item too.
  const insightsGranted = await seesInsights(actor)
  const groups: NavGroup[] = NAV_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter(
      (i) => !i.screen || screenOpenFor(actor.adminRole, i.screen, SCREEN_ACCESS[i.screen]) || (i.screen === 'insights' && insightsGranted),
    ),
  })).filter((g) => g.items.length > 0)

  const jar = await cookies()
  const [unread, badges, refCode] = await Promise.all([unreadCount(), navBadges(actor), senderRefCode(actor.id)])

  // The header "Find a member" box commits to /admin/users, which tuitions_staff
  // cannot open (server-refused). Hide it for that role so it isn't offered a
  // door that is locked (PR106-H3 §4).
  const showMemberSearch = actor.adminRole !== 'tuitions_staff'

  return (
    <AdminShell
      groups={groups}
      badges={badges}
      initialCollapsed={jar.get('tm_admin_nav')?.value === 'collapsed'}
      // The badge: "Project Manager" for the Owner and the Partner, "Admin" for
      // every other staff role (owner, 13 Oct 2026). Rights never depend on it.
      roleLabel={roleBadge(actor.adminRole)}
      email={actor.email}
      pageHead={pagehead}
      search={showMemberSearch ? <AdminSearch /> : null}
      bell={
        <NotificationBell
          userId={actor.id}
          initialUnread={unread}
          emptyHint="Your account has nothing waiting. Member reports and queues are in the sidebar."
          emptyAction={{ label: 'Open reports', href: '/admin/reports' }}
        />
      }
      signOut={<AdminSignOut tone="light" />}
      banner={
        <>
          <BridgeBanner />
          {readOnly && (
            <p className="border-b border-tm-navy/10 bg-tm-tint-navy px-4 py-2 text-center text-[11px] font-bold text-tm-navy">
              You can edit tutors, parents and tuitions. Every other page is view only for your account.
            </p>
          )}
        </>
      }
    >
      <AdminReadOnlyProvider readOnly={readOnly} canApprove={canApprove(actor.adminRole)} refCode={refCode} docDecider={docDecider(actor.adminRole)} cnicReveal={mayRevealCnic(actor.adminRole)} statusImage={roleSatisfies(actor.adminRole, SCREEN_ACCESS.statusImage)}>
        <ViewOnlyChip />
        {children}
      </AdminReadOnlyProvider>
    </AdminShell>
  )
}
