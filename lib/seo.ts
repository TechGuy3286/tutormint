// lib/seo.ts
//
// Titles, descriptions and structured data, in one place.
//
// THE PROMISE GOES IN THE TITLE. A search result shows the title almost always
// and the description often enough that Google rewrites it — so the promise
// belongs where it will actually be read. That is why the template is
// "<page> — verified tutors | TutorMint" rather than putting the differentiator
// in the description and hoping. (The old closing phrases were removed in PR-12.)
//
// Nothing here invents a fact. The Organization block carries the legal name,
// the registered office and the support email from app_settings, and the
// social profiles only from the SOCIAL_* variables that are actually set: an
// unset handle emits nothing rather than a guess, which is the same rule the
// footer already follows. A `sameAs` pointing at a stranger's account is worse
// than an absent one, because search engines treat it as an identity claim.

import { FREE_PROFILE_APPLY_LINE } from '@/lib/feePositioningCore'
import type { Metadata } from 'next'
import { SITE_URL, absoluteUrl } from '@/lib/siteUrl'
import type { Company } from '@/lib/company'
import { formatSupportPhoneSchema } from '@/lib/supportContacts'
import { provinceForCity, postcodeFor } from '@/lib/pkLocations'
import { jobPostingEmploymentType } from '@/lib/jobPostingCore'
import { ORGANIZATION_ID, WEBSITE_ID, SITE_DESCRIPTION, SITE_LOGO_PATH, SITE_LOGO_SIZE, SITE_TAGLINE, socialProfiles, PUBLIC_LOCATION, SUPPORT_HOURS_SPEC } from '@/lib/siteIdentity'

/** The Organization's legalName in structured data (owner, PR-20 A.3). */
export const ORGANIZATION_LEGAL_NAME = 'Tutor Mint (Pvt) Limited'

export const BRAND = 'TutorMint'
export const SLOGAN = 'Free to join, verified tutors, contact tutors directly'

// The branded share image every page falls back to when it has no imagery of
// its own — the 1200×630 logo card in the brand palette, already in public/.
// "Generate or use a branded default" (owner): this is the branded default.
export const OG_DEFAULT_IMAGE = '/tutormint-logo1200x630.png'
const OG_DEFAULT_ALT = "TutorMint — Pakistan's verified tutors network"

/**
 * The OpenGraph `images` array for a page.
 *
 * A page WITH its own imagery (a blog cover, a tutor's photo) passes it and it
 * is used as given — made absolute, size left for the scraper to read, because
 * covers and avatars vary. A page WITHOUT one gets the branded 1200×630 default,
 * whose dimensions we DO assert because we know them. `absoluteUrl` leaves an
 * already-absolute URL (a Supabase public avatar) untouched.
 */
export function ogImages(image?: string | null, alt?: string) {
  const trimmed = (image ?? '').trim()
  if (trimmed) return [{ url: absoluteUrl(trimmed), alt: alt ?? OG_DEFAULT_ALT }]
  return [
    { url: absoluteUrl(OG_DEFAULT_IMAGE), width: 1200, height: 630, alt: alt ?? OG_DEFAULT_ALT },
  ]
}

/**
 * Complete OpenGraph + Twitter blocks for a page.
 *
 * WHY A BUILDER, not per-page objects. Next does NOT deep-merge `openGraph` /
 * `twitter`: a route that sets `openGraph` without `images` does not inherit the
 * root layout's image — it ships a link preview with NO image, which is exactly
 * the bare-link bug on WhatsApp. So every shareable page builds a COMPLETE block
 * here (image always present, twitter always a large-image card) rather than
 * relying on inheritance. Absolute URLs throughout, because a scraper has no
 * page context to resolve a relative one.
 */
export function socialMeta(opts: {
  title: string
  description: string
  /** Canonical path (e.g. `/tutor/ali`); made absolute for og:url. */
  path: string
  /** The page's own image (cover / avatar). Omit for the branded default. */
  image?: string | null
  imageAlt?: string
  type?: 'website' | 'article' | 'profile'
}): Pick<Metadata, 'openGraph' | 'twitter'> {
  const images = ogImages(opts.image, opts.imageAlt)
  return {
    openGraph: {
      title: opts.title,
      description: opts.description,
      url: absoluteUrl(opts.path),
      siteName: BRAND,
      locale: 'en_PK',
      type: opts.type ?? 'website',
      images,
    },
    twitter: {
      card: 'summary_large_image',
      title: opts.title,
      description: opts.description,
      images: images.map((i) => i.url),
    },
  }
}

