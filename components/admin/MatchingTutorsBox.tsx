'use client'

// "Matching tutors" on an open tuition's admin page (PR-37, PR-38; owner 27 Dec
// 2026).
//
// Loads on its own after the page (GET /api/admin/jobs/[id]/matching-tutors),
// so the page is never slower. Paid tutors only. Two sections — "Matching
// tutors", then (fewer than 5 exact) "Close matches" with a grey reason per
// row — 20 rows each with Load more; counts on top. An opted-out tutor is
// greyed with no button; a gendered tuition lists "Gender not set" tutors
// last; a tutor without a WhatsApp number uses the verified mobile ("Using
// mobile number"). "WhatsApp tutor" opens a tab in the
// tap (no popup blocker), asks the send route for the WhatsApp address with the
// ready message, and records "Sent ✓ by <name>, <time>" — shared with every
// staff member; the row moves to the bottom of its section. A row already sent
// asks "Already sent by … at …. Send again?" first. Numbers stay masked.

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { MessageCircle } from 'lucide-react'

import BadgeRow from '@/components/badges/BadgeRow'
import TimeAgo from '@/components/TimeAgo'
import { adminFetch } from '@/components/admin/adminFetch'
import { useToast } from '@/components/ui/Toast'
import { useConfirm } from '@/components/ui/ConfirmDialog'
import { formatDateTime } from '@/lib/datetime'
import {
  CLOSE_SECTION,
  compareMatchRows,
  countsLine,
  EXACT_SECTION,
  GENDER_NOT_SET_LINE,
  MATCH_PAGE_SIZE,
  NO_MATCH_LINE,
  NO_NUMBER_LINE,
  NOT_OPEN_LINE,
  OPTED_OUT_LINE,
  pageOf,
  USING_MOBILE_LINE,
  sendAgainQuestion,
  type MatchRow,
  type MatchSections,
} from '@/lib/matchingTutorsCore'

type Box = { open: false; status: string } | { open: true; job: { ref: string | null }; sections: MatchSections; ms: number }

export default function MatchingTutorsBox({ jobId }: { jobId: string }) {
  const [box, setBox] = useState<Box | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [shown, setShown] = useState({ exact: MATCH_PAGE_SIZE, close: MATCH_PAGE_SIZE })

  // "Try again" bumps the attempt; the box loads after the page (its own call).
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    adminFetch<Box & { error?: string }>(`/api/admin/jobs/${encodeURIComponent(jobId)}/matching-tutors`).then(({ ok, data }) => {
      if (!live) return
      if (!ok || !data) {
        setFailed(data?.error ?? 'The matching tutors could not be loaded.')
        return
      }
      setFailed(null)
      setBox(data)
    })
    return () => {
      live = false
    }
  }, [jobId, attempt])

  // A send stamps the row and moves it to the bottom of its section.
  const markSent = (tutorId: string, sent: MatchRow['sent']) => {
    setBox((b) => {
      if (!b || !b.open) return b
      const stamp = (rows: MatchRow[]) => rows.map((r) => (r.tutorId === tutorId ? { ...r, sent } : r)).sort(compareMatchRows)
      return { ...b, sections: { exact: stamp(b.sections.exact), close: stamp(b.sections.close) } }
    })
  }

  return (
    <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4 sm:p-5" aria-labelledby="matching-tutors-title">
      <h2 id="matching-tutors-title" className="text-xs font-black uppercase tracking-wide text-gray-500">
        Matching tutors
      </h2>
      {failed ? (
        <div className="space-y-2">
          <p className="text-xs text-tm-red">{failed}</p>
          <button type="button" onClick={() => {
            setFailed(null)
            setAttempt((n) => n + 1)
          }} className="inline-flex min-h-[44px] items-center rounded-xl border border-gray-200 px-4 text-xs font-bold text-tm-navy hover:border-tm-navy">
            Try again
          </button>
        </div>
      ) : !box ? (
        <p className="text-xs text-gray-500" aria-live="polite">
          Finding tutors who match this tuition…
        </p>
      ) : !box.open ? (
        <p className="text-xs text-gray-500">{NOT_OPEN_LINE}.</p>
      ) : (
        <Sections jobId={jobId} sections={box.sections} shown={shown} setShown={setShown} onSent={markSent} />
      )}
    </section>
  )
}

