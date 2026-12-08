import Link from 'next/link'

import { JOINED_KEYS, JOINED_LABEL, SORT_LABEL, joinedLabel, type JoinedKey, type JoinedSel, type JoinSort } from '@/lib/joinedFilterCore'

// PR-30 Part C — the "Joined" filter (Today · Yesterday · Last 7 days · This
// month · Last month · Custom dates, each with its count) and the sort
// (Newest first · Oldest first) on People → Tutors / Parents and My day.
// Plain links and one GET form: everything stays in the address, so Back,
// Export CSV and "Start follow-ups" keep it. Rules: lib/joinedFilterCore.

type Keep = Record<string, string | undefined | null>

function href(basePath: string, keep: Keep, extra: Keep): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries({ ...keep, ...extra })) if (v) p.set(k, v)
  const s = p.toString()
  return s ? `${basePath}?${s}` : basePath
}

const pill = (on: boolean) =>
  `inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3 text-xs font-bold ${
    on ? 'border-tm-navy bg-tm-navy text-white' : 'border-gray-200 bg-white text-tm-navy hover:border-tm-navy'
  }`

export default function JoinedFilter({
  basePath,
  keep,
  sel,
  sort,
  counts,
  showSort = true,
  idPrefix = 'joined',
}: {
  basePath: string
  /** The rest of the address (without joined / jfrom / jto / sort / n). */
  keep: Keep
  sel: JoinedSel | null
  sort: JoinSort | null
  /** Count per Joined key (missing = no number shown). */
  counts: Partial<Record<JoinedKey, number>>
  showSort?: boolean
  idPrefix?: string
}) {
  const current: Keep = { joined: sel?.key, jfrom: sel?.key === 'custom' ? sel.from : undefined, jto: sel?.key === 'custom' ? sel.to : undefined }
  const keepSort: Keep = { sort: sort ?? undefined }
  const n = (k: JoinedKey) => (typeof counts[k] === 'number' ? ` (${counts[k]})` : '')
  return (
    <div className="space-y-2" data-joined-filter="">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Joined">
        <span className="text-xs font-bold text-gray-600">Joined</span>
        <Link href={href(basePath, keep, keepSort)} aria-current={!sel ? 'true' : undefined} className={pill(!sel)}>
          Any time
        </Link>
        {JOINED_KEYS.filter((k) => k !== 'custom').map((k) => (
          <Link key={k} href={href(basePath, keep, { ...keepSort, joined: k })} aria-current={sel?.key === k ? 'true' : undefined} className={pill(sel?.key === k)}>
            {JOINED_LABEL[k]}
            {n(k)}
          </Link>
        ))}
        {sel?.key === 'custom' && (
          <span className={pill(true)} aria-current="true">
            {joinedLabel(sel)}
            {n('custom')}
          </span>
        )}
      </div>
      <form method="get" action={basePath} className="flex flex-wrap items-end gap-2">
        {Object.entries({ ...keep, ...keepSort }).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
        <input type="hidden" name="joined" value="custom" />
        <label className="text-xs" htmlFor={`${idPrefix}-from`}>
          <span className="mb-1 block font-bold text-gray-600">{JOINED_LABEL.custom}: from</span>
          <input
            id={`${idPrefix}-from`}
            type="date"
            name="jfrom"
            required
            defaultValue={sel?.key === 'custom' ? sel.from : undefined}
            className="min-h-[40px] rounded-xl border border-gray-200 bg-white px-3 text-xs"
          />
        </label>
        <label className="text-xs" htmlFor={`${idPrefix}-to`}>
          <span className="mb-1 block font-bold text-gray-600">to</span>
          <input
            id={`${idPrefix}-to`}
            type="date"
            name="jto"
            required
            defaultValue={sel?.key === 'custom' ? sel.to : undefined}
            className="min-h-[40px] rounded-xl border border-gray-200 bg-white px-3 text-xs"
          />
        </label>
        <button type="submit" className="min-h-[40px] rounded-xl border border-gray-200 bg-white px-4 text-xs font-bold text-tm-navy hover:border-tm-navy">
          Apply dates
        </button>
      </form>
      {showSort && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Sort">
          <span className="text-xs font-bold text-gray-600">Sort</span>
          <Link href={href(basePath, keep, current)} aria-current={!sort ? 'true' : undefined} className={pill(!sort)}>
            Usual order
          </Link>
          {(['newest', 'oldest'] as const).map((s) => (
            <Link key={s} href={href(basePath, keep, { ...current, sort: s })} aria-current={sort === s ? 'true' : undefined} className={pill(sort === s)}>
              {SORT_LABEL[s]}
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