const TITLE_SUFFIX = 'verified tutors'
const DESCRIPTION_TAIL =
  "on TutorMint, Pakistan's verified tutors network. Free to join. Contact tutors directly."

/**
 * "<page> — verified tutors | TutorMint"
 *
 * Kept under about 60 characters where the page name allows, because a title
 * that is cut off loses its tail — and the tail is the part carrying the
 * promise. A very long page name (a tutor's full name plus three subjects)
 * will still be truncated by the search engine; that is preferable to dropping
 * the brand.
 */
export function pageTitle(page: string): string {
  return `${page} — ${TITLE_SUFFIX} | ${BRAND}`
}

/** Google's visible title length. */
export const TITLE_MAX = 60
/** Google's visible description length. */
export const DESCRIPTION_MAX = 155

/**
 * A title of TITLE_MAX characters or fewer (owner, 6 Oct 2026) for tuition
 * details, landing pages and tutor profiles: the "— verified tutors"
 * suffix is dropped, and " | TutorMint" is kept only when it fits. A page name
 * longer than the limit is cut at a word boundary.
 */
export function seoTitle(page: string): string {
  const base = page.replace(/\s+/g, ' ').trim()
  const withBrand = `${base} | ${BRAND}`
  if (withBrand.length <= TITLE_MAX) return withBrand
  if (base.length <= TITLE_MAX) return base
  return clampWords(base, TITLE_MAX)
}

/**
 * The first candidate that fits TITLE_MAX, else the last one cut at a word
 * boundary. Callers list the full pattern first and shorter forms after it, so
 * a long school or area name loses the brand before it loses its own words.
 */
export function fitTitle(candidates: string[]): string {
  const clean = candidates.map((c) => c.replace(/\s+/g, ' ').trim()).filter(Boolean)
  return clean.find((c) => c.length <= TITLE_MAX) ?? clampWords(clean[clean.length - 1] ?? BRAND, TITLE_MAX)
}

/** Cut at a word boundary to `max` characters, with no trailing punctuation. */
export function clampWords(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  const cut = t.slice(0, max + 1)
  const at = cut.lastIndexOf(' ')
  return (at > max * 0.5 ? cut.slice(0, at) : t.slice(0, max)).replace(/[\s,;:—–-]+$/, '')
}

/** A description of DESCRIPTION_MAX characters or fewer, cut at a word boundary. */
export function seoDescription(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length <= DESCRIPTION_MAX ? t : clampWords(t, DESCRIPTION_MAX - 1) + '…'
}

/**
 * A tuition's meta description built ONLY from its own fields (owner, 6 Oct
 * 2026): level, subjects, area, city, Job Type and budget band. Never the free
 * text, never an invented fact. Clamped to the limit at a word boundary.
 */
export function tuitionDescription(job: {
  classLevel: string | null
  subjects: string[]
  area: string | null
  city: string | null
  mode: string | null
  budget: string | null
}): string {
  const subjects = job.subjects.filter(Boolean).slice(0, 4).join(', ')
  const what = [job.classLevel, subjects].filter(Boolean).join(' ')
  const where = [job.area, job.city].filter(Boolean).join(', ')
  const parts = [
    `${what ? what + ' ' : ''}tuition${where ? ' in ' + where : ' in Pakistan'}.`,
    job.mode ? `${job.mode}.` : '',
    job.budget ? `Budget ${job.budget}.` : '',
    // PR-16: applying needs the one-time Verification Fee — never "apply free".
    FREE_PROFILE_APPLY_LINE,
  ].filter(Boolean)
  return seoDescription(parts.join(' '))
}

/**
 * "<lead> on TutorMint, Pakistan's verified tutors network. Free to join.
 * Contact tutors directly."
 *
 * The lead should end without punctuation; this joins it.
 */
export function pageDescription(lead: string): string {
  const trimmed = lead.trim().replace(/[.\s]+$/, '')
  return `${trimmed} ${DESCRIPTION_TAIL}`
}

/** The social profiles that actually exist. An unset handle emits nothing. */
export function sameAs(): string[] {
  return socialProfiles()
}

/**
 * Organization.
 *
 * `legalName` and `name` are deliberately different: the registered entity is
 * "Tutor Mint (Pvt) Limited" (PR-20) and the brand is "TutorMint". Search engines
 * read `name` as the thing to display and `legalName` as the entity behind it,
 * which is exactly the distinction the brand rule draws.
 *
 * The two identifiers are only emitted once they are real. Publishing
 * `"identifier": "{{COMPANY_REG_NO}}"` as structured data would be asserting a
 * registration number that is a placeholder string — the placeholder is honest
 * on a page a person reads and dishonest in a machine-readable claim.
 */
