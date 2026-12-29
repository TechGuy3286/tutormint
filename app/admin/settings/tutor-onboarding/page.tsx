import { requireOwnerOnly } from '@/lib/adminAuth'
import { loadOnboardingSplit } from '@/lib/onboardingSettings'
import { SETTING_ROWS } from '@/lib/onboardingSettingsCore'
import OnboardingStepsForm from './OnboardingStepsForm'
import DocsDueForm from './DocsDueForm'
import { loadDocsDueDays } from '@/lib/docPeriod'

// Admin → Settings → Tutor onboarding (PR-35 Part A). STRICTLY the single
// Owner: every other role, the Project Managers included, never sees the menu
// item and is sent away from this page; the API answers them 403 and the
// database refuses their write. One switch per step: "Before fee" (needed
// before paying the Verification Fee) or "After fee" (done later from the
// dashboard). The order of the steps never changes.

export const dynamic = 'force-dynamic'

export default async function TutorOnboardingSettingsPage() {
  await requireOwnerOnly()
  const [split, docsDueDays] = await Promise.all([loadOnboardingSplit(), loadDocsDueDays()])
  return (
    <div className="mx-auto max-w-2xl space-y-5" data-onboarding-settings="">
      <header className="space-y-1">
        <h1 className="text-lg font-black text-tm-navy">Tutor onboarding</h1>
        <p className="text-xs text-gray-600">
          Choose which steps a tutor must finish before paying the Verification Fee (Before fee) and which they can finish
          later from their dashboard (After fee). The order of the steps never changes. The Verified badge and Google
          need every Before-fee step done (or an approved CNIC). Tutors who already paid are never sent back to onboarding.
        </p>
      </header>
      <OnboardingStepsForm initial={split} rows={[...SETTING_ROWS]} />
      <DocsDueForm initial={docsDueDays} />
    </div>
  )
}
