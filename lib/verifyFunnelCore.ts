// lib/verifyFunnelCore.ts
//
// PR-42 Part B.6 (pure, test:pr42): the "Verify your account to apply" funnel
// for unpaid tutors — tapped Apply / View number → saw the sheet → tapped
// "Verify now" → paid (the fee paid after their first "Verify now" in the
// window). Each tutor counts once per step.

export type VerifyFunnelEvent = { userId: string; event: 'verify_sheet_tap' | 'verify_sheet_shown' | 'verify_sheet_verify_now'; at: string }
export type VerifyFunnel = { tapped: number; shown: number; verifyNow: number; paid: number }

export function verifyFunnel(events: VerifyFunnelEvent[], paidAt: Map<string, string>, sinceMs: number, nowMs: number): VerifyFunnel {
  const inWin = events.filter((e) => {
    const t = Date.parse(e.at)
    return t >= sinceMs && t <= nowMs
  })
  const who = (ev: VerifyFunnelEvent['event']) => new Set(inWin.filter((e) => e.event === ev).map((e) => e.userId))
  const firstVerify = new Map<string, number>()
  for (const e of inWin)
    if (e.event === 'verify_sheet_verify_now') {
      const t = Date.parse(e.at)
      if (!firstVerify.has(e.userId) || t < (firstVerify.get(e.userId) as number)) firstVerify.set(e.userId, t)
    }
  let paid = 0
  for (const [id, t] of firstVerify) {
    const p = paidAt.get(id)
    if (p && Date.parse(p) >= t) paid++
  }
  return { tapped: who('verify_sheet_tap').size, shown: who('verify_sheet_shown').size, verifyNow: firstVerify.size, paid }
}
