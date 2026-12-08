'use client'

import { useRouter } from 'next/navigation'

import { myDayHref } from '@/lib/myDayCore'

// PR-29 — My day's staff picker (the Owner, and accounts on the
// 'staff.all_rows' grant). Choosing a name opens that staff member's day; the
// server decides again whether the viewer may see it.

export default function StaffPicker({ options, value, viewerId }: { options: { id: string; name: string }[]; value: string; viewerId: string }) {
  const router = useRouter()
  return (
    <label className="flex flex-wrap items-center gap-2 text-xs font-bold text-tm-navy">
      Staff member
      <select
        value={value}
        onChange={(e) => router.push(myDayHref(e.target.value === viewerId ? null : e.target.value))}
        className="min-h-[44px] rounded-xl border border-gray-300 bg-white px-3 text-xs font-semibold text-slate-800"
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.id === viewerId ? `${o.name} (you)` : o.name}
          </option>
        ))}
      </select>
    </label>
  )
}
