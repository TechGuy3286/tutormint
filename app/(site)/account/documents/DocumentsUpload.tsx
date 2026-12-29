'use client'

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import IdentityCard from '@/components/identity/IdentityCard'
import type { Identity } from '@/lib/identity'

/** PR-42: the shared identity card (number first, then both photos). */
export default function DocumentsUpload() {
  const [identity, setIdentity] = useState<Identity | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    fetch('/api/identity', { headers: { accept: 'application/json' } })
      .then((r) => r.json())
      .then((j) => {
        if (!live) return
        if (j?.identity) setIdentity(j.identity as Identity)
        else setFailed(true)
      })
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [])
  if (failed) return <p className="rounded-2xl bg-white p-4 text-sm text-tm-red">This could not load. Please refresh the page.</p>
  if (!identity)
    return (
      <div className="grid place-items-center rounded-2xl bg-white py-8">
        <Loader2 aria-label="Loading" size={22} className="animate-spin text-gray-500" />
      </div>
    )
  return <IdentityCard identity={identity} role="tutor" />
}