function Sections({
  jobId,
  sections,
  shown,
  setShown,
  onSent,
}: {
  jobId: string
  sections: MatchSections
  shown: { exact: number; close: number }
  setShown: (f: (s: { exact: number; close: number }) => { exact: number; close: number }) => void
  onSent: (tutorId: string, sent: MatchRow['sent']) => void
}) {
  const line = useMemo(() => countsLine(sections), [sections])
  if (sections.exact.length === 0 && sections.close.length === 0) {
    return <p className="text-xs text-gray-500">{NO_MATCH_LINE}</p>
  }
  return (
    <div className="space-y-4">
      <p className="text-[11px] font-bold text-slate-700">{line}</p>
      {(['exact', 'close'] as const).map((key) => {
        const rows = sections[key]
        if (rows.length === 0) return null
        const page = pageOf(rows, 0, shown[key])
        return (
          <div key={key} className="space-y-1.5">
            <h3 className="text-[11px] font-black text-tm-navy">
              {key === 'exact' ? EXACT_SECTION : CLOSE_SECTION} ({rows.length})
            </h3>
            <ul className="divide-y divide-gray-100">
              {page.rows.map((r) => (
                <TutorRow key={r.tutorId} jobId={jobId} row={r} onSent={onSent} />
              ))}
            </ul>
            {page.more && (
              <button
                type="button"
                onClick={() => setShown((s) => ({ ...s, [key]: s[key] + MATCH_PAGE_SIZE }))}
                className="inline-flex min-h-[44px] items-center rounded-xl border border-gray-200 px-4 text-xs font-bold text-tm-navy hover:border-tm-navy"
              >
                Load more
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

function TutorRow({ jobId, row, onSent }: { jobId: string; row: MatchRow; onSent: (tutorId: string, sent: MatchRow['sent']) => void }) {
  const toast = useToast()
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const place = [row.area, row.city].filter(Boolean).join(', ')

  const send = async () => {
    if (busy) return
    if (row.sent) {
      const again = await confirm({
        title: 'Send again?',
        body: sendAgainQuestion(row.sent, formatDateTime(row.sent.at)),
        confirmLabel: 'Send again',
        destructive: false,
      })
      if (!again) return
    }
    // Opened in the tap (or the confirm tap), so no popup blocker.
    const tab = window.open('about:blank', '_blank')
    setBusy(true)
    const { ok, data } = await adminFetch<{ waHref?: string; sent?: MatchRow['sent']; error?: string }>(
      `/api/admin/jobs/${encodeURIComponent(jobId)}/matching-tutors/send`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tutorId: row.tutorId }) },
    )
    setBusy(false)
    if (!ok || !data?.waHref) {
      tab?.close()
      toast.error(data?.error ?? 'That did not open. Please try again.')
      return
    }
    if (tab) tab.location.href = data.waHref
    else window.open(data.waHref, '_blank')
    onSent(row.tutorId, data.sent ?? null)
    toast.success('WhatsApp opened. Recorded as sent.')
  }

  return (
    <li className={`flex flex-col gap-2 py-2.5 sm:flex-row sm:items-start sm:justify-between${row.optedOut ? ' rounded-lg bg-gray-50 px-2' : ''}`}>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/admin/users/${row.tutorId}?from=${encodeURIComponent(`/admin/jobs/${jobId}`)}`}
            className="text-xs font-black text-tm-navy hover:text-tm-red hover:underline"
          >
            {row.name}
          </Link>
          {row.badges.length > 0 && <BadgeRow badges={row.badges} size="sm" nowrap />}
          {row.sameArea && <span className="rounded-full bg-tm-tint-green px-2 py-0.5 text-[10px] font-bold text-tm-green-deep">Same area</span>}
          {row.genderNotSet && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-bold text-gray-600">{GENDER_NOT_SET_LINE}</span>}
        </div>
        {row.reason && <p className="text-[11px] text-gray-500">{row.reason}</p>}
        {place && <p className="text-[11px] text-slate-700">{place}</p>}
        {row.subjects.length > 0 && <p className="text-[11px] text-slate-700">Teaches: {row.subjects.join(', ')}</p>}
        <p className="text-[10px] text-gray-500">
          {row.lastActiveAt ? (
            <>
              Last active <TimeAgo iso={row.lastActiveAt} />
            </>
          ) : (
            'Not active yet'
          )}
          {row.maskedPhone && <span className="ml-2 font-mono">{row.maskedPhone}</span>}
        </p>
        {row.sent && (
          <p className="text-[11px] font-bold text-tm-green-deep">
            Sent ✓ by {row.sent.by ?? 'a staff member'}, {formatDateTime(row.sent.at)}
          </p>
        )}
      </div>
      {row.optedOut ? (
        <span className="text-[11px] font-bold text-gray-500">{OPTED_OUT_LINE}</span>
      ) : row.hasNumber ? (
        <div className="flex shrink-0 flex-col items-start gap-0.5 sm:items-end">
        <button
          type="button"
          onClick={() => void send()}
          aria-busy={busy}
          disabled={busy}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-tm-green-deep px-4 text-xs font-bold text-white hover:bg-tm-green-deep-hover disabled:opacity-60"
        >
          <MessageCircle aria-hidden size={14} />
          WhatsApp tutor
        </button>
        {row.usingMobile && <span className="text-[10px] text-gray-500">{USING_MOBILE_LINE}</span>}
        </div>
      ) : (
        <span className="text-[11px] text-gray-500">{NO_NUMBER_LINE}</span>
      )}
    </li>
  )
}
