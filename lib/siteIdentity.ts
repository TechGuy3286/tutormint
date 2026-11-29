// lib/siteIdentity.ts
//
// Who TutorMint is, said once (owner, 13 Oct 2026). Every page title, meta
// description, JSON-LD block, the About page, the FAQ's first group and
// /llms.txt read from here, so the site describes itself the same way
// everywhere: a two-sided platform — parents find tutors, tutors find tuitions.
//
// PURE: no database, no server-only import, so server pages, route handlers and
// the tests all read it. The two facts an owner can change without a deploy
// (support number and email) are read by their own loaders (lib/support) and
// passed in where they are shown; the values here are the same fallbacks those
// loaders use.
//
// HONEST ONLY: nothing here is a number, a rating or a promise. A count shown
// anywhere is computed from the database by the page that shows it.

import { SITE_URL, absoluteUrl } from '@/lib/siteUrl'
import { POST_TUITION_HREF } from '@/lib/signupLinks'
import { SUPPORT_EMAIL_FALLBACK, SUPPORT_PHONE_SCHEMA, SUPPORT_WHATSAPP_DISPLAY } from '@/lib/supportContacts'

export const SITE_NAME = 'TutorMint'

/** The tagline, exactly. */
export const SITE_TAGLINE = 'Free to join. Verified tutors. Contact tutors directly.'

/** The one-sentence description — the homepage meta description and the Organization description. */
export const SITE_DESCRIPTION =
  'TutorMint connects parents with verified home and online tutors across Pakistan, and helps tutors find tuitions — free to join, and you contact tutors directly.'

/** The same thing, one sentence for each side. */
export const SITE_TWO_SIDED = {
  parents:
    'Parents, schools and academies browse verified home and online tutors by subject, level, city, area, gender and teaching mode, post a tuition free, and contact tutors directly.',
  tutors:
    'Tutors get verified, build a public profile with their subjects, levels and areas, and apply to tuition and teaching jobs across Pakistan.',
}

/** The logo lockup (mark + wordmark, no tagline line) — the clean file made by
 *  scripts/build-clean-logos.ts (owner, 14 Oct 2026). The header, the
 *  Organization and publisher logo and composed covers all use it. */
export const SITE_LOGO_PATH = '/brand/tutormint-logo.png'
export const SITE_LOGO_SIZE = { width: 2048, height: 752 } as const
/** The same lockup for dark surfaces (the footer). */
export const SITE_LOGO_DARK_PATH = '/brand/tutormint-logo-dark.png'

/** What the platform offers, as short plain phrases. */
export const SITE_FEATURES: string[] = [
  'Verified tutors — CNIC and photo checked by staff',
  'Browse tutors by subject, level, city, area, gender and teaching mode',
  'Parents post a tuition free and tutors apply',
  'Contact tutors directly',
  'Notify me when a matching tutor joins',
  'Tuition jobs for tutors across Pakistan',
  'Verified tutor profiles with subjects, levels and areas',
  'WhatsApp support',
  'Guides for parents and tutors (blog)',
]

/** How it works, three or four steps for each side. */
export const SITE_HOW_IT_WORKS = {
  parents: [
    'Browse tutors free — no account needed.',
    'Verify your mobile number to post a tuition, message a tutor or request a demo lesson.',
    'Read profiles, compare, and talk to the tutor directly.',
    'Agree the fee directly with the tutor.',
  ],
  tutors: [
    'Sign up free and set your subjects, levels, city and areas.',
    'Get verified: pay the one-time Verification Fee and send your CNIC, a profile photo and a selfie.',
    'Apply to tuition and teaching jobs that match you.',
    'Agree your fee directly with parents.',
  ],
}

