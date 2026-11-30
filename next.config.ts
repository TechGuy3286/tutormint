import type { NextConfig } from 'next'
import { existsSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

// Security headers, and the apex-to-www redirect.
//
// ---------------------------------------------------------------------------
// A HONEST NOTE ABOUT THE CSP
//
// script-src carries 'unsafe-inline'. That is not where a Content-Security-
// Policy wants to end up, and it is worth saying why it is here rather than
// letting a future reader assume it was an oversight.
//
// Next's App Router emits inline bootstrap and flight-data scripts on every
// page. Allowing them needs either a per-request nonce -- which means
// generating one in proxy.ts, threading it through every rendered page, and
// accepting that any inline script anyone adds later silently stops working --
// or 'unsafe-inline'. The nonce route is the correct destination and is a
// change worth making on its own, with its own testing, not bundled into a
// hardening pass alongside eleven other things.
//
// What this policy DOES stop, today, with 'unsafe-inline' in place:
//   * loading a script from any origin we have not named. That is the step an
//     XSS payload needs in order to become a data-exfiltration tool.
//   * connecting to any origin we have not named -- so a token read out of
//     browser storage has nowhere to be sent.
//   * framing the site (clickjacking), and being framed by anything.
//   * submitting a form to another origin.
//
// So it is a real control with a known gap, not security theatre. The gap is
// on the T8b list.
// ---------------------------------------------------------------------------

/** The Supabase project host, derived rather than hardcoded. */
function supabaseHost(): string {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!raw) return 'https://*.supabase.co'
  try {
    return new URL(raw).origin
  } catch {
    return 'https://*.supabase.co'
  }
}

function contentSecurityPolicy(): string {
  const supabase = supabaseHost()
  // The realtime socket lives on the same host over wss.
  const supabaseWs = supabase.replace(/^https:/, 'wss:')

  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],

    // See the note above. 'unsafe-eval' is development only -- React Refresh
    // needs it, and it must never reach a built deployment.
    //
    // This one stays on NODE_ENV rather than lib/env.ts's isProduction(), and
    // deliberately: the question here is "was this compiled by `next build`",
    // not "is this the live site". A Vercel preview is a real build with no
    // React Refresh, so it neither needs 'unsafe-eval' nor should have it. The
    // security headers stay production-grade on preview -- only the test
    // conveniences relax.
    'script-src': [
      "'self'",
      "'unsafe-inline'",
      ...(process.env.NODE_ENV === 'production' ? [] : ["'unsafe-eval'"]),
    ],

    // Tailwind and the inline styles in the email-preview and error pages.
    'style-src': ["'self'", "'unsafe-inline'"],

    'img-src': [
      "'self'",
      'data:',
      'blob:',
      supabase, // avatars, ad creatives and document previews
      'https://i.ytimg.com', // YouTube thumbnails
    ],

    'font-src': ["'self'", 'data:'],

    // Where the browser may talk to. Resend and SendPK are absent on purpose:
    // those are called from the server, and an API key that a browser could
    // reach would be an API key that has already leaked.
    'connect-src': ["'self'", supabase, supabaseWs],

    // Verification videos.
    'frame-src': ['https://www.youtube.com', 'https://www.youtube-nocookie.com'],

    'media-src': ["'self'", supabase, 'blob:'],

    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
    'upgrade-insecure-requests': [],
  }

  return Object.entries(directives)
    .map(([k, v]) => (v.length ? `${k} ${v.join(' ')}` : k))
    .join('; ')
}

/** The Supabase project hostname (no scheme) for next/image's remotePatterns. */
function supabaseHostname(): string {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').hostname
  } catch {
    return '*.supabase.co'
  }
}