export function organizationJsonLd(company: Company, phone: string | null) {
  const social = sameAs()
  // The support number as +92-321-5872222 for structured data (owner PR15 §4.4).
  const telephone = phone ? formatSupportPhoneSchema(phone) : null

  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${SITE_URL}/#organization`,
    name: BRAND,
    // PR-20 A.3 (owner, 24 Nov 2026): the legal name exactly as the owner gave it.
    legalName: ORGANIZATION_LEGAL_NAME,
    url: SITE_URL,
    description: SITE_DESCRIPTION,
    areaServed: { '@type': 'Country', name: 'Pakistan' },
    logo: {
      '@type': 'ImageObject',
      url: absoluteUrl(SITE_LOGO_PATH),
      width: SITE_LOGO_SIZE.width,
      height: SITE_LOGO_SIZE.height,
    },
    image: absoluteUrl(OG_DEFAULT_IMAGE),
    slogan: SITE_TAGLINE,
    // The city only — never a street address (PR-20: we work online and do
    // not receive visitors).
    address: {
      '@type': 'PostalAddress',
      addressLocality: PUBLIC_LOCATION,
      addressCountry: 'PK',
    },
    email: company.email,
    ...(telephone ? { telephone } : {}),
    contactPoint: {
      '@type': 'ContactPoint',
      contactType: 'customer support',
      email: company.email,
      ...(telephone ? { telephone } : {}),
      areaServed: 'PK',
      availableLanguage: ['en', 'ur'],
      // PR-24: WhatsApp support hours, matching the Google Business Profile.
      hoursAvailable: SUPPORT_HOURS_SPEC,
    },
    // Only when it is a real number — see the note above.
    ...(company.regNoPending ? {} : { identifier: company.regNo }),
    ...(social.length > 0 ? { sameAs: social } : {}),
  }
}

/**
 * WebSite, with the SearchAction that lets a search engine offer a sitelinks
 * search box straight into /browse/tutors.
 *
 * It points at the tutor directory rather than a generic /search, because that
 * is the search this site actually has — `query-input` maps to the `q`
 * parameter the browse page already reads.
 */
export function webSiteJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${SITE_URL}/#website`,
    url: SITE_URL,
    name: BRAND,
    description: SITE_DESCRIPTION,
    inLanguage: 'en-PK',
    publisher: { '@id': `${SITE_URL}/#organization` },
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${SITE_URL}/browse/tutors?q={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  }
}

/**
 * Organization + WebSite as ONE graph, emitted once on every public page
 * (owner, 13 Oct 2026) by the site chrome. Other blocks point at the two nodes
 * by @id (#organization, #website).
 */
export function siteGraphJsonLd(company: Company, phone: string | null) {
  const { '@context': _c1, ...org } = organizationJsonLd(company, phone)
  const { '@context': _c2, ...site } = webSiteJsonLd()
  void _c1
  void _c2
  return { '@context': 'https://schema.org', '@graph': [org, site] }
}

/**
 * A tutor's public profile: ProfilePage whose mainEntity is the Person (owner,
 * 13 Oct 2026). The page is part of the WebSite; the tutor is NOT an employee of
 * TutorMint, so there is no worksFor / affiliation.
 *
 * HONEST AND PRIVATE: no rating, no review, no fee, no phone, no email, no CNIC,
 * no street address. `image` only when the tutor has a real profile photo (the
 * grey default avatar is never passed in). `areaServed` is the city and the
 * areas the tutor chose to show on the profile.
 */
export function tutorProfileJsonLd(t: {
  slug: string
  name: string
  avatarUrl: string | null
  city: string | null
  areas: string[]
  subjects: string[]
  levels: string[]
  /** PR-24: the main subject — the Person's jobTitle and first knowsAbout. */
  mainSubject?: string | null
  dateModified?: string | null
}) {
  const url = absoluteUrl(`/tutor/${t.slug}`)
  const clean = (xs: (string | null | undefined)[]) => [...new Set(xs.map((x) => (x ?? '').trim()).filter(Boolean))]
  const knowsAbout = clean([...(t.mainSubject ? [t.mainSubject] : []), ...t.subjects, ...t.levels])
  const places = clean([...t.areas.map((a) => (t.city && !a.toLowerCase().includes(t.city.toLowerCase()) ? `${a}, ${t.city}` : a)), t.city])
  const person = {
    '@type': 'Person',
    '@id': `${url}#person`,
    name: t.name,
    url,
    jobTitle: t.mainSubject ? `${t.mainSubject} Tutor` : 'Tutor',
    ...(t.avatarUrl ? { image: t.avatarUrl } : {}),
    ...(knowsAbout.length > 0 ? { knowsAbout } : {}),
    ...(places.length > 0 ? { areaServed: places.map((name) => ({ '@type': 'Place', name })) } : {}),
  }
  const page = {
    '@type': 'ProfilePage',
    '@id': `${url}#profilepage`,
    url,
    name: t.mainSubject ? `${t.name} — ${t.mainSubject} tutor on ${BRAND}` : `${t.name} — tutor on ${BRAND}`,
    isPartOf: { '@id': WEBSITE_ID },
    ...(t.dateModified ? { dateModified: t.dateModified } : {}),
    mainEntity: { '@id': `${url}#person` },
  }
  return { '@context': 'https://schema.org', '@graph': [page, person] }
}

/** How many list items a hub's structured data carries at most. */
export const COLLECTION_ITEMS_MAX = 20

/**
 * A hub (city, area, school, city × subject) as a CollectionPage whose
 * mainEntity is the ItemList of what the page visibly lists — url and name
 * only, at most COLLECTION_ITEMS_MAX (owner, 13 Oct 2026).
 */
export function collectionPageJsonLd(params: {
  name: string
  url: string
  description?: string | null
  items: { name: string; url: string }[]
}) {
  const items = params.items.slice(0, COLLECTION_ITEMS_MAX)
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': `${params.url}#collection`,
        url: params.url,
        name: params.name,
        ...(params.description ? { description: params.description } : {}),
        isPartOf: { '@id': WEBSITE_ID },
        about: { '@id': ORGANIZATION_ID },
        mainEntity: { '@id': `${params.url}#itemlist` },
      },
      {
        '@type': 'ItemList',
        '@id': `${params.url}#itemlist`,
        name: params.name,
        numberOfItems: items.length,
        itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, url: it.url })),
      },
    ],
  }
}

/** /about — AboutPage whose mainEntity is the Organization. */
export function aboutPageJsonLd() {
  const url = absoluteUrl('/about')
  return {
    '@context': 'https://schema.org',
    '@type': 'AboutPage',
    '@id': `${url}#aboutpage`,
    url,
    name: `About ${BRAND}`,
    description: SITE_DESCRIPTION,
    isPartOf: { '@id': WEBSITE_ID },
    mainEntity: { '@id': ORGANIZATION_ID },
  }
}

/** The honest name of who is hiring on an ordinary tuition: a private household. */
export const PRIVATE_CLIENT_NAME = BRAND

/**
 * A posted tuition, as a JobPosting.
 *
 * Emitted only for OPEN tuitions. Google's own guidance is that a JobPosting
 * must be removed when the job closes, and a closed one on this site answers
 * 410 rather than rendering at all — so the structured data and the HTTP status
 * cannot disagree about whether the position exists.
 *
 * `validThrough` is a real date, not an invented one: it is the point past
 * which a search engine should stop showing the posting on its own. Thirty
 * days from posting is what the platform can actually stand behind — nothing
 * expires a tuition automatically, so a longer window would be a claim we do
 * not enforce, and omitting it entirely leaves the posting eligible forever.
 *
 * `baseSalary` is the BAND the parent chose, in PKR per month. A single figure
 * would understate a band-posted job by up to ten thousand rupees, which is the
 * same reason the card renders a range.
 *
 * `hiringOrganization` is "TutorMint" with its logo and profiles (owner, 16 Nov
 * 2026 — supersedes "Private tutoring client (via TutorMint)", 13 Oct). The
 * parent is never named. A post that NAMES its school is the exception (12 Oct
 * 2026): the school is the hiring organisation.
 *
 * `employmentType` is PART_TIME for a tuition and, for a school post, only what
 * the post's own words say (lib/jobPostingCore) — left out when it does not say.
 */
