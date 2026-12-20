'use client'

import { createContext, useContext } from 'react'
import { usePathname } from 'next/navigation'

import { partnerEditsPath } from '@/lib/adminAccessCore'

// View-only admin screens (owner, 13 Oct 2026): the Partner — shown as "Project
// Manager" — edits tutors, parents and tuitions, and can open but not change
// everything else.
//
// PRESENTATION ONLY. The rule itself is enforced on the server — checkAdminRole
// answers 403 to a Partner on every non-GET request for an area whose access
// list does not name the role (lib/adminAccessCore roleMayWrite), and the
// database write policies for those areas exclude the role (migration 170).
// This file only hides the controls that would write, so a Partner is not
// offered a door that is locked:
//
//   useAdminReadOnly()   true when THIS session cannot change THIS page
//   <WriteOnly>…         renders its children only when the session can write
//
// The layout provides the flag once for the whole admin area; which pages are
// view-only comes from the page's own address (partnerEditsPath).

const PartnerContext = createContext(false)
// Owner-only approvals (owner, 15 Oct 2026): true only for the Owner account.
// Presentation only — every approval route refuses other roles
// (lib/ownerGuard refuseUnlessOwnerApproval) and migration 176 refuses a
// direct database write.
const ApproveContext = createContext(false)
// Staff links (owner, 23 Oct 2026): the signed-in staff member's code, added
// to every tutormint.org link they copy or send. Null for staff with no code
// (the site Owner, a Project Manager).
const StaffRefContext = createContext<string | null>(null)
// Document decisions (owner, 5 Nov 2026): 'owner', 'staff' (Backend Support,
// within lib/docDecisionCore) or null. Presentation only — the review routes
// apply the same rule (lib/docDecisionGate).
const DocDeciderContext = createContext<'owner' | 'staff' | null>(null)
// CNIC number Show/Hide (owner, 16 Nov 2026): document reviewers — Owner,
// Project Manager, Backend Support (lib/cnicRevealCore mayRevealCnic). The
// reveal route applies the same rule and logs every Show.
const CnicRevealContext = createContext(false)
// PR-35: the session may download a tutor's status image (SCREEN_ACCESS.statusImage).
const StatusImageContext = createContext(false)

export const PARTNER_VIEW_ONLY_TEXT = 'View only. Your account cannot change this.'

export function AdminReadOnlyProvider({
  readOnly,
  canApprove = false,
  refCode = null,
  docDecider = null,
  cnicReveal = false,
  statusImage = false,
  children,
}: {
  readOnly: boolean
  /** The session may approve or reject (the Owner only). */
  canApprove?: boolean
  /** The signed-in staff member's code, or null. */
  refCode?: string | null
  /** Who may decide identity documents in this session. */
  docDecider?: 'owner' | 'staff' | null
  /** The session may press Show on a CNIC number (document reviewers). */
  cnicReveal?: boolean
  /** The session may download a status image (Owner, Project Manager, Backend Support). */
  statusImage?: boolean
  children: React.ReactNode
}) {
  return (
    <PartnerContext.Provider value={readOnly}>
      <ApproveContext.Provider value={canApprove}>
        <StaffRefContext.Provider value={refCode}>
          <DocDeciderContext.Provider value={docDecider}>
            <CnicRevealContext.Provider value={cnicReveal}>
              <StatusImageContext.Provider value={statusImage}>{children}</StatusImageContext.Provider>
            </CnicRevealContext.Provider>
          </DocDeciderContext.Provider>
        </StaffRefContext.Provider>
      </ApproveContext.Provider>
    </PartnerContext.Provider>
  )
}

/** True for document reviewers (Owner, Project Manager, Backend Support). */
export function useCanRevealCnic(): boolean {
  return useContext(CnicRevealContext)
}

/** 'owner', 'staff' (Backend Support) or null: who may decide a document here. */
export function useDocDecider(): 'owner' | 'staff' | null {
  return useContext(DocDeciderContext)
}

/** PR-35: may this session download a status image? (The route decides too.) */
export function useCanStatusImage(): boolean {
  return useContext(StatusImageContext)
}

/** The signed-in staff member's code (for ?ref on copied and sent links), or null. */
export function useStaffRefCode(): string | null {
  return useContext(StaffRefContext)
}

/** True only for the Owner: approve / reject / re-upload / unlock / CNIC number
 *  / rotate / crop controls render only then. */
export function useCanApprove(): boolean {
  return useContext(ApproveContext)
}

/** Renders its children only for the Owner; everyone else sees `fallback`. */
export function ApproveOnly({ children, fallback = null }: { children: React.ReactNode; fallback?: React.ReactNode }) {
  return useCanApprove() ? <>{children}</> : <>{fallback}</>
}

/** The line shown where approval buttons would be, for every role but the Owner. */
export const OWNER_ONLY_LINE = 'View only — approvals are made by the Owner.'

export function OwnerOnlyNote({ className = '' }: { className?: string }) {
  return <p className={`text-[11px] font-bold text-gray-600 ${className}`}>{OWNER_ONLY_LINE}</p>
}

/** True when this admin session cannot change anything on the current page. */
export function useAdminReadOnly(): boolean {
  const limited = useContext(PartnerContext)
  const pathname = usePathname()
  return limited && !partnerEditsPath(pathname)
}

/** Renders its children only when this admin session may change things here. */
export function WriteOnly({ children, fallback = null }: { children: React.ReactNode; fallback?: React.ReactNode }) {
  return useAdminReadOnly() ? <>{fallback}</> : <>{children}</>
}

/** One line shown in place of a write-only screen (Bulk import, a new post…). */
export function ViewOnlyNotice({ what }: { what?: string }) {
  return (
    <p className="rounded-2xl border border-gray-200 bg-white p-4 text-center text-xs font-bold text-tm-navy">
      {what ? `${what} — ` : ''}View only. Nothing can be changed here from your account.
    </p>
  )
}

/** The small "View only" chip a view-only screen shows at its top. */
export function ViewOnlyChip() {
  if (!useAdminReadOnly()) return null
  return (
    <p className="mb-3 inline-flex items-center rounded-full bg-tm-tint-navy px-3 py-1 text-[11px] font-bold text-tm-navy">
      View only — you can open and read this page; buttons that change things are switched off for your account.
    </p>
  )
}
