import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { badgesForPlan } from '@/lib/planBadges'
import { verifiedBadgeOkOne } from '@/lib/badgeFacts'
import { absoluteUrl } from '@/lib/siteUrl'
import { cvQrDataUri } from '@/lib/cv/assets'
import { resolveSubjectLabels } from '@/lib/social/data'
import { isSocialFormat } from '@/lib/social/copy'
import { croppedPortrait } from '@/lib/social/crop'
import { silhouetteDataUri } from '@/lib/social/avatars'
import { brandLockupDataUri, brandMonogramDataUri } from '@/lib/covers/assets'

import { renderSocialBanner, type BannerTutor } from '@/app/api/admin/social/image/render'
import { formatName } from '@/lib/formatName'

// The tutor's own "You're Verified" success card, rendered on demand for the
// authenticated tutor from their OWN listed profile.
//
// tutor_directory holds only LISTED tutors, so a row here IS the check that this
// tutor may be promoted at all. It carries the same fixed brand band as every
// other social creative (wordmark, tagline once, site, handles, QR of their own
// profile) — see ./render.tsx.

export const runtime = 'nodejs'

export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return new Response('Sign in.', { status: 401 })

  const url = new URL(request.url)
  const format = url.searchParams.get('format') ?? 'square'
  const headline = (url.searchParams.get('headline') ?? "You're Verified!").slice(0, 90)
  if (!isSocialFormat(format)) return new Response('Unknown format.', { status: 400 })

  const admin = createAdminClient()
  if (!admin) return new Response('Server not configured.', { status: 503 })

  const { data: tutor } = await admin
    .from('tutor_directory')
    .select('id, slug, full_name, headline, city, area, rating_avg, rating_count, avatar_url, experience_years, teaching_mode, degrees')
    .eq('id', user.id)
    .maybeSingle()

  if (!tutor) return new Response('Not listed yet.', { status: 404 })
  // #46 — the name on the card goes through the one shared formatter.
  ;(tutor as Record<string, unknown>).full_name = formatName(tutor.full_name as string | null)

  const [{ data: sub }, subjects, { data: own }] = await Promise.all([
    admin
      .from('subscriptions')
      .select('plan_code')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .gt('expires_at', new Date().toISOString())
      .limit(1)
      .maybeSingle(),
    resolveSubjectLabels(admin, user.id, 3),
    // The profile gender picks the grey silhouette when the photo is hidden (the
    // view already returns no photo then) — owner, 21 Oct 2026.
    admin.from('tutor_profiles').select('gender, show_avatar').eq('id', user.id).maybeSingle(),
  ])
  ;(tutor as Record<string, unknown>).gender = (own?.gender as string | null) ?? null
  if (own?.show_avatar === false) (tutor as Record<string, unknown>).avatar_url = null

  const profileUrl = absoluteUrl(`/tutor/${tutor.slug as string}`)
  const [qrDataUri, logoDataUri, logoLockupDataUri] = await Promise.all([cvQrDataUri(profileUrl), brandMonogramDataUri(), brandLockupDataUri()])
  const avatar = (tutor as Record<string, unknown>).avatar_url as string | null
  ;(tutor as Record<string, unknown>).avatar_url = await croppedPortrait(avatar || silhouetteDataUri(own?.gender as string | null))
  // PR105-B §1 — the Verified badge needs staff-approved CNIC+photo+selfie. The
  // dashboard only offers this card to a tutor who holds the badge, so this is
  // belt-and-braces.
  const verifiedOk = await verifiedBadgeOkOne(user.id)

  return renderSocialBanner({
    tutor: tutor as unknown as BannerTutor,
    badges: badgesForPlan((sub?.plan_code as string) ?? null, true, verifiedOk),
    subjects,
    format,
    template: 'success',
    qrDataUri,
    profileUrl,
    headline,
    successKind: 'verified',
    logoDataUri,
    logoLockupDataUri,
    verified: verifiedOk,
  })
}
