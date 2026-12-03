// scripts/test-pr27.ts — PR-27 (owner, 2 Dec 2026). Invented data only.
//   A  a revealed number is shown ONCE (never beside its masked teaser), with
//      Call (tel:) and WhatsApp (api.whatsapp.com) buttons ≥ 40 px; no number in
//      the cached HTML.
//   B  a school/academy tuition speaks as the institution, never "our child".
//   C  "Mode" is how it happens; the Job Type has its own "Job type" row;
//      JobPosting stays right (TELECOMMUTE only for online).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { ToastProvider } from '../components/ui/Toast'
import ViewNumberLink from '../components/ViewNumberLink'
import RevealedNumber from '../components/RevealedNumber'
import { ContactLine } from '../components/viewer/TuitionViewer'
import JobCard, { type JobCardData } from '../components/JobCard'
import { revealedNumberParts, uniqueNumbers } from '../lib/revealedNumberCore'
import {
  hasParentVoice,
  institutionDescription,
  institutionName,
  isAiWritten,
  isInstitutionPost,
  revoiceProblem,
} from '../lib/tuitionVoiceCore'
import { composeJobCopy, jobCopySystem } from '../lib/ai/jobBrief'
import { EXTRACT_SYSTEM, IMAGE_EXTRACT_SYSTEM, mapAiAnswer, type AiLists } from '../lib/aiTuitionExtractCore'
import { tuitionMode } from '../lib/tuitionModeCore'
import { jobPostingJsonLd } from '../lib/seo'

const read = (p: string) => readFileSync(p, 'utf8')
const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} }
const render = (node: ReactNode) =>
  renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router as never }, createElement(ToastProvider, null, node)))

// Invented numbers only.
const MOBILE = '923001112233'
const SHOWN = '0300 1112233'
const TEASER = '0300 •••••••'

// ── Part A ─────────────────────────────────────────────────────────────────

test('A: a revealed number is its display form + tel: + api.whatsapp.com', () => {
  const p = revealedNumberParts({ phone: MOBILE })
  assert.equal(p.display, SHOWN)
  assert.equal(p.telHref, `tel:+${MOBILE}`)
  assert.equal(p.waHref, `https://api.whatsapp.com/send?phone=${MOBILE}`)
  const local = revealedNumberParts({ phone: '0300-1112233', waText: 'Hello' })
  assert.equal(local.telHref, `tel:+${MOBILE}`)
  assert.ok(local.waHref?.startsWith(`https://api.whatsapp.com/send?phone=${MOBILE}&text=`))
  assert.ok(!JSON.stringify(p).includes('wa.me'))
  // the same mobile in two formats is one number
  assert.deepEqual(uniqueNumbers(['03001112233', MOBILE, '+92 300 1112233', null, '']), ['03001112233'])
})

test('A: RevealedNumber draws the number once with Call and WhatsApp, 40 px targets', () => {
  const html = render(createElement(RevealedNumber, { phone: MOBILE }))
  assert.equal(html.split(SHOWN).length - 1, 1)
  assert.match(html, /href="tel:\+923001112233"[^>]*>.*Call/)
  assert.match(html, /href="https:\/\/api\.whatsapp\.com\/send\?phone=923001112233"/)
  assert.equal((html.match(/min-h-\[40px\]/g) ?? []).length, 2)
  assert.match(html, /data-tap="call"/)
  assert.match(html, /data-tap="whatsapp"/)
})

test('A: after reveal the teaser is REPLACED — never "0300 ••••••• 0300 1112233"', () => {
  const revealed = render(
    createElement(ViewNumberLink, {
      jobId: 'j1',
      teaser: TEASER,
      signedIn: true,
      canReveal: true,
      initialContact: { phone: MOBILE, whatsapp: '03001112233', email: null, textPhones: ['+92 300 1112233'] },
    }),
  )
  assert.ok(!revealed.includes('•'), 'no masked dots once revealed')
  assert.equal(revealed.split(SHOWN).length - 1, 1, 'the number appears exactly once')
  assert.ok(revealed.includes('Call') && revealed.includes('WhatsApp'))
  assert.ok(!revealed.includes('View number'))

  const before = render(createElement(ViewNumberLink, { jobId: 'j1', teaser: TEASER, signedIn: true, canReveal: true }))
  assert.ok(before.includes(TEASER) && before.includes('View number'))
  assert.ok(!before.includes(SHOWN))
})

