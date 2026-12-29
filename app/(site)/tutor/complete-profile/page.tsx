import { redirect } from 'next/navigation'
import { isDocsLocked } from '@/lib/docPeriodRead'

import { getSupportContact, whatsappHref, formatSupportWhatsApp } from '@/lib/support'
import { onboardingFacets } from '@/lib/openJobCounts'
import { manualInstructions } from '@/lib/payments/manual'
import { checkoutMethodsOf, getGatewaySettings } from '@/lib/payments/gatewaySettings'
import { smsDeliverable } from '@/lib/sms'
import { createClient } from '@/lib/supabase/server'
import { getOnboardingMode } from '@/lib/onboardingModeServer'
import { showNewOnboarding } from '@/lib/onboardingMode'
import CompleteProfileFlow from '@/components/tutor/CompleteProfileFlow'
import NewOnboardingFlow from '@/components/tutor/NewOnboardingFlow'
import { stepFromParam } from '@/lib/onboarding/missingItems'
import { loadTutorSplit } from '@/lib/onboardingSettings'

// The tutor completion flow (PR 4 §1). The old step-tab form is retired; this is
// the SAME tap-tap gap flow /tutor/onboarding renders. A server component only so
// it can read the demand facets (service role) and the support contact
// (app_settings + env, never hardcoded) — the Mobile step needs the SAME
// WhatsApp/email fallback /verify-phone has, so a tutor who cannot receive a code
// is never stuck. Everything interactive lives in CompleteProfileFlow.

export const dynamic = 'force-dynamic'

export default async function CompleteProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ step?: string; pay?: string; only?: string }>
}) {
  // Preserve the full path + query in `next` so a logged-out deep link like
  // ?step=city survives the sign-in round trip (owner PR5a §1.6).
  const { step, pay, only } = await searchParams
  const self = `/tutor/complete-profile${step ? `?step=${encodeURIComponent(step)}${only === '1' ? '&only=1' : ''}` : ''}`

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect(`/login?next=${encodeURIComponent(self)}`)

  const { data: profile } = await supabase.from('profiles').select('role, admin_role').eq('id', user.id).maybeSingle()
  if (profile?.role !== 'tutor') redirect('/')
  // PR-42: paused for missing documents.
  if (await isDocsLocked(user.id)) redirect('/account/documents')
  const newFlow = showNewOnboarding(await getOnboardingMode(), !!profile?.admin_role)

  const support = await getSupportContact()
  const waHref = whatsappHref(
    support.whatsapp,
    "Assalam-o-Alaikum, I can't verify my mobile number on TutorMint while completing my profile. Please help.",
  )
  // Demand ordering for the chips; null (no service role) degrades to the curated
  // city/area/job-title lists inside the flow, not a broken screen.
  const facets = await onboardingFacets()
  const manual = await manualInstructions()
  const methods = checkoutMethodsOf(await getGatewaySettings())
  // PR-42: this tutor's own split (no CNIC before the fee from 1 Jan 2027).
  const split = await loadTutorSplit(user.id)

  if (newFlow) {
    return <NewOnboardingFlow seed={user.id} initialStep={stepFromParam(step)} smsAvailable={smsDeliverable()} helpWaHref={whatsappHref(support.whatsapp, "Assalam-o-Alaikum, I need help choosing my subjects on TutorMint.")} payFailed={pay === 'failed'} split={split} only={only === '1' && !!stepFromParam(step)} />
  }

  return (
    <CompleteProfileFlow
      facets={facets}
      support={{
        waHref,
        waDisplay: support.whatsapp ? formatSupportWhatsApp(support.whatsapp) : null,
        email: support.email,
      }}
      seed={user.id}
      smsAvailable={smsDeliverable()}
      manual={manual}
      methods={methods}
      newFlow={newFlow}
      split={split}
    />
  )
}