export function jobPostingJsonLd(job: {
  url: string
  title: string
  description: string
  datePosted: string
  city: string | null
  area: string | null
  subjects: string[]
  budgetMin: number | null
  budgetMax: number | null
  /** When the posting stops accepting applications (PR89 Part C). A tuition
   *  auto-pauses 20 days after it was posted or last resumed, so validThrough is
   *  that auto-pause instant — and moves forward when a paused tuition resumes.
   *  Omitted → the pre-PR89 fallback of datePosted + 30 days. */
  validThrough?: string | null
  /** The TM number — JobPosting.identifier (owner, 6 Oct 2026). */
  refId?: string | null
  /** An online tuition: jobLocationType TELECOMMUTE + applicantLocationRequirements Pakistan. */
  online?: boolean
  /** The stored jobs.employment_type mapped by lib/jobPostingCore
   *  jobPostingEmploymentType (owner, 28 Oct 2026). Always emitted: when not
   *  passed, a home/online tuition is PART_TIME and any other title FULL_TIME. */
  employmentType?: 'PART_TIME' | 'FULL_TIME' | 'CONTRACTOR' | null
  /** The Job Type title, used only to derive employmentType when none is passed. */
  jobTitle?: string | null
  /** The stored jobs.postal_code (5 digits). Wins over the city/area lookup. */
  postalCode?: string | null
  /** The school or academy the post names, when it names one — the hiring
   *  organisation. Otherwise the posting is listed by TutorMint. */
  schoolName?: string | null
}) {
  const validThrough =
    job.validThrough ??
    new Date(new Date(job.datePosted).getTime() + 30 * 24 * 3600_000).toISOString()

  // baseSalary must carry BOTH minValue and maxValue, or Google flags the value
  // as incomplete (PR51 §4). A real range ("Rs 10,000 - 20,000") has both. A
  // one-sided band — the open-ended "Over Rs 20,000", where only the floor is
  // known — is emitted as a single figure: min and max both the known bound,
  // rather than inventing an upper number. No budget at all → baseSalary is
  // omitted, not sent half-filled.
  const lo = job.budgetMin ?? null
  const hi = job.budgetMax ?? null
  const salary =
    lo !== null || hi !== null
      ? {
          baseSalary: {
            '@type': 'MonetaryAmount',
            currency: 'PKR',
            value: {
              '@type': 'QuantitativeValue',
              minValue: lo ?? hi,
              maxValue: hi ?? lo,
              unitText: 'MONTH',
            },
          },
        }
      : {}

  // Province and postcode are filled from the city (and area) — see
  // lib/pkLocations.ts. Each is added only when known, so a city we cannot map
  // simply omits that line rather than emitting a blank or a guess.
  const region = provinceForCity(job.city)
  const storedPostal = (job.postalCode ?? '').trim()
  const postalCode = /^[0-9]{5}$/.test(storedPostal) ? storedPostal : postcodeFor(job.city, job.area)
  const employmentType = job.employmentType ?? jobPostingEmploymentType(null, job.jobTitle ?? (job.online ? 'Online Tutor' : null))

  return {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    '@id': `${job.url}#jobposting`,
    title: job.title,
    description: job.description,
    datePosted: job.datePosted,
    validThrough,
    employmentType,
    url: job.url,
    // The TM number as the posting's identifier (owner, 6 Oct 2026).
    ...(job.refId ? { identifier: { '@type': 'PropertyValue', name: BRAND, value: job.refId } } : {}),
    // An online tuition is remote work from anywhere in Pakistan.
    ...(job.online
      ? {
          jobLocationType: 'TELECOMMUTE',
          applicantLocationRequirements: { '@type': 'Country', name: 'Pakistan' },
        }
      : {}),
    ...(job.subjects.length > 0 ? { skills: job.subjects.join(', ') } : {}),
    industry: 'Education',
    // Named inline rather than referenced by @id. The Organization node is
    // emitted on the homepage, and a JobPosting is read on its own — Google
    // requires hiringOrganization to carry a name, and a bare @id pointing at
    // a node that is not in this document does not.
    // A post that names its school is that school's vacancy (owner, 12 Oct
    // 2026): the school is the hiring organisation — name only, we hold no site
    // or logo for it. Every other posting is listed by TutorMint.
    // (16 Nov 2026) Every other tuition names TutorMint, with its logo and
    // profiles; the household is never named.
    hiringOrganization: job.schoolName
      ? { '@type': 'Organization', name: job.schoolName }
      : {
          '@type': 'Organization',
          name: PRIVATE_CLIENT_NAME,
          url: SITE_URL,
          logo: absoluteUrl(SITE_LOGO_PATH),
          ...(socialProfiles().length ? { sameAs: socialProfiles() } : { sameAs: SITE_URL }),
        },
    // Applications are made on this page, not on somebody else's site.
    directApply: true,
    jobLocation: {
      '@type': 'Place',
      address: {
        '@type': 'PostalAddress',
        ...(job.area ? { streetAddress: job.area } : {}),
        addressLocality: job.city ?? 'Pakistan',
        ...(region ? { addressRegion: region } : {}),
        ...(postalCode ? { postalCode } : {}),
        addressCountry: 'PK',
      },
    },
    ...salary,
  }
}

