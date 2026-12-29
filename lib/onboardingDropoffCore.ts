// lib/onboardingDropoffCore.ts
//
// PR-42 Part D: "Where unpaid tutors stopped" (Insights) and the People filter
// "Stopped at: <step>" — ONE rule, pure, test:pr42. A tutor's stop is the
// shared onboarding rule's first unfinished step (lib/onboardingStopCore
// stoppedAtStep — the same facts and split the onboarding screens use, the
// tutor's own split from 1 Jan 2027), folded into the steps a tutor sees, in
// the order of the flow. Unpaid tutors only; every required step done = they
// stopped at the fee screen.

import { DAY_MS } from '@/lib/overviewTrendCore'

export const DROPOFF_STEPS = [
  { key: 'email', label: 'Email not confirmed' },
  { key: 'mobile', label: 'Mobile not verified' },
  { key: 'gender', label: 'Gender' },
  { key: 'city', label: 'City and areas' },
  { key: 'subjects', label: 'Levels and subjects' },
  { key: 'jobtype', label: 'Job type' },
  { key: 'fee', label: 'Expected fee' },
  { key: 'experience', label: 'Experience' },
  { key: 'degree', label: 'Education' },
  { key: 'availability', label: 'Availability' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'photo', label: 'Photo' },
  { key: 'selfie', label: 'Selfie' },
  { key: 'cnic_number', label: 'CNIC number' },
  { key: 'cnic_photos', label: 'CNIC photos' },
  { key: 'tagline', label: 'Tagline and bio' },
  { key: 'fee_screen', label: 'Fee screen' },
] as const

export type DropoffKey = (typeof DROPOFF_STEPS)[number]['key']
export const DROPOFF_LABEL = Object.fromEntries(DROPOFF_STEPS.map((s) => [s.key, s.label])) as Record<DropoffKey, string>

/** The stop key (lib/onboardingStopCore stoppedAtStep) → the step a tutor sees. */
export function dropoffStep(stopped: string | null | undefined): DropoffKey {
  switch (stopped) {
    case 'email':
    case 'mobile':
    case 'gender':
    case 'jobtype':
    case 'fee':
    case 'experience':
    case 'degree':
    case 'availability':
    case 'whatsapp':
    case 'photo':
    case 'selfie':
    case 'cnic_number':
    case 'cnic_photos':
    case 'tagline':
      return stopped
    case 'city':
    case 'area':
      return 'city'
    case 'level':
    case 'subjects':
      return 'subjects'
    case 'contact':
      return 'whatsapp'
    default:
      // 'verify', 'name' or every required step done: the fee screen.
      return 'fee_screen'
  }
}

export type DropoffWindow = 'today' | 'last7' | 'last30'
export const DROPOFF_WINDOWS: { key: DropoffWindow; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'last7', label: 'Last 7 days' },
  { key: 'last30', label: 'Last 30 days' },
]

const PKT_OFFSET_MS = 5 * 60 * 60 * 1000
/** Pakistan midnight today, in ms. */
function pktTodayStart(nowMs: number): number {
  return Math.floor((nowMs + PKT_OFFSET_MS) / DAY_MS) * DAY_MS - PKT_OFFSET_MS
}
/** Sign-up windows, Pakistan days: today; today + the 6 / 29 full days before. */
export function dropoffSince(w: DropoffWindow, nowMs: number): number {
  const t = pktTodayStart(nowMs)
  return w === 'today' ? t : w === 'last7' ? t - 6 * DAY_MS : t - 29 * DAY_MS
}

export type DropoffRow = { key: DropoffKey; label: string; count: number; pct: number }
export type DropoffReport = { window: DropoffWindow; total: number; rows: DropoffRow[] }

/** The counts per step, in step order, with % of the unpaid tutors who signed
 *  up in the window (whole numbers; 0 when there are none). */
export function dropoffReport(
  tutors: { signedUpAt: string; feePaid: boolean; stop: DropoffKey }[],
  w: DropoffWindow,
  nowMs: number,
): DropoffReport {
  const since = dropoffSince(w, nowMs)
  const inWin = tutors.filter((t) => !t.feePaid && Date.parse(t.signedUpAt) >= since && Date.parse(t.signedUpAt) <= nowMs)
  const total = inWin.length
  const rows = DROPOFF_STEPS.map((s) => {
    const count = inWin.filter((t) => t.stop === s.key).length
    return { key: s.key, label: s.label, count, pct: total ? Math.round((count / total) * 100) : 0 }
  })
  return { window: w, total, rows }
}