// Payment-method logos (owner, 11 Oct 2026). The choice screen shows a small
// official logo beside each way to pay WHEN its file is in public/payments/ —
// decided here at build time (public/ is not on the serverless filesystem), so
// a missing file is a plain text label, never a broken image or a 404 request.
const PAY_LOGO_FILES = ['jazzcash.svg', 'jazzcash.png', 'faysal-bank.svg', 'faysal-bank.png'].filter((f) =>
  existsSync(join(process.cwd(), 'public', 'payments', f)),
)

// "Read from image" (PR-21). tesseract.js starts its OCR worker thread from a
// FILE PATH, so the bundler's file tracing never follows the worker's own
// require()s — in production the worker died on "Cannot find module 'bmp-js'"
// and the request hung until the 60 s limit. Every package tesseract.js and
// its worker depend on (read from their installed package.json files, nested
// node_modules first, the way Node resolves) ships with the route.
function packageTree(root: string): string[] {
  const nm = join(process.cwd(), 'node_modules')
  const seen = new Set<string>()
  const walk = (dir: string) => {
    if (seen.has(dir) || !existsSync(join(dir, 'package.json'))) return
    seen.add(dir)
    let deps: string[] = []
    try {
      deps = Object.keys((JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }).dependencies ?? {})
    } catch {
      deps = []
    }
    for (const d of deps) {
      const nested = join(dir, 'node_modules', d)
      walk(existsSync(nested) ? nested : join(nm, d))
    }
  }
  walk(join(nm, root))
  return [...seen].map((d) => `./${relative(process.cwd(), d).split(sep).join('/')}/**`)
}

const OCR_FILES = [
  './node_modules/@tesseract.js-data/eng/4.0.0_best_int/**',
  './node_modules/@tesseract.js-data/urd/4.0.0_best_int/**',
  ...packageTree('tesseract.js'),
]

// Build time (PR-25). The PR-24 local build took 42 minutes on the 8 GB
// machine; its trace (.next/trace-build) split it into: Turbopack compile
// 1,419 s, the TypeScript check inside `next build` 986 s, and Turbopack
// writing its build cache 750 s (920 MB, over a 21 GB cache folder) beside it —
// static generation was only 33 s (every dynamic public page is already
// generated on first request, generateStaticParams → []). So, on a LOCAL build
// only (Vercel sets VERCEL=1 and keeps both):
//   - no TypeScript check inside the build: `npx tsc --noEmit` is a required
//     gate that runs separately (CLAUDE.md — Deploy, gates), so this was the
//     same work twice;
//   - no Turbopack build cache: it was written every build and never made the
//     next one faster here. Vercel restores .next/cache between builds, so it
//     keeps the cache.
// Nothing here changes what is built or served.
const ON_VERCEL = process.env.VERCEL === '1'

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_PAY_LOGOS: PAY_LOGO_FILES.join(',') },
  typescript: { ignoreBuildErrors: !ON_VERCEL },
  experimental: { turbopackFileSystemCacheForBuild: ON_VERCEL },
  // "Read from image" (PR-20 Part C): tesseract.js runs its OCR in a worker
  // thread loaded from its own files, so it stays outside the bundle, and the
  // English language data ships with the one route that reads images (nothing
  // is downloaded at run time).
  serverExternalPackages: ['tesseract.js', 'tesseract.js-core'],
  outputFileTracingIncludes: {
    '/api/admin/jobs/ai-extract-image': OCR_FILES,
  },
  // Images (owner, 6 Oct 2026 — site speed). Every member photo and blog cover
  // lives in the Supabase PUBLIC buckets (avatars, blog, tutor-media, ads) and
  // was served raw: a 180–300 KB JPEG per avatar at full resolution, drawn at
  // 72–140 px, with Cache-Control: no-cache from storage. next/image resizes
  // and re-encodes them on Vercel to the drawn size (AVIF, then WebP), and the
  // optimiser's response is cached for minimumCacheTTL — 31 days — which is
  // the long cache header the raw object never carried. Avatar filenames carry
  // an upload timestamp, so a changed photo is a new URL and the long TTL is
  // safe. ONLY the public object path is allowed through: a signed URL
  // (/object/sign/...) or any other host falls back to a plain <img> in
  // components/Avatar.tsx, so nothing private is ever handed to the optimiser.
  //
  // imageSizes adds 160 and 320 so the card avatar (72/140 css px) and the
  // profile avatar (96/144 css px) land on ~160 and ~320 at 2x rather than the
  // next default rung up (256 / 384).
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: supabaseHostname(),
        pathname: '/storage/v1/object/public/**',
      },
    ],
    formats: ['image/avif', 'image/webp'],
    minimumCacheTTL: 2678400, // 31 days
    imageSizes: [16, 32, 48, 64, 96, 128, 160, 256, 320, 384],
  },

  async redirects() {
    return [
      {
        source: '/:path*',
        has: [{ type: 'host', value: 'tutormint.org' }],
        destination: 'https://www.tutormint.org/:path*',
        permanent: true,
      },
      // Membership Plans (owner PR15 §1.1). The page moved to /membership-plans;
      // /packages and the old per-audience URLs redirect permanently, keeping
      // ?for= and any ?plan= (Next forwards query strings).
      { source: '/packages', destination: '/membership-plans', permanent: true },
      // Bulk import (tutor CSV import) is retired (owner, 31 Oct 2026). Its
      // addresses go to the admin home; every imported profile is kept.
      { source: '/admin/import', destination: '/admin', permanent: true },
      { source: '/admin/import/:path*', destination: '/admin', permanent: true },
      { source: '/admin/bulk-import', destination: '/admin', permanent: true },
      { source: '/admin/bulk-import/:path*', destination: '/admin', permanent: true },
      // Settings → Privacy (the consent number switch) is retired (owner, 31 Oct 2026).
      { source: '/admin/settings/privacy', destination: '/admin', permanent: true },
      // /tutor/packages and /parent/packages are answered in proxy.ts (owner,
      // 12 Oct 2026): a 301 to the CLEAN /membership-plans with any query
      // dropped. A redirect here would carry ?plan=… across and mint the
      // query-string addresses Search Console listed.
      // /signup is the sign-up page (owner PR15 §3); the form lives at /register.
      { source: '/signup', destination: '/register', permanent: true },
      // /how-it-works never existed (owner, 17 Oct 2026). How TutorMint works,
      // for both sides, is on /about, so the address points there.
      { source: '/how-it-works', destination: '/about', permanent: true },
      // /tuitions on its own was never a page (owner, 22 Oct 2026): the tuition
      // list is /browse/tuitions. Only the bare address — /tuitions/<city>/…
      // pages are untouched.
      { source: '/tuitions', destination: '/browse/tuitions', permanent: true },
    ]
  },

  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: contentSecurityPolicy() },

          // Redundant with frame-ancestors above, and kept because older
          // browsers honour this and ignore the CSP directive.
          { key: 'X-Frame-Options', value: 'DENY' },

          { key: 'X-Content-Type-Options', value: 'nosniff' },

          // Send the full URL within our own site, only the origin off-site.
          // A tutor profile URL contains their slug; an outbound click should
          // not tell a third party which profile the visitor came from.
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },

          // Nothing on TutorMint needs any of these. Denying them means an
          // injected script cannot ask for them either.
          {
            key: 'Permissions-Policy',
            value: [
              'camera=()',
              'microphone=()',
              'geolocation=()',
              'payment=()',
              'usb=()',
              'magnetometer=()',
              'gyroscope=()',
              'accelerometer=()',
              'interest-cohort=()',
            ].join(', '),
          },

          // Two years, subdomains included. Only meaningful over HTTPS, which
          // Vercel terminates; harmless in development where nothing is served
          // over TLS to honour it.
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload',
          },

          // Cross-origin isolation for the document itself. Ads and YouTube
          // embeds are unaffected -- both are iframes, not popups.
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
        ],
      },
    ]
  },
}

export default nextConfig
