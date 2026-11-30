// scripts/preview-pr25-logo.tsx — PR-25 Part D eyeball check: renders two
// invented-data creatives (light + dark template) with the lockup logo to a
// folder given as the first argument. Writes nothing else; reads no database.
//   npx tsx scripts/preview-pr25-logo.tsx <outDir>
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import QRCode from 'qrcode'
import { renderSocialBanner, type BannerTutor } from '../app/api/admin/social/image/render'

async function main() {
  const out = process.argv[2]
  const uri = (f: string) => `data:image/png;base64,${readFileSync(join('public/brand', f)).toString('base64')}`
  const tutor: BannerTutor = {
    id: '00000000-0000-4000-8000-000000000001',
    slug: 'invented-tutor',
    full_name: 'Invented Display Name',
    headline: 'Maths made simple',
    city: 'Lahore',
    area: 'DHA',
    rating_avg: 0,
    rating_count: 0,
    avatar_url: null,
    experience_years: 3,
    teaching_mode: 'Home Tutor',
    gender: 'female',
  }
  const qrDataUri = await QRCode.toDataURL('https://www.tutormint.org/tutor/invented-tutor', { margin: 1 })
  for (const [template, variant] of [['verified', 0], ['verified', 1], ['spotlight', 0]] as const) {
    const res = renderSocialBanner({
      tutor,
      badges: ['Verified'],
      subjects: ['Matric Mathematics'],
      subjectParts: [{ level: 'Matric', subject: 'Mathematics' }],
      format: 'story',
      template: template as never,
      variant,
      qrDataUri,
      profileUrl: 'https://www.tutormint.org/tutor/invented-tutor',
      headline: '',
      verified: true,
      logoDataUri: uri('tutormint-monogram.png'),
      logoLockupDataUri: uri('tutormint-logo-tight.png'),
    })
    writeFileSync(join(out, `${template}-${variant}.png`), Buffer.from(await res.arrayBuffer()))
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