/** The pages that explain the site, for /llms.txt and the About page. */
export const SITE_KEY_PATHS: { label: string; path: string }[] = [
  { label: 'Find tutors', path: '/browse/tutors' },
  { label: 'Tuition and teaching jobs', path: '/browse/tuitions' },
  { label: 'About TutorMint', path: '/about' },
  { label: 'Questions and answers', path: '/faq' },
  { label: 'Membership plans', path: '/membership-plans' },
  { label: 'Guides for parents and tutors', path: '/blog' },
  { label: 'Support', path: '/support' },
  { label: 'Sign up', path: '/register' },
]

/** The homepage H1 (owner-approved, 13 Oct 2026), in its two lines. */
export const HOME_H1_LINES = ['Find verified tutors in Pakistan', '— or find tuitions as a tutor'] as const
export const HOME_H1 = HOME_H1_LINES.join(' ')

/** The two cards under the homepage buttons (owner-approved, 13 Oct 2026). */
export const HOME_CARDS: { title: string; points: string[]; links: { label: string; href: string }[] }[] = [
  {
    title: 'For parents',
    points: ['Find verified tutors free', 'Post a tuition free', 'Contact tutors directly'],
    links: [
      { label: 'Browse tutors', href: '/browse/tutors' },
      { label: 'Post a tuition', href: POST_TUITION_HREF },
    ],
  },
  {
    title: 'For tutors',
    points: ['Get verified', 'Find tuitions near you', 'Free profile'],
    links: [
      { label: 'Become a tutor', href: '/register' },
      { label: 'Tuition jobs', href: '/browse/tuitions' },
    ],
  },
]

/** The plain links beside the homepage's city and tutor-page links. */
export const HOME_MORE_LINKS: { label: string; href: string }[] = [
  { label: 'Browse tutors', href: '/browse/tutors' },
  { label: 'Post a tuition', href: POST_TUITION_HREF },
  { label: 'Become a tutor', href: '/register' },
  { label: 'Blog', href: '/blog' },
]

/** The default page title, for any page that sets none of its own. No claim
 *  the site cannot prove (owner, 14 Oct 2026). */
export const SITE_DEFAULT_TITLE = `${SITE_NAME} — Verified Tutors & Tuition Jobs in Pakistan`

/** Titles that name both sides. */
export const HOME_TITLE = `Verified Tutors & Tuition Jobs in Pakistan | ${SITE_NAME}`

/**
 * TutorMint's Google Business Profile (owner, 24 Nov 2026 — PR-20 A.3). A
 * public page, not a secret; GOOGLE_BUSINESS_URL may override it. Shown as
 * "Find us on Google" (/contact, /about), as the Google icon in the footer,
 * and in the Organization structured data's sameAs.
 */
export function googleBusinessUrl(): string {
  const v = (process.env.GOOGLE_BUSINESS_URL ?? '').trim()
  return /^https:\/\//i.test(v) ? v : 'https://www.google.com/maps?cid=5971264103239707525'
}

/** "Leave us a review on Google": GOOGLE_REVIEW_URL when set (a write-review
 *  link), else the profile itself, where the Reviews tab is one tap away. */
export function googleReviewUrl(): string {
  const v = (process.env.GOOGLE_REVIEW_URL ?? '').trim()
  return /^https:\/\//i.test(v) ? v : googleBusinessUrl()
}

/**
 * Where TutorMint is, as shown anywhere public (PR-20): the city only — never a
 * street address. We work online and do not receive visitors.
 */
export const PUBLIC_LOCATION = 'Lahore'
export const WORK_ONLINE_LINE = 'We work online. Please contact us on WhatsApp or email.'

/**
 * WhatsApp support hours (PR-24, owner): Monday to Saturday, 9 am – 9 pm
 * Pakistan time, Sunday closed — as on the Google Business Profile. Shown on
 * /contact and in the Organization contactPoint (`SUPPORT_HOURS_SPEC`).
 */
export const SUPPORT_HOURS_LINE = 'WhatsApp support: Mon–Sat, 9 am–9 pm (Sunday closed)'
export const SUPPORT_HOURS_SPEC = {
  '@type': 'OpeningHoursSpecification',
  dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  opens: '09:00',
  closes: '21:00',
} as const

/** The social profiles that actually exist (an unset handle emits nothing),
 *  plus the Google Business Profile (PR-20). */
export function socialProfiles(): string[] {
  return [
    process.env.SOCIAL_FACEBOOK,
    process.env.SOCIAL_INSTAGRAM,
    process.env.SOCIAL_YOUTUBE,
    process.env.SOCIAL_X,
    process.env.SOCIAL_TIKTOK,
    googleBusinessUrl(),
  ]
    .map((u) => (u ?? '').trim())
    .filter((u) => /^https?:\/\//i.test(u))
}

export const ORGANIZATION_ID = `${SITE_URL}/#organization`
export const WEBSITE_ID = `${SITE_URL}/#website`

export const siteIdentity = {
  name: SITE_NAME,
  url: SITE_URL,
  logo: absoluteUrl(SITE_LOGO_PATH),
  tagline: SITE_TAGLINE,
  description: SITE_DESCRIPTION,
  twoSided: SITE_TWO_SIDED,
  features: SITE_FEATURES,
  howItWorks: SITE_HOW_IT_WORKS,
  areaServed: 'Pakistan',
  /** Fallbacks; the live values come from lib/support (app_settings first). */
  supportWhatsappDisplay: SUPPORT_WHATSAPP_DISPLAY,
  supportPhoneSchema: SUPPORT_PHONE_SCHEMA,
  supportEmail: SUPPORT_EMAIL_FALLBACK,
  keyPaths: SITE_KEY_PATHS,
} as const

/** The public Post your tuition page (owner, 28 Oct 2026). */
export const POST_TUITION_PAGE = '/post-tuition'

/** The city tuition-jobs pages /llms.txt names (the four biggest cities). */
export const LLMS_CITY_PAGES: { name: string; slug: string }[] = [
  { name: 'Lahore', slug: 'lahore' },
  { name: 'Karachi', slug: 'karachi' },
  { name: 'Islamabad', slug: 'islamabad' },
  { name: 'Rawalpindi', slug: 'rawalpindi' },
]

/** /llms.txt — plain text, no personal data, no prices (owner, 28 Oct 2026). */
export function llmsText(): string {
  const lines = [
    `# ${SITE_NAME}`,
    '',
    `> ${SITE_DESCRIPTION}`,
    '',
    `Tagline: ${SITE_TAGLINE}`,
    `Area served: Pakistan`,
    '',
    '## For parents, schools and academies',
    SITE_TWO_SIDED.parents,
    ...SITE_HOW_IT_WORKS.parents.map((s, i) => `${i + 1}. ${s}`),
    '',
    '## For tutors',
    SITE_TWO_SIDED.tutors,
    ...SITE_HOW_IT_WORKS.tutors.map((s, i) => `${i + 1}. ${s}`),
    '',
    '## What TutorMint offers',
    ...SITE_FEATURES.map((f) => `- ${f}`),
    '',
    '## Key pages',
    ...SITE_KEY_PATHS.map((p) => `- [${p.label}](${absoluteUrl(p.path)})`),
    `- [Post your tuition (free)](${absoluteUrl(POST_TUITION_PAGE)})`,
    `- [Sitemap](${absoluteUrl('/sitemap.xml')})`,
    '',
    '## Tuition jobs by city',
    ...LLMS_CITY_PAGES.map((c) => `- [Tuition jobs in ${c.name}](${absoluteUrl(`/tuition-jobs/${c.slug}`)})`),
    '',
    '## Costs',
    'Joining and browsing are free. Tutors pay a one-time Verification Fee to get verified, and optional membership plans add more applications and contact options. Current details are on the membership plans page:',
    `- [Membership plans](${absoluteUrl('/membership-plans')})`,
    '',
    '## Support',
    `WhatsApp: ${SUPPORT_WHATSAPP_DISPLAY}`,
    `Email: ${SUPPORT_EMAIL_FALLBACK}`,
    '',
  ]
  return lines.join('\n')
}