/** FAQPage, from the same array the page renders. */
export function faqJsonLd(items: { q: string; a: string }[], path = '/faq') {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    '@id': `${absoluteUrl(path)}#faq`,
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a },
    })),
  }
}

/**
 * ItemList for a landing page: the listed tutors or open tuitions on it, in the
 * order they are ranked, each a real URL. It names what the page actually
 * shows — nothing invented — so the structured data and the visible list are
 * the same set. `url` items are enough for a ranked list of links; the target
 * pages carry their own Person/Service or JobPosting markup.
 */
export function itemListJsonLd(params: {
  name: string
  url: string
  items: { name: string; url: string }[]
}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    '@id': `${params.url}#itemlist`,
    name: params.name,
    numberOfItems: params.items.length,
    itemListElement: params.items.map((it, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: it.name,
      url: it.url,
    })),
  }
}

/**
 * Article, for a blog post.
 *
 * `author` is the company (Tutor Mint (Pvt) Ltd), not a staff member — the
 * posts are the platform's editorial voice, and naming an individual would put
 * a real person's name on marketing content to no purpose, the same reasoning
 * that keeps directors off /about. `datePublished` is the first publish and
 * never moves; `dateModified` follows edits. The image, headline and
 * description are only emitted when present.
 */
export function articleJsonLd(a: {
  url: string
  title: string
  description: string | null
  image: string | null
  datePublished: string | null
  dateModified: string | null
  language: string
  legalName: string
  section: string
  /** The post's subject (a taxonomy name), when set — emitted as `about`. */
  subject?: string | null
  /** The post's city, when set — emitted as an `about` Place and a keyword. */
  city?: string | null
}) {
  // `about` and `keywords` are emitted ONLY from what the post actually carries
  // — a subject Thing, a city Place — never invented. A post with neither omits
  // both, exactly as the other optional fields do.
  const about: Record<string, string>[] = []
  if (a.subject && a.subject.trim()) about.push({ '@type': 'Thing', name: a.subject.trim() })
  if (a.city && a.city.trim()) about.push({ '@type': 'Place', name: a.city.trim() })
  const keywords = [a.subject?.trim(), a.city?.trim(), a.section].filter(Boolean).join(', ')

  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    '@id': `${a.url}#article`,
    mainEntityOfPage: { '@type': 'WebPage', '@id': a.url },
    url: a.url,
    headline: a.title,
    ...(a.description ? { description: a.description } : {}),
    ...(a.image ? { image: a.image } : {}),
    ...(a.datePublished ? { datePublished: a.datePublished } : {}),
    ...(a.dateModified ? { dateModified: a.dateModified } : {}),
    inLanguage: a.language === 'ur' ? 'ur-PK' : 'en-PK',
    articleSection: a.section,
    ...(about.length > 0 ? { about } : {}),
    ...(keywords ? { keywords } : {}),
    author: { '@type': 'Organization', name: a.legalName, url: SITE_URL },
    // The publisher is spelled out (owner, 5 Oct 2026) — a blog post is read on
    // its own, without the homepage's Organization node to resolve an @id.
    isPartOf: { '@id': WEBSITE_ID },
    publisher: {
      '@type': 'Organization',
      '@id': ORGANIZATION_ID,
      name: 'TutorMint',
      url: SITE_URL,
      logo: { '@type': 'ImageObject', url: absoluteUrl(SITE_LOGO_PATH), width: SITE_LOGO_SIZE.width, height: SITE_LOGO_SIZE.height },
    },
  }
}

/**
 * One <script type="application/ld+json">.
 *
 * Every caller builds its object from typed literals and database values;
 * JSON.stringify escapes the quotes, and `<` is escaped explicitly because a
 * name containing "</script>" would otherwise close the tag early. Nothing in
 * our data does that today, which is exactly when it is cheap to prevent.
 */
export function jsonLdScript(data: unknown): { __html: string } {
  return { __html: JSON.stringify(data).replace(/</g, '\\u003c') }
}
