import { NextResponse } from 'next/server'
import { randomBytes } from 'node:crypto'
import { cookies } from 'next/headers'
import { parseBody, z } from '@/lib/validate'
import { rateLimit, callerIp } from '@/lib/rateLimit'
import { confirmRemoval, requestRemovalCode } from '@/lib/numberRemoval'
import { DEVICE_COOKIE, REMOVE_TOO_MANY, validDeviceId } from '@/lib/numberRemovalCore'

// POST /api/tuitions/remove-number — "This is my number — please remove it"
// (PR-28 Part E). Public: the person whose number a tuition shows may not
// have an account. Rules: lib/numberRemovalCore.ts.
//
//   { action: 'request', jobId, mobile }         the number must be the
//        tuition's; sends one SMS code. ≤ 3 a day per device and per address
//        (and lib/otp: ≤ 3 a number a day).
//   { action: 'confirm', jobId, mobile, code }   checks the code; pauses every
//        tuition with the number, adds it to Do not use, rings the Owner.
//
// Never answers with the number, any part of it, or which digits differ.

export const dynamic = 'force-dynamic'

const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('request'), jobId: z.guid(), mobile: z.string().trim().min(7).max(24) }),
  z.object({ action: z.literal('confirm'), jobId: z.guid(), mobile: z.string().trim().min(7).max(24), code: z.string().trim().min(4).max(12) }),
])

export async function POST(request: Request) {
  const parsed = await parseBody(request, Body)
  if (!parsed.ok) return parsed.response
  const body = parsed.data

  const jar = await cookies()
  const existing = validDeviceId(jar.get(DEVICE_COOKIE)?.value)
  const device = existing ?? randomBytes(18).toString('base64url')
  const ip = callerIp(request)

  let res: NextResponse
  if (body.action === 'request') {
    // Both budgets are spent on every request, matching or not, so guessing
    // the number costs the same as asking for a code.
    const [byIp, byDevice] = await Promise.all([rateLimit('number_removal', `ip:${ip}`), rateLimit('number_removal', `dev:${device}`)])
    if (!byIp.allowed || !byDevice.allowed) {
      res = NextResponse.json({ error: REMOVE_TOO_MANY }, { status: 429 })
    } else {
      const r = await requestRemovalCode(body.jobId, body.mobile)
      res = r.ok ? NextResponse.json({ success: true }) : NextResponse.json({ error: r.error }, { status: r.status })
    }
  } else {
    const limit = await rateLimit('number_removal_verify', `ip:${ip}`)
    if (!limit.allowed) {
      res = NextResponse.json({ error: 'Too many tries. Please wait an hour and try again.' }, { status: 429 })
    } else {
      const r = await confirmRemoval(body.jobId, body.mobile, body.code)
      res = r.ok
        ? NextResponse.json({ success: true, message: r.message })
        : NextResponse.json({ error: r.error, expired: r.expired, locked: r.locked }, { status: r.status })
    }
  }
  res.headers.set('Cache-Control', 'no-store')
  if (!existing) {
    res.cookies.set(DEVICE_COOKIE, device, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 365 * 86_400 })
  }
  return res
}
