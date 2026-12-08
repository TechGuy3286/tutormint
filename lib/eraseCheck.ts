// lib/eraseCheck.ts — PR-23 (owner, 29 Nov 2026). What an erased account still
// holds: read by the erase's own final step (lib/accountErase "verify") and by
// `npm run check:erased`. Takes a service-role client (no server-only import, so
// the check script can use it). Counts and yes/no only — never a value.

import type { SupabaseClient } from '@supabase/supabase-js'

import { withStorageRetry } from '@/lib/storageRetryCore'
import { DELETED_MESSAGE, ERASE_BUCKETS, eraseLeftovers, rootFileOfMember, type EraseLeftoverFacts, type StoredFile } from '@/lib/accountEraseCore'

type Admin = SupabaseClient

// PR-29: each storage list is retried up to 3 times on an error (lib/storageRetryCore).
/** Every stored file under the member's own folder (recursively) in a bucket. */
export async function listMemberFolder(admin: Admin, bucket: string, prefix: string, depth = 0): Promise<string[]> {
  if (depth > 4) return []
  const out: string[] = []
  for (let offset = 0; offset < 5000; offset += 100) {
    const { data, error } = await withStorageRetry(() => admin.storage.from(bucket).list(prefix, { limit: 100, offset }))
    if (error) throw new Error(`storage list failed (${bucket})`)
    if (!data || data.length === 0) break
    for (const item of data) {
      const full = `${prefix}/${item.name}`
      if (item.id === null) out.push(...(await listMemberFolder(admin, bucket, full, depth + 1)))
      else out.push(full)
    }
    if (data.length < 100) break
  }
  return out
}

/** Files at a bucket's root whose name carries the member's id. */
export async function listMemberRootFiles(admin: Admin, bucket: string, memberId: string): Promise<string[]> {
  const { data, error } = await withStorageRetry(() => admin.storage.from(bucket).list('', { limit: 100, search: memberId }))
  if (error) throw new Error(`storage search failed (${bucket})`)
  return (data ?? []).filter((i) => i.id !== null && rootFileOfMember(i.name, memberId)).map((i) => i.name)
}

/** Every stored file of the member that the folder rules can find. */
export async function listMemberFiles(admin: Admin, memberId: string): Promise<StoredFile[]> {
  const out: StoredFile[] = []
  for (const bucket of ERASE_BUCKETS) {
    for (const path of await listMemberFolder(admin, bucket, memberId)) out.push({ bucket, path })
    for (const path of await listMemberRootFiles(admin, bucket, memberId)) out.push({ bucket, path })
  }
  return out
}

const count = async (q: PromiseLike<{ count: number | null; error: { message: string } | null }>): Promise<number> => {
  const { count: n, error } = await q
  if (error) throw new Error(error.message)
  return n ?? 0
}

/** Does a stored file still exist? (A list of its folder, filtered by name.) */
export async function fileExists(admin: Admin, f: StoredFile): Promise<boolean> {
  const i = f.path.lastIndexOf('/')
  const folder = i >= 0 ? f.path.slice(0, i) : ''
  const name = i >= 0 ? f.path.slice(i + 1) : f.path
  const { data, error } = await withStorageRetry(() => admin.storage.from(f.bucket).list(folder, { limit: 100, search: name }))
  if (error) throw new Error(`storage list failed (${f.bucket})`)
  return (data ?? []).some((x) => x.name === name && x.id !== null)
}

/** The leftover facts of one erased account. `knownFiles` = the files the erase
 *  found before removing the rows that named them (account_erasures.files). */
export async function loadEraseLeftoverFacts(admin: Admin, memberId: string, knownFiles: StoredFile[] = []): Promise<EraseLeftoverFacts> {
  const { data: profile, error: pe } = await admin
    .from('profiles')
    .select('full_name, email, cnic_name, display_name, phone_number, whatsapp, secondary_phone, cnic_number, cnic_image_path, address, area, avatar_url, avatar_pending_url, name_rereview_from')
    .eq('id', memberId)
    .maybeSingle()
  if (pe) throw new Error(pe.message)
  const { data: tutor, error: te } = await admin
    .from('tutor_profiles')
    .select('full_name, email, slug, phone_number, whatsapp_number, headline, bio, area, degrees, certifications, specialty_subjects, avatar_url, cover_image_url, cnic_front_url, cnic_back_url, selfie_url, video_intro_url, experience_letter_url, video_youtube_id')
    .eq('id', memberId)
    .maybeSingle()
  if (te) throw new Error(te.message)
  const [documents, addressSuggestions, areas, photoRotations, otps, messagesNotDeleted, receiptPaths, jobContacts] = await Promise.all([
    count(admin.from('user_documents').select('id', { count: 'exact', head: true }).eq('user_id', memberId)),
    count(admin.from('address_suggestions').select('user_id', { count: 'exact', head: true }).eq('user_id', memberId)),
    count(admin.from('tutor_areas').select('tutor_id', { count: 'exact', head: true }).eq('tutor_id', memberId)),
    count(admin.from('avatar_rotations').select('user_id', { count: 'exact', head: true }).eq('user_id', memberId)),
    count(admin.from('phone_otps').select('user_id', { count: 'exact', head: true }).eq('user_id', memberId)),
    count(admin.from('messages').select('id', { count: 'exact', head: true }).eq('sender_id', memberId).neq('body', DELETED_MESSAGE)),
    count(admin.from('payments').select('id', { count: 'exact', head: true }).eq('user_id', memberId).or('screenshot_path.not.is.null,refund_proof_path.not.is.null')),
    count(admin.from('job_contacts').select('job_id', { count: 'exact', head: true }).eq('parent_account_id', memberId).or('contact_phone.not.is.null,contact_whatsapp.not.is.null,contact_email.not.is.null,contact_address.not.is.null')),
  ])
  let storageFiles = (await listMemberFiles(admin, memberId)).length
  for (const f of knownFiles) if (await fileExists(admin, f)) storageFiles++
  const { data: au } = await admin.auth.admin.getUserById(memberId)
  const user = au?.user ?? null
  return {
    profile: (profile as Record<string, unknown> | null) ?? null,
    tutor: (tutor as Record<string, unknown> | null) ?? null,
    documents,
    addressSuggestions,
    areas,
    photoRotations,
    otps,
    messagesNotDeleted,
    receiptPaths,
    jobContacts,
    storageFiles,
    authEmailLeft: !!user && !/^erased-[0-9a-f-]{36}@users\.tutormint\.org$/i.test(user.email ?? ''),
    authPhoneLeft: !!user && !!(user.phone ?? '').trim(),
  }
}

/** The leftovers of one erased account (empty = complete). */
export async function eraseLeftoversOf(admin: Admin, memberId: string, knownFiles: StoredFile[] = []): Promise<string[]> {
  return eraseLeftovers(await loadEraseLeftoverFacts(admin, memberId, knownFiles))
}
