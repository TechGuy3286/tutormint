import Link from 'next/link'
import { loadAvatarFacts } from '@/lib/memberAvatars'
import AdminAvatar from '@/components/admin/AdminAvatar'
import { requireAdminRole, SCREEN_ACCESS } from '@/lib/adminAuth'
import { loadOpenDuplicatePairs } from '@/lib/memberDuplicates'
import { DUP_WORDS, dupStrong } from '@/lib/peopleDirectoryCore'
import DuplicateActions from '@/components/admin/DuplicateActions'

// People → Possible duplicates (owner, 26 Oct 2026): every open pair (the People
// cards' own rule, minus the pairs marked "Not a duplicate"), each with Merge
// and Not a duplicate. Owner only acts; the Partner views.

export const dynamic = 'force-dynamic'

export default async function DuplicatesPage() {
  await requireAdminRole(...SCREEN_ACCESS.memberMerge)
  const pairs = await loadOpenDuplicatePairs()
  const avatars = await loadAvatarFacts(pairs.flatMap((p) => [p.aId, p.bId]))
  // PR-23: strong matches first (they come sorted), weak ones grey with no Merge.
  const strongN = pairs.filter((p) => dupStrong(p.reason)).length
  return (
    <div className="space-y-4">
      <header>
        <h2 className="text-lg font-black text-tm-navy">Possible duplicates</h2>
        <p className="text-xs text-gray-500">
          {pairs.length} open {pairs.length === 1 ? 'pair' : 'pairs'} · {strongN} strong (the same CNIC, verified mobile or verified email — Merge) · {pairs.length - strongN} weak (a similar name in the same city — a note only).
        </p>
      </header>
      {pairs.length === 0 ? (
        <p className="rounded-2xl border border-gray-200 bg-white p-6 text-center text-xs text-gray-500">No open pairs.</p>
      ) : (
        <ul className="space-y-2" data-duplicate-pairs="">
          {pairs.map((p) => (
            <li key={`${p.aId}|${p.bId}`} data-dup-strength={dupStrong(p.reason) ? 'strong' : 'weak'} className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-3 text-xs ${dupStrong(p.reason) ? 'border-tm-red/40 bg-white' : 'border-gray-200 bg-gray-100'}`}>
              <span className="flex flex-wrap items-center gap-1.5">
                <AdminAvatar name={p.aName} src={avatars[p.aId]?.src ?? null} gender={avatars[p.aId]?.gender ?? null} className="h-8 w-8 text-[10px]" px={32} />
                <Link href={`/admin/users/${p.aId}`} className="font-black text-tm-navy hover:underline">
                  {p.aName}
                </Link>
                {' and '}
                <AdminAvatar name={p.bName} src={avatars[p.bId]?.src ?? null} gender={avatars[p.bId]?.gender ?? null} className="h-8 w-8 text-[10px]" px={32} />
                <Link href={`/admin/users/${p.bId}`} className="font-black text-tm-navy hover:underline">
                  {p.bName}
                </Link>
                <span className={dupStrong(p.reason) ? 'font-bold text-tm-red' : 'text-gray-600'}>
                  {' '}
                  · {p.role === 'tutor' ? 'tutors' : 'parents'} · {DUP_WORDS[p.reason]}
                </span>
              </span>
              {dupStrong(p.reason) && <DuplicateActions aId={p.aId} bId={p.bId} reason={p.reason} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
