/**
 * scripts/report-pr48-counts.ts — READ-ONLY. PR-48 counts from production with
 * the screen's own rules (lib/staffContactCore): over the People → Tutors and
 * Parents lists (the stored admin_list_rows, excluded rows left out), how many
 * cards gain a WhatsApp button through the fallback, how many show the new
 * Email button, and how many stay "No contact details". Counts only — no
 * name, phone or email is printed.
 *   npx tsx --env-file=.env.local scripts/report-pr48-counts.ts
 */
// @ts-expect-error pg ships no bundled types
import pg from 'pg'
import { emailFollowState, staffWhatsAppNumber, usableEmail } from '../lib/staffContactCore'
import { normalisePkMobile } from '../lib/phone'

type Row = Record<string, unknown>

async function main() {
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } })
  await c.connect()
  await c.query('set default_transaction_read_only = on')
  const { rows } = await c.query(
    `select l.list, p.whatsapp, tp.whatsapp_number, p.phone_number, p.phone_verified_at, p.email, p.email_pending_confirm,
            coalesce((l.tags->>'paid') = 'paid', false) as paid
       from admin_list_rows l
       join profiles p on p.id = l.member_id
       left join tutor_profiles tp on tp.id = l.member_id
      where l.list in ('people:tutor', 'people:parent')
        and coalesce((l.tags->>'excluded')::boolean, false) = false`,
  )
  await c.end()
  const now = Date.now()
  for (const list of ['people:tutor', 'people:parent']) {
    const rs = (rows as Row[]).filter((r) => r.list === list)
    let before = 0
    let after = 0
    let gained = 0
    let lost = 0
    let usingMobile = 0
    let email = 0
    let none = 0
    let typedUnverifiedOnly = 0
    for (const r of rs) {
      const verified = !!r.phone_verified_at
      const facts = { whatsapp: r.whatsapp as string | null, whatsappNumber: r.whatsapp_number as string | null, mobile: r.phone_number as string | null, mobileVerified: verified }
      // Before PR-48: tutors — a button only with a verified mobile (noMobile), on
      // whatsapp || whatsapp_number || phone; parents — any number on file.
      const anyNumber = normalisePkMobile((facts.whatsapp || facts.whatsappNumber || facts.mobile) ?? null)
      const had = list === 'people:tutor' ? verified && !!anyNumber : !!anyNumber
      const n = staffWhatsAppNumber(facts)
      const has = !!n.msisdn
      if (had) before++
      if (has) after++
      if (has && !had) gained++
      if (had && !has) lost++
      if (n.source === 'mobile') usingMobile++
      if (!has && normalisePkMobile(facts.mobile)) typedUnverifiedOnly++
      const st = emailFollowState({ reachable: has, hasEmail: usableEmail(r.email as string | null, !!r.email_pending_confirm), lastEmailedAt: null }, now)
      if (st.kind === 'email') email++
      if (st.kind === 'no_contact') none++
    }
    console.log(`${list}: cards ${rs.length}`)
    console.log(`  WhatsApp button before ${before} · after ${after} · gained through the fallback ${gained} · lost ${lost}`)
    console.log(`  "Using mobile" (no separate WhatsApp, verified mobile) ${usingMobile}`)
    console.log(`  no WhatsApp button but a typed, UNverified mobile ${typedUnverifiedOnly}`)
    console.log(`  Email button (no WhatsApp number or verified mobile, a usable email) ${email} · "No contact details" ${none}`)
  }
}

main().catch((e) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
