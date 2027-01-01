import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import "./globals.css";
import { SITE_DEFAULT_TITLE, SITE_DESCRIPTION } from '@/lib/siteIdentity'
import { OG_DEFAULT_IMAGE } from '@/lib/seo'
import { absoluteUrl } from '@/lib/siteUrl'
import OfflineNotice from "@/components/OfflineNotice";
import VerifiedToast from "@/components/VerifiedToast";
import ActivityTracker from "@/components/ActivityTracker";
import { UpgradeProvider } from '@/components/upgrade/UpgradeProvider'
import { ToastProvider } from '@/components/ui/Toast'
import { ConfirmProvider } from '@/components/ui/ConfirmDialog'
import { SpeedInsights } from '@vercel/speed-insights/next'
import { AUTH_MARK_SCRIPT } from '@/lib/headerSessionCore'
import { SEASON_HEAD_SCRIPT } from '@/lib/seasonalThemesCore'

// PR-17 G.1: viewport-fit=cover so env(safe-area-inset-bottom) is real on iPhone
// and Android — the fixed bottom bars (.tm-bottom-bar) put the inset INSIDE
// their own white background, flush to the very bottom of the screen.
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' }

export const metadata: Metadata = {
  title: SITE_DEFAULT_TITLE,
  description: SITE_DESCRIPTION,
  metadataBase: new URL('https://www.tutormint.org'),
  // Public pages are indexable NOW (owner, 8 Sep 2026) — indexing is decoupled
  // from the "launching soon" banner, which stays. There is no site-wide
  // noindex; authenticated and admin pages set their own robots noindex in
  // their metadata and are disallowed in robots.txt. See "Index now, banner
  // stays" in CLAUDE.md.
  openGraph: {
    title: SITE_DEFAULT_TITLE,
    description: SITE_DESCRIPTION,
    url: 'https://www.tutormint.org',
    siteName: 'TutorMint',
    images: [
      {
        url: absoluteUrl(OG_DEFAULT_IMAGE),
        width: 1200,
        height: 630,
        alt: SITE_DEFAULT_TITLE,
      },
    ],
    locale: 'en_PK',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: SITE_DEFAULT_TITLE,
    description: SITE_DESCRIPTION,
    images: [absoluteUrl(OG_DEFAULT_IMAGE)],
  },
};

// The document, and nothing else.
//
// The header, the preview strip and the footer used to be here, each deciding
// for itself whether it was under /admin by reading a path header. A root
// layout renders once per full page load and is NOT re-rendered on client
// navigation, so that decision went stale the moment somebody left /admin
// without a reload. They live in app/(site)/layout.tsx now; /admin is outside
// that group with its own shell. See components/SiteChrome.tsx.
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // suppressHydrationWarning: the head script below may add data-tm-auth to
    // <html> before React hydrates (PR-16).
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* PR-16: a sign-in cookie hides Join free / Login before first paint.
            Static text, the same for every visitor — the page stays cached. */}
        <script dangerouslySetInnerHTML={{ __html: AUTH_MARK_SCRIPT }} />
        {/* PR-51: seasonal themes. The head script marks, before first paint,
            an excluded screen, the Owner's preview and a greeting closed today;
            the stylesheet (CDN-cached, the same for everyone) carries the
            active theme's button colours and greeting — so there is no flash
            and the cached page HTML never changes. Static text. */}
        <script dangerouslySetInnerHTML={{ __html: SEASON_HEAD_SCRIPT }} />
        {/* eslint-disable-next-line @next/next/no-css-tags -- a dynamic, CDN-cached stylesheet (not a build file) */}
        <link rel="stylesheet" href="/api/seasonal/theme" />
      </head>
      <body className="bg-tm-bg antialiased flex flex-col min-h-screen">
        <ToastProvider>
          <ConfirmProvider>
            <UpgradeProvider>
              {children}
              <OfflineNotice />
              <VerifiedToast />
              {/* Member activity telemetry (PR99 §2). Self-gates on the server
                  (dormant when signed out); Suspense keeps static routes static
                  despite its useSearchParams. */}
              <Suspense fallback={null}>
                <ActivityTracker />
              </Suspense>
            </UpgradeProvider>
          </ConfirmProvider>
        </ToastProvider>
        {/* Real-user speed data (owner, 28 Oct 2026): Vercel Speed Insights. The
            script and its reports are same-origin (/_vercel/speed-insights). */}
        <SpeedInsights />
      </body>
    </html>
  );
}