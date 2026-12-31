// lib/staffContact.ts — server. The number a staff WhatsApp action uses for one
// member, read fresh (PR-48; the rule is lib/staffContactCore
// staffWhatsAppNumber: the saved WhatsApp number, else the OTP-verified mobile,
// else none). Never writes a number. Service role, admin routes only.

import 'server-only'

import { createAdminClient } from '@/lib/supabase/admin'
import { staffWhatsAppNumber, type WaSource } from '@/lib/staffContactCore'

type Admin = NonNullable<ReturnType<typeof createAdminClient>>

export type StaffNumber = { msisdn: string | null; source: WaSource }

export async function loadStaffWhatsApp(admin: Admin, memberId: string): Promise<StaffNumber> {
  const [{ data: p }, { data: tp }] = await Promise.all([
    admin.from('profiles').select('whatsapp, phone_number, phone_verified_at').eq('id', memberId).maybeSingle(),
    admin.from('tutor_profiles').select('whatsapp_number').eq('id', memberId).maybeSingle(),
  ])
  if (!p) return { msisdn: null, source: null }
  return staffWhatsAppNumber({
    whatsapp: (p.whatsapp as string | null) ?? null,
    whatsappNumber: (tp?.whatsapp_number as string | null) ?? null,
    mobile: (p.phone_number as string | null) ?? null,
    mobileVerified: !!p.phone_verified_at,
  })
}

/** The plain error when a member has neither. */
export const NO_WHATSAPP_ERROR = 'This member has no WhatsApp number or verified mobile.'
