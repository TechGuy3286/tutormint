import 'server-only'

import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { SITE_URL } from '@/lib/siteUrl'
import { coverAsset } from './catalog'

// Loading a cover asset into a data URI for the satori render.
//
// satori embeds a data: URI directly and cannot fetch a remote image reliably,
// and on Vercel the public/ folder is served by the CDN — it is NOT on the
// serverless function's filesystem. So we try the local file first (which works
// in dev, in `next build`, and under the test runner) and fall back to fetching
// the CDN-served asset from our own origin. The result is memoised per lambda,
// because a cover render pulls several assets and a preview may be requested
// three times in a row.

const CACHE = new Map<string, string | null>()

async function fromDisk(file: string, dir = 'covers'): Promise<string | null> {
  try {
    const buf = await readFile(path.join(process.cwd(), 'public', dir, file))
    if (buf.length === 0) return null
    return `data:image/png;base64,${buf.toString('base64')}`
  } catch {
    return null
  }
}

async function fromOrigin(file: string, dir = 'covers'): Promise<string | null> {
  try {
    const res = await fetch(`${SITE_URL}/${dir}/${file}`, { signal: AbortSignal.timeout(5000) })
    if (!res.ok) return null
    const ct = res.headers.get('content-type') || 'image/png'
    if (!ct.startsWith('image/')) return null
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length === 0) return null
    return `data:image/png;base64,${buf.toString('base64')}`
  } catch {
    return null
  }
}

/**
 * A cover asset (by slug) as a data URI, or null if it cannot be loaded — a
 * missing asset must never fail the whole render; the composer simply omits that
 * layer. Deterministic and cached.
 */
export async function coverAssetDataUri(slug: string | null | undefined): Promise<string | null> {
  const asset = coverAsset(slug)
  if (!asset) return null
  if (CACHE.has(asset.file)) return CACHE.get(asset.file) ?? null
  const uri = (await fromDisk(asset.file)) ?? (await fromOrigin(asset.file))
  CACHE.set(asset.file, uri)
  return uri
}

/** The plain TM monogram every composed cover carries (public/brand, made by
 *  scripts/build-clean-logos.ts from the 1080x1080 monogram — no wordmark, no
 *  tagline in the picture). Null when it cannot be loaded; the composer then
 *  shows the typed wordmark alone. */
export const COVER_MONOGRAM_FILE = 'tutormint-monogram.png'

/** PR-25 Part D: the full TutorMint lockup — the TM monogram + the "TutorMint"
 *  wordmark, NO tagline (public/brand/tutormint-logo.png, 2048x752, opaque
 *  near-white ground). Never the public/ files that carry the old "Pakistan's
 *  Largest Tutors Network" line (tutormint-logo-1080x1080.png,
 *  TutorMint-Footer-Logo-2448x752.png). Null when it cannot be loaded; the
 *  creatives then draw the monogram + typed wordmark as before. */
// The committed copy trimmed to the artwork with a 12% white margin
// (public/brand/tutormint-logo-tight.png, 2085x631, made once from
// tutormint-logo.png with sharp trim + extend; PR-25).
export const BRAND_LOCKUP_FILE = 'tutormint-logo-tight.png'
export const BRAND_LOCKUP_RATIO = 2085 / 631

export async function brandLockupDataUri(): Promise<string | null> {
  const key = `brand/${BRAND_LOCKUP_FILE}`
  if (CACHE.has(key)) return CACHE.get(key) ?? null
  const uri = (await fromDisk(BRAND_LOCKUP_FILE, 'brand')) ?? (await fromOrigin(BRAND_LOCKUP_FILE, 'brand'))
  CACHE.set(key, uri)
  return uri
}

export async function brandMonogramDataUri(): Promise<string | null> {
  const key = `brand/${COVER_MONOGRAM_FILE}`
  if (CACHE.has(key)) return CACHE.get(key) ?? null
  const uri = (await fromDisk(COVER_MONOGRAM_FILE, 'brand')) ?? (await fromOrigin(COVER_MONOGRAM_FILE, 'brand'))
  CACHE.set(key, uri)
  return uri
}
