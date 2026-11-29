// lib/slugFixCore.ts — PURE (PR-24 Part C.1, owner 29 Nov 2026).
//
// "Fix address" on the admin member page (Owner only, never automatic): when a
// tutor's shown name no longer matches their profile address ("Sidra Iqbal" at
// /tutor/sidra-noorkhan-tutor), the Owner makes a new address from the current
// name (tutor_canonical_slug: name, main subject, "tutor", city). The old
// address is kept in slug_history and answers a permanent (308) redirect.

const tokens = (s: string | null | undefined) =>
  (s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2)

/** Words of a name that are not part of telling people apart. */
const SKIP = new Set(['muhammad', 'mohammad', 'muhammed', 'mohammed', 'syed', 'mr', 'mrs', 'ms', 'miss', 'dr', 'hafiz'])

/**
 * Does the address still read as this name? Every name word (prefixes such as
 * Muhammad / Syed left out) must be a word of the address. An empty name or
 * address never asks for a fix.
 */
export function slugMatchesName(slug: string | null | undefined, name: string | null | undefined): boolean {
  const s = new Set(tokens(slug))
  const n = tokens(name).filter((t) => !SKIP.has(t))
  if (s.size === 0 || n.length === 0) return true
  return n.every((t) => s.has(t))
}

/** The button shows for the Owner, on a tutor whose address no longer matches. */
export function showFixAddress(o: { isOwner: boolean; isTutor: boolean; erased: boolean; slug: string | null | undefined; name: string | null | undefined }): boolean {
  return o.isOwner && o.isTutor && !o.erased && !!o.slug && !slugMatchesName(o.slug, o.name)
}

/** The new address is only worth applying when it is different and reads as the name. */
export function fixAddressProblem(oldSlug: string | null, next: string | null, name: string | null): string | null {
  if (!next) return 'A new address could not be made from this name.'
  if (next === oldSlug) return 'The address already matches the name.'
  if (!slugMatchesName(next, name)) return 'The new address still does not match the name. Check the name first.'
  return null
}
