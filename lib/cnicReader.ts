// lib/cnicReader.ts
//
// The server half of the CNIC reader (rules and flow: lib/cnicReaderCore).
//
// PRIVACY AND COST, in one place:
//   - only the CNIC FRONT image is sent to the Claude API — no name, no id, no
//     other document;
//   - the full number and the image are never logged (log lines carry the
//     document id and the outcome word only);
//   - one uploaded image is read at most once: the outcome is cached on the
//     document row, and a second request returns the cached value;
//   - the result is stored ONLY as cnic_read_* on user_documents. This file has
//     no write to profiles: the confirmed number is saved by a person.

import 'server-only'

import sharp from 'sharp'

import { createAdminClient } from '@/lib/supabase/admin'
import { completeWithImage } from '@/lib/ai/anthropic'
import { DOCS_BUCKET } from '@/lib/documents'
import { formatCnic, isValidCnic, normaliseCnic } from '@/lib/cnic'
import { formatName } from '@/lib/formatName'
import { normaliseRotation } from '@/lib/docRotation'
import {
  CNIC_READ_PROMPT,
  CNIC_READ_STALE_MS,
  CNIC_READ_SYSTEM,
  pickCnicFront,
  readDecision,
  runCnicRead,
  type CnicDocRow,
  type CnicReadResult,
} from '@/lib/cnicReaderCore'

const SEND_MAX_EDGE = 1568
const DOC_COLUMNS = 'id, user_id, kind, label, status, created_at, original_path, rotation, cnic_read_status, cnic_read_number, cnic_read_at'

type DocRow = CnicDocRow & { user_id: string; original_path: string | null; rotation: number | null }

/**
 * One stored identity image, ready to send to the Claude API (shared with the
 * CNIC address reader, PR-07): in memory only, the right way up (EXIF, then the
 * rotation staff saved), sized for the API. The stored file is not touched.
 */
export async function docImageForVision(originalPath: string | null, rotation: number | null): Promise<{ mediaType: 'image/jpeg'; base64: string } | null> {
  const admin = createAdminClient()
  if (!admin || !originalPath) return null
  const { data: file, error } = await admin.storage.from(DOCS_BUCKET).download(originalPath)
  if (error || !file) return null
  const upright = await sharp(Buffer.from(await file.arrayBuffer()), { failOn: 'none' }).rotate().toBuffer()
  const turned = normaliseRotation(rotation)
  const out = await sharp(upright)
    .rotate(turned)
    .resize({ width: SEND_MAX_EDGE, height: SEND_MAX_EDGE, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 88 })
    .toBuffer()
  return { mediaType: 'image/jpeg' as const, base64: out.toString('base64') }
}

/** The member's CNIC front document row, or null. */
export async function findCnicFront(memberId: string): Promise<DocRow | null> {
  const admin = createAdminClient()
  if (!admin) return null
  const { data } = await admin.from('user_documents').select(DOC_COLUMNS).eq('user_id', memberId).eq('kind', 'cnic')
  return pickCnicFront((data ?? []) as DocRow[])
}

/** The suggestion already cached for a member, WITHOUT reading anything. */
export async function cachedSuggestion(memberId: string): Promise<{ documentId: string | null; number: string | null; read: boolean }> {
  const doc = await findCnicFront(memberId)
  if (!doc) return { documentId: null, number: null, read: false }
  const d = readDecision(doc, Date.now())
  return { documentId: doc.id, number: d.kind === 'cached' ? d.number : null, read: d.kind === 'cached' }
}

/**
 * Read the number from one CNIC front document (once per image; cached).
 * Never throws; never logs the number or the image.
 */
export async function readCnicFromDocument(documentId: string): Promise<CnicReadResult> {
  const admin = createAdminClient()
  if (!admin) return { status: 'unavailable' }
  const { data } = await admin.from('user_documents').select(DOC_COLUMNS).eq('id', documentId).maybeSingle()
  const doc = data as DocRow | null
  if (!doc || doc.kind !== 'cnic' || (doc.label ?? 'front') === 'back') return { status: 'unavailable' }

  const staleBefore = new Date(Date.now() - CNIC_READ_STALE_MS).toISOString()
  const result = await runCnicRead({
    doc,
    nowMs: Date.now(),
    claim: async () => {
      // One statement, so two requests cannot both claim: only a row that is
      // unread, or whose claim went stale, is taken.
      const { data: claimed } = await admin
        .from('user_documents')
        .update({ cnic_read_status: 'reading', cnic_read_at: new Date().toISOString() })
        .eq('id', documentId)
        .or(`cnic_read_status.is.null,and(cnic_read_status.eq.reading,cnic_read_at.lt.${staleBefore})`)
        .select('id')
      return (claimed ?? []).length === 1
    },
    release: async () => {
      await admin.from('user_documents').update({ cnic_read_status: null, cnic_read_at: null }).eq('id', documentId).eq('cnic_read_status', 'reading')
    },
    loadImage: () => docImageForVision(doc.original_path, doc.rotation),
    vision: (image) => completeWithImage({ system: CNIC_READ_SYSTEM, prompt: CNIC_READ_PROMPT, image, maxTokens: 30, timeoutMs: 25_000 }),
    saveSuggestion: async (number) => {
      await admin
        .from('user_documents')
        .update({ cnic_read_status: number ? 'found' : 'none', cnic_read_number: number, cnic_read_at: new Date().toISOString() })
        .eq('id', documentId)
    },
  })
  // The outcome is stored on the document row (cnic_read_*); no log line per read.
  return result
}

/** Read for a member: their CNIC front, if they have one. */
export async function readCnicForMember(memberId: string): Promise<CnicReadResult & { documentId?: string }> {
  const doc = await findCnicFront(memberId)
  if (!doc) return { status: 'unavailable' }
  return { ...(await readCnicFromDocument(doc.id)), documentId: doc.id }
}

/**
 * STAFF ONLY: the other account that already holds this CNIC number, if any.
 * A warning, never a block. Nothing here is ever sent to a member.
 */
export async function cnicDuplicateFor(memberId: string, number: string | null | undefined): Promise<{ id: string; name: string; erased?: boolean } | null> {
  if (!isValidCnic(number)) return null
  const admin = createAdminClient()
  if (!admin) return null
  const { data } = await admin
    .from('profiles')
    .select('id, full_name')
    .in('cnic_number', [formatCnic(number), normaliseCnic(number)])
    .neq('id', memberId)
    .limit(1)
  const row = (data ?? [])[0] as { id: string; full_name: string | null } | undefined
  if (row) return { id: row.id, name: formatName(row.full_name) || 'Unnamed member' }
  // PR-23: a new CNIC number is also checked against erased accounts' fingerprints.
  const { erasedCnicMatch } = await import('@/lib/eraseFingerprint')
  if (await erasedCnicMatch(number).catch(() => false)) return { id: '', name: 'a closed (erased) account', erased: true }
  return null
}