test('A: the cached tuition page HTML holds only the teaser (no viewer = guest render)', () => {
  const html = render(createElement(ContactLine, { jobId: 'j1', teaser: TEASER }))
  assert.ok(html.includes(TEASER))
  assert.ok(html.includes('View number'))
  assert.ok(!/\d{4}\s?\d{7}/.test(html), 'no full number in the server HTML')
  // The page hands ContactLine the teaser only; the number arrives from the
  // signed-in reveal (/api/contact/reveal, /api/viewer/tuition) in the browser.
  const page = read('app/(site)/tuitions/[city]/[slug]/page.tsx')
  assert.match(page, /<ContactLine jobId=\{job\.id\} teaser=\{job\.contactTeaser\} \/>/)
  assert.doesNotMatch(page, /revealedContact|initialContact/)
  const viewer = read('components/viewer/TuitionViewer.tsx')
  assert.doesNotMatch(viewer, /Contact: \{revealed \? null/, 'the old teaser-beside-number line is gone')
})

test('A: every reveal place uses the one RevealedNumber (tuition, posted-by/parent/messages, tutor contact)', () => {
  for (const f of ['components/ViewNumberLink.tsx', 'components/ContactReveal.tsx', 'components/viewer/TutorViewer.tsx']) {
    assert.match(read(f), /<RevealedNumber /, f)
    assert.doesNotMatch(read(f), /wa\.me\//, f)
  }
  // Cards never reveal: masked teaser + a link to the tuition page.
  const card = read('components/JobCard.tsx')
  assert.doesNotMatch(card, /contact\/reveal|RevealedNumber/)
})

// ── Part B ─────────────────────────────────────────────────────────────────

test('B: which posts speak as a school or academy', () => {
  assert.equal(isInstitutionPost({ jobType: 'STEM Teacher' }), true)
  assert.equal(isInstitutionPost({ jobType: 'Primary Teacher', school: 'Example School' }), true)
  assert.equal(isInstitutionPost({ jobType: 'Home Tutor', school: 'Example School' }), false, "a home tutor's school is the child's")
  assert.equal(isInstitutionPost({ jobType: 'Online Tutor' }), false)
  assert.equal(isInstitutionPost({ jobType: 'Online Tutor', title: 'Online Tutor | Grade 5 | Example Academy | Lahore', city: 'Lahore' }), true)
  assert.equal(institutionName({ jobType: 'STEM Teacher', title: 'STEM Teacher Required | Grade 3–5 | Example School Campus | Lahore', city: 'Lahore' }), 'Example School Campus')
  assert.ok(hasParentVoice('We are looking for a STEM teacher for our child in Grade 3–5.'))
  assert.ok(hasParentVoice('for my son'))
  assert.ok(!hasParentVoice('We are hiring a STEM Teacher for Grade 3–5 at Example School.'))
})

test('B: the composed description speaks as the institution', () => {
  const sel = { level: 'Grade 3–5', levels: ['Grade 3–5'], subjects: ['Science'], city: 'Lahore', area: 'Bahria Town', mode: 'STEM Teacher', budgetMin: null, budgetMax: null, schedule: null, school: 'Example School' }
  const c = composeJobCopy(sel)
  assert.match(c.description, /^We are hiring a STEM Teacher for Grade 3–5 at Example School\./)
  assert.ok(!hasParentVoice(c.description))
  const home = composeJobCopy({ ...sel, mode: 'Home Tutor', school: null })
  assert.match(home.description, /^We are looking for a tutor/, 'a parent tuition keeps the parent voice')
})

test('B: the AI prompts carry the institution voice', () => {
  const school = jobCopySystem({ level: 'Grade 3–5', subjects: [], city: 'Lahore', area: null, mode: 'STEM Teacher', budgetMin: null, budgetMax: null, schedule: null, school: 'Example School' })
  assert.match(school, /We are hiring a <job type> for <level> at Example School/)
  assert.match(school, /Never write "our child"/)
  assert.doesNotMatch(school, /parent's own voice/)
  const parent = jobCopySystem({ level: 'Grade 5', subjects: [], city: 'Lahore', area: null, mode: 'Home Tutor', budgetMin: null, budgetMax: null, schedule: null })
  assert.match(parent, /parent's own voice/)
  for (const s of [EXTRACT_SYSTEM, IMAGE_EXTRACT_SYSTEM]) {
    assert.match(s, /write it as the institution/)
    assert.match(s, /never "our child"/)
  }
})

test('B: an AI fill for a school post that still says "our child" gets the institution sentence', () => {
  const LISTS: AiLists = {
    jobTitles: ['Home Tutor', 'Online Tutor', 'STEM Teacher'],
    cities: ['Lahore'],
    tree: { School: { 'Grade 3': ['Science'], 'Grade 4': ['Science'] } },
  }
  const f = mapAiAnswer(
    { jobType: 'STEM Teacher', city: 'Lahore', area: 'Bahria Town', category: 'School', levels: ['Grade 3'], subjectsByLevel: { 'Grade 3': ['Science'] }, school: 'Example School', description: 'We are looking for a STEM teacher for our child.' },
    LISTS,
  )
  assert.ok(!hasParentVoice(f.description))
  assert.match(f.description, /^We are hiring a STEM Teacher for Grade 3 at Example School in Bahria Town, Lahore\./)
  const keep = mapAiAnswer({ jobType: 'Home Tutor', city: 'Lahore', description: 'We need a tutor for our child.' }, LISTS)
  assert.equal(keep.description, 'We need a tutor for our child.', "a parent's home tuition is unchanged")
  assert.match(institutionDescription({ jobType: 'Intermediate Teacher (FA / FSc / ICS / I.Com)', school: 'Example Academy', city: 'Lahore' }), /^We are hiring an Intermediate Teacher at Example Academy in Lahore\./)
})

test('B.2: only AI-written text is re-voiced; a rewrite keeps the numbers and drops "our child"/"our home"', () => {
  assert.equal(isAiWritten('We are looking for a primary teacher for our child', null), true)
  assert.equal(isAiWritten('Need teacher urgently, our child grade 5', null), false, 'staff-typed text stays')
  assert.equal(isAiWritten('Need teacher urgently', 'ai'), true)
  const before = 'We are looking for a STEM teacher for our child in Grade 3–5. Our budget is over Rs 20,000 per month.'
  assert.equal(revoiceProblem(before, 'We are hiring a STEM Teacher for Grade 3–5 at Example School in Bahria Town, Lahore. The monthly salary is over Rs 20,000. Please apply with your experience.'), null)
  assert.equal(revoiceProblem(before, 'We are hiring a STEM Teacher for our child in Grade 3–5, salary over Rs 20,000, apply with your experience now please.'), 'parent voice')
  assert.equal(revoiceProblem(before, 'We are hiring a STEM Teacher for Grade 3–5. Classes are at our home in Bahria Town. The monthly salary is over Rs 20,000.'), 'home')
  assert.equal(revoiceProblem(before, 'We are hiring a STEM Teacher for Grade 3–5 at Example School in Lahore. The monthly salary is Rs 35,000. Please apply with your experience.'), 'new number')
})

// ── Part C ─────────────────────────────────────────────────────────────────

test('C: Mode is how the tuition happens, never the job title', () => {
  assert.equal(tuitionMode({ jobType: 'Home Tutor' }), 'Home')
  assert.equal(tuitionMode({ jobType: 'Online Tutor' }), 'Online')
  assert.equal(tuitionMode({ jobType: 'both' }), 'Home or Online')
  assert.equal(tuitionMode({ jobType: 'STEM Teacher', title: 'STEM Teacher Required | Grade 3–5 | Example School | Lahore', city: 'Lahore' }), 'At school')
  assert.equal(tuitionMode({ jobType: 'Primary Teacher', title: 'Primary Teacher | Grade 1 | Example Academy | Lahore', city: 'Lahore' }), 'At academy')
  assert.equal(tuitionMode({ jobType: 'Primary Teacher', title: 'Primary Teacher | Grade 1 | Johar Town | Lahore', city: 'Lahore' }), 'At school or academy')
  assert.equal(tuitionMode({ jobType: null }), null)
})

test('C: the tuition page and the cards show "Job type" and "Mode" as two rows', () => {
  const page = read('app/(site)/tuitions/[city]/[slug]/page.tsx')
  assert.match(page, /label="Job type"/)
  assert.match(page, /const mode = tuitionMode\(/)
  const job = {
    id: '00000000-0000-4000-8000-000000000027',
    job_tx_id: 'JOB-X',
    ref_id: 'TM-9027',
    public_slug: 'stem-teacher-required-abc',
    status: 'open',
    title: 'STEM Teacher Required | Grade 3–5 | Example School | Lahore',
    headline: 'STEM Teacher Required | Grade 3–5 | Example School | Lahore',
    description: 'We are hiring a STEM Teacher.',
    subjects: ['Science'],
    class_level: 'Grade 3–5',
    city: 'Lahore',
    area: 'Bahria Town',
    teaching_mode: 'STEM Teacher',
    budget_pkr: null,
    created_at: '2026-12-01T08:00:00Z',
    parent_id: '00000000-0000-4000-8000-000000000003',
    parent_name: null,
    parent_badges: [],
    parent_can_hire: false,
    posted_by_team: true,
    contactTeaser: TEASER,
  } as unknown as JobCardData
  const html = render(createElement(JobCard, { job, signedIn: false, showApply: true }))
  assert.match(html, /Job type:/)
  assert.match(html, /Mode:<\/span> At school/)
  assert.doesNotMatch(html, /Mode:<\/span> STEM Teacher/)
  assert.ok(!html.includes(SHOWN))
})

test('C: JobPosting — TELECOMMUTE only for an online tuition; employmentType always', () => {
  const base = { url: 'https://www.tutormint.org/tuitions/lahore/x', title: 'X', description: 'Y', refId: 'TM-9027', datePosted: '2026-12-01T08:00:00Z', validThrough: '2026-12-21T08:00:00Z', city: 'Lahore', area: 'Bahria Town', subjects: ['Science'] }
  const school = jobPostingJsonLd({ ...base, online: false, jobTitle: 'STEM Teacher', schoolName: 'Example School' } as never) as Record<string, unknown>
  assert.notEqual(school.jobLocationType, 'TELECOMMUTE')
  assert.ok(school.employmentType)
  const online = jobPostingJsonLd({ ...base, online: true, jobTitle: 'Online Tutor' } as never) as Record<string, unknown>
  assert.equal(online.jobLocationType, 'TELECOMMUTE')
  assert.ok(online.employmentType)
})
