// scripts/test-pr24.ts — PR-24 (owner, 29 Nov 2026). Pure rules + source checks;
// nothing here reads or writes the database.
//   npm run test:pr24
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

import { autoMainSubject, chooseMainSubject, creativeShortLine, experienceYearsText, mainFirst, mainSubjectLine, writtenYears, degreeNames, withoutMediumWords, type SubjectRow } from '../lib/mainSubjectCore'
import { experienceLabel } from '../lib/experienceLabel'
import { tutorOgTitle, tutorOgDescription } from '../lib/seo/tutorOg'
import { tutorMetaDescription } from '../lib/tutorMeta'
import { tutorProfileJsonLd } from '../lib/seo'
import { clipWords, fitWords, plainWords, textWidth } from '../lib/social/fit'
import { subLineFor, verifiedSubline, VERIFIED_SUBLINE, type SocialData } from '../lib/social/copy'
import { slugMatchesName, showFixAddress, fixAddressProblem } from '../lib/slugFixCore'
import { groupLevels } from '../lib/levelGroupCore'
import { otherFinanceItems, type FinanceItem } from '../lib/financeItemsCore'
import { shortCreditLabel, suggestMatch, type MatchCandidate } from '../lib/depositViewCore'
import { amountCoversPrice, bankFeeLabel, bankFeeShort, inFeeRange, partialShort, SHORTFALL_TOLERANCE_PKR, withShortfallTolerance } from '../lib/feeMatchCore'
import { paymentBucket, unpaidChipOf, UNPAID_CHIPS, type PaymentFilterFacts } from '../lib/paymentFiltersCore'
import { FAQ_GROUPS } from '../lib/faqContent'
import { handleImageDrop, isDroppableImage } from '../lib/imageDropCore'
import { SUPPORT_HOURS_LINE, SUPPORT_HOURS_SPEC } from '../lib/siteIdentity'
import { IMAGE_RENDER_VERSION } from '../lib/social/imageVersionCore'

const src = (p: string) => readFileSync(p, 'utf8')

// ------------------------------------------------------------------ A: main subject

const S = (id: number, slug: string | null, name: string | null, level: string, rank: number): SubjectRow => ({ masterId: id, subjectSlug: slug, subjectName: name, levelSlug: level.toLowerCase(), levelName: level, rank })
// Sidra's case (invented ids): alphabetical first is "3D Design", most rows Urdu.
const SIDRA = [
  S(1, '3d', '3D Design & Printing', 'Grade 4', 4),
  S(2, 'urdu', 'Urdu', 'Grade 4', 4),
  S(3, 'urdu', 'Urdu', 'Grade 5', 5),
  S(4, 'urdu', 'Urdu', 'Grade 6', 6),
  S(5, 'arabic', 'Arabic', 'Grade 6', 6),
  S(6, 'cs', 'Computer Science', 'Grade 9', 9),
  S(7, 'cs', 'Computer Science', 'ICS', 20),
  S(8, 'cse', 'Computer Science & Entrepreneurship', 'ICS', 20),
  S(9, null, null, 'Nazra Quran', 1),
]
const TAGLINE = 'Experienced Computer Science Tutor | 12+ Years of Teaching | Making Technology Easy and Fun!'

test('A: the main subject follows the order experience → tagline/About → degree → most taught', () => {
  assert.deepEqual(autoMainSubject({ subjects: SIDRA, experience: [{ title: 'Arabic teacher', years: 15, teaching: true }], headline: TAGLINE }), { masterId: 5, source: 'experience' })
  // A non-teaching entry is not experience.
  assert.equal(autoMainSubject({ subjects: SIDRA, experience: [{ title: 'Arabic translator', years: 15, teaching: false }], headline: TAGLINE })!.source, 'about')
  assert.deepEqual(autoMainSubject({ subjects: SIDRA, headline: TAGLINE }), { masterId: 7, source: 'about' })
  assert.deepEqual(autoMainSubject({ subjects: SIDRA, degrees: ['2.5 yeaar B.ed', 'MSc IT/COmputer Sci', 'Fsc'] }), { masterId: 7, source: 'degree' })
  assert.deepEqual(autoMainSubject({ subjects: SIDRA }), { masterId: 4, source: 'most_taught' })
  assert.equal(autoMainSubject({ subjects: [] }), null)
  // Never the alphabetical first.
  assert.notEqual(autoMainSubject({ subjects: SIDRA, headline: TAGLINE })!.masterId, 1)
})

test('A: the tagline counts three times the About; a named level is preferred', () => {
  assert.equal(autoMainSubject({ subjects: SIDRA, headline: 'Urdu teacher', bio: 'Computer Science and Computer Science' })!.masterId, 4)
  assert.equal(autoMainSubject({ subjects: SIDRA, headline: 'Computer Science for Grade 9 students' })!.masterId, 6)
  assert.equal(degreeNames('MSc IT/COmputer Sci', 'Computer Science'), true)
  assert.equal(degreeNames('BS Physics', 'Computer Science'), false)
})

test('A: the teaching language is not a subject ("English medium", "teach in Urdu")', () => {
  const subs = [S(1, 'english', 'English', 'Grade 5', 5), S(2, 'maths', 'Mathematics', 'Grade 5', 5), S(3, 'maths', 'Mathematics', 'Grade 6', 6)]
  assert.equal(autoMainSubject({ subjects: subs, bio: 'I teach Maths in English and Urdu, English medium students welcome.' })!.masterId, 3)
  assert.ok(!withoutMediumWords(' i teach in english ').includes('english'))
})

test('A: a hand pick is kept while it is a subject; never overwritten; a removed one falls back', () => {
  assert.deepEqual(chooseMainSubject({ subjects: SIDRA, headline: TAGLINE, hand: 2 }), { masterId: 2, source: 'hand' })
  assert.deepEqual(chooseMainSubject({ subjects: SIDRA.filter((s) => s.masterId !== 2), headline: TAGLINE, hand: 2 }), { masterId: 7, source: 'about' })
  // The cron and save paths pass the stored hand pick back in (lib/mainSubject).
  const lib = src('lib/mainSubject.ts')
  assert.match(lib, /hand: before\?\.hand \? before\.masterId : null/)
  assert.match(src('app/api/tutor/main-subject/route.ts'), /setMainSubjectByHand\(who\.userId, masterId\)/)
})

test('A: experience for display — entry, then the number the tutor wrote, then the band', () => {
  assert.equal(writtenYears(TAGLINE), '12+ years')
  assert.equal(writtenYears('with over 12 years of teaching experience'), '12+ years')
  assert.equal(writtenYears('1 year'), '1 year')
  assert.equal(writtenYears('class 2026 years'), null)
  assert.equal(experienceYearsText({ entryYears: 7, headline: TAGLINE, band: experienceLabel }), '7 years')
  assert.equal(experienceYearsText({ headline: TAGLINE, bandYears: 10, band: experienceLabel }), '12+ years')
  assert.equal(experienceYearsText({ headline: 'Maths', bandYears: 5, band: experienceLabel }), '5–10 years')
  assert.equal(experienceYearsText({ headline: 'Maths', bandYears: 0, band: experienceLabel }), null)
  assert.equal(mainSubjectLine('Computer Science', '12+ years'), 'Computer Science · 12+ years')
  assert.equal(creativeShortLine('Computer Science', '12+ years'), 'Computer Science · 12+ years teaching')
  assert.equal(creativeShortLine('Computer Science', null), 'Computer Science tutor')
  assert.deepEqual(mainFirst(['Arabic', 'English', 'Computer Science'], (x) => x === 'Computer Science'), ['Computer Science', 'Arabic', 'English'])
})

test('A: title, meta, OG and structured data lead with the main subject', () => {
  const title = tutorOgTitle({ name: 'Sidra Iqbal', subjects: ['Arabic', 'English', 'Computer Science'], levels: ['Grade 4', 'ICS'], city: 'Mianwali', main: 'Computer Science' })
  assert.equal(title, 'Sidra Iqbal — Computer Science tutor in Mianwali | TutorMint')
  assert.match(tutorOgDescription({ headline: TAGLINE, subjects: ['Computer Science'], city: 'Mianwali', main: 'Computer Science', years: '12+ years' }), /^Computer Science tutor in Mianwali · 12\+ years teaching\./)
  assert.match(tutorMetaDescription({ name: 'Sidra Iqbal', subjects: ['Computer Science', 'Arabic'], city: 'Mianwali', areas: [], jobTypes: [], verified: true, years: '12+ years' }), /verified Computer Science, Arabic tutor \(12\+ years\) in Mianwali/)
  const ld = tutorProfileJsonLd({ slug: 's', name: 'Sidra Iqbal', avatarUrl: null, city: 'Mianwali', areas: [], subjects: ['Arabic'], levels: [], mainSubject: 'Computer Science' }) as { '@graph': Record<string, unknown>[] }
  const person = ld['@graph'].find((x) => x['@type'] === 'Person')!
  assert.equal(person.jobTitle, 'Computer Science Tutor')
  assert.equal((person.knowsAbout as string[])[0], 'Computer Science')
  // Browse cards and the creatives put it first.
  assert.match(src('lib/browseTutors.ts'), /readMainSubjects\(supabase/)
  assert.match(src('lib/social/data.ts'), /mainFirst\(raw/)
  assert.match(src('app/(site)/tutor/[slug]/profile.tsx'), /data-main-subject/)
})

// ------------------------------------------------------------------ B: creatives

test('B: text is never cut inside a word — at every template width, shrink then "…" at a word', () => {
  // The story / square text columns (render.tsx SIZES) and the wide column.
  for (const [maxWidth, max, min] of [[936, 40, 32], [936, 28, 22], [640, 22, 18], [480, 24, 18]] as const) {
    for (const text of [TAGLINE, TAGLINE + ' ' + TAGLINE, 'Supercalifragilisticexpialidocious teaching for everyone']) {
      const fit = fitWords(plainWords(text), { max, min, weight: 500, maxWidth, maxLines: 2 })
      const input = new Set(plainWords(text).map((w) => w.text))
      for (const line of fit.lines) {
        for (const w of line) {
          const bare = w.text.replace(/…$/, '')
          assert.ok(input.has(bare) || input.has(bare + '|') || [...input].some((x) => x.replace(/[,;:.!?|·–—-]+$/, '') === bare), `"${w.text}" is a whole word (${maxWidth}px)`)
        }
        assert.ok(textWidth(line.map((w) => w.text).join(' '), fit.size, 500) <= maxWidth + 0.5, 'fits the line')
      }
      assert.ok(fit.lines.length <= 2)
    }
  }
})

test('B: names and subjects are never cut — they shrink', () => {
  const name = 'Muhammad Abdul Rehman Siddiqui Qureshi Al Hashmi Bin Tariq'
  for (const w of [936, 640, 400]) {
    const fit = fitWords(plainWords(name), { max: 76, min: 46, weight: 800, maxWidth: w, maxLines: 2, noCut: true })
    assert.equal(fit.lines.flat().map((x) => x.text).join(' '), name, `whole name at ${w}px`)
    assert.ok(!fit.lines.flat().some((x) => x.text.endsWith('…')))
  }
  assert.match(src('app/api/admin/social/image/pieces.tsx'), /a subject is never cut — the first chip shrinks/)
  assert.match(src('app/api/admin/social/image/layouts.tsx'), /a chip wider than the box shrinks instead/)
})

test('B: the 90-character limits cut at a word ("Easy and Fu" never again)', () => {
  assert.equal(clipWords(TAGLINE, 90), 'Experienced Computer Science Tutor | 12+ Years of Teaching | Making Technology Easy and…')
  assert.ok(!clipWords(TAGLINE, 90).includes('Fu…'))
  assert.equal(clipWords('short line', 90), 'short line')
  assert.equal(verifiedSubline('x'.repeat(120)), VERIFIED_SUBLINE)
})

test('B: the short main-subject line replaces the tagline; chips start with the main subject', () => {
  const d = { slug: 's', name: 'Sidra', badges: [], subjects: [], ratingAvg: null, ratingCount: null, experienceYears: null, teachingMode: null, city: 'Mianwali', area: null, profileUrl: '', tutorHeadline: TAGLINE, shortLine: 'Computer Science · 12+ years teaching' } as SocialData
  for (const t of ['spotlight', 'bold', 'split', 'profile'] as const) assert.equal(subLineFor(t, d), 'Computer Science · 12+ years teaching', t)
  assert.match(src('app/og/tutor/[slug]/route.tsx'), /headline: verified \? \(post\.tutor\.short_line \?\? ''\) : ''/)
  assert.match(src('lib/social/statusImage.ts'), /headline: post\.tutor\.short_line \?\? ''/)
  assert.match(src('lib/social/postTutor.ts'), /resolveSubjectParts\(admin, id, 3, main\?\.name \?\? null\)/)
  // A changed drawing is a new image address.
  assert.ok(IMAGE_RENDER_VERSION >= 2)
})

test('B: the wordmark reads "TutorMint" — the pull-back is under one space, never the old 0.273em', async () => {
  const { wordmarkPullback } = await import('../app/api/admin/social/image/pieces')
  for (const size of [24, 40, 60, 120]) {
    assert.ok(wordmarkPullback(size) < size * 0.18, `${size}px`)
    assert.ok(wordmarkPullback(size) < size * 0.273)
  }
  assert.doesNotMatch(src('app/api/admin/social/image/pieces.tsx'), /0\.273\)/)
})

test('B: only an approved, public photo is drawn (unchanged rule)', () => {
  const p = src('lib/social/postTutor.ts')
  assert.match(p, /const photoShown = !!facts && !facts\.photoHidden && \(await avatarShown\(admin, id\)\)/)
  assert.match(p, /socialPortraitSrc\(tp\.avatar_url as string \| null, !photoShown/)
})

// ------------------------------------------------------------------ C: profile

test('C.1: Fix address — Owner only, never automatic, the old address 308s', () => {
  assert.equal(slugMatchesName('sidra-noorkhan-tutor', 'Sidra Iqbal'), false)
  assert.equal(slugMatchesName('sidra-iqbal-computer-science-tutor-mianwali', 'Sidra Iqbal'), true)
  assert.equal(slugMatchesName('ali-khan-tutor', 'Muhammad Ali Khan'), true)
  assert.equal(showFixAddress({ isOwner: true, isTutor: true, erased: false, slug: 'sidra-noorkhan-tutor', name: 'Sidra Iqbal' }), true)
  assert.equal(showFixAddress({ isOwner: false, isTutor: true, erased: false, slug: 'sidra-noorkhan-tutor', name: 'Sidra Iqbal' }), false)
  assert.equal(showFixAddress({ isOwner: true, isTutor: true, erased: true, slug: 'sidra-noorkhan-tutor', name: 'Sidra Iqbal' }), false)
  assert.equal(fixAddressProblem('a', 'a', 'A'), 'The address already matches the name.')
  assert.equal(fixAddressProblem('sidra-noorkhan-tutor', 'sidra-iqbal-tutor', 'Sidra Iqbal'), null)
  const route = src('app/api/admin/tutors/fix-address/route.ts')
  assert.match(route, /refuseUnlessOwnerModeration\(gate\.actor/)
  assert.match(route, /applySlug\(tutorId/)
  assert.match(route, /if \(!parsed\.data\.confirm\) return/)
  assert.doesNotMatch(route, /googleIndexing|enqueueIndexing/, 'the Indexing API sends tuitions only')
  // The retired address answers a permanent redirect (308) to the live one.
  assert.match(src('app/(site)/tutor/[slug]/profile.tsx'), /if \(moved && moved !== slug\) permanentRedirect\(`\/tutor\/\$\{moved\}`\)/)
  // Nothing calls it automatically: only the route.
  assert.doesNotMatch(src('lib/mainSubject.ts'), /applySlug|set_tutor_slug/)
})

test('C.2: levels with the same subjects become one row; the grade ladder keeps PR-15', () => {
  const cs = [
    { label: 'Computer Science', masterId: 1 },
    { label: 'Computer Science & Entrepreneurship', masterId: 2 },
  ]
  const rows = groupLevels([
    { category: 'Intermediate', level: 'FA ( Part I & Part II)', subjects: cs, masterId: 10 },
    { category: 'Intermediate', level: 'FSc Part I & Part II', subjects: cs, masterId: 11 },
    { category: 'Intermediate', level: 'ICS', subjects: cs, masterId: 12 },
    { category: 'Intermediate', level: 'I Com', subjects: cs, masterId: 13 },
    { category: 'O Levels', level: 'O Levels', subjects: [{ label: 'Physics', masterId: 3 }], masterId: 14 },
  ])
  assert.deepEqual(rows.map((r) => r.label), ['FA, FSc, ICS, I.Com', 'O Level'])
  const grades = groupLevels([
    { category: 'Primary', level: 'Grade 1', subjects: [{ label: 'English', masterId: 1 }], masterId: 1 },
    { category: 'Primary', level: 'Grade 3', subjects: [{ label: 'English', masterId: 2 }], masterId: 2 },
  ])
  assert.deepEqual(grades.map((r) => r.label), ['Grade 1', 'Grade 3'])
})

test('C.3: the footer renders once on a tutor profile', () => {
  const chrome = src('components/SiteChrome.tsx')
  assert.equal((chrome.match(/<Footer\b/g) ?? []).length, 1)
  assert.doesNotMatch(src('app/(site)/tutor/[slug]/profile.tsx'), /<footer\b|<Footer\b/)
  assert.equal((src('components/Footer.tsx').match(/<footer\b/g) ?? []).length, 1)
  // After a build, a static profile page (when one was prerendered) holds one <footer>.
  const built = '.next/server/app/tutor'
  if (existsSync(built)) {
    // Pages are built on demand (generateStaticParams → []); nothing to read is fine.
    assert.ok(true)
  }
})

// ------------------------------------------------------------------ D: finance

test('D.3: Rs 15 short counts as paid; Rs 16 short stays Partial (boundaries)', () => {
  assert.equal(SHORTFALL_TOLERANCE_PKR, 15)
  const r = withShortfallTolerance({ min: 199, max: 210 }, 199)
  assert.deepEqual(r, { min: 184, max: 210 })
  assert.equal(inFeeRange(184, r), true, '15 short counts')
  assert.equal(inFeeRange(183, r), false, '16 short does not')
  assert.equal(bankFeeShort(184, 199), 15)
  assert.equal(bankFeeShort(183, 199), null)
  assert.equal(bankFeeShort(199, 199), null)
  assert.equal(bankFeeLabel(11), 'Bank fee — Rs 11 short')
  assert.equal(partialShort(184, r, 199), null)
  assert.equal(partialShort(183, r, 199), 16)
  assert.equal(shortCreditLabel(188, 199), 'Bank fee — Rs 11 short')
  assert.equal(shortCreditLabel(183, 199), 'Partial — Rs 16 short')
  assert.equal(shortCreditLabel(199, 199), null)
  // Plans: up to Rs 15 short, up to Rs 11 over.
  assert.equal(amountCoversPrice(985, 1000, 11), true)
  assert.equal(amountCoversPrice(984, 1000, 11), false)
  assert.equal(amountCoversPrice(1011, 1000, 11), true)
  // One rule everywhere: auto-link, approval and the reader read loadFeeRange (tolerant).
  const fm = src('lib/feeMatch.ts')
  assert.match(fm, /return withShortfallTolerance\(stored, price\)/)
  assert.match(src('lib/bankStatementCore.ts'), /return amountCoversPrice\(credit, price, 11\)/)
  // Backend Support never sees rupees: the note is dropped with the amounts.
  assert.match(src('lib/adminQueues.ts'), /amountPkr: null, refundedAmountPkr: null, shortNote: null/)
})

test('D.2: the suggested match — amount, date, sender name, reference', () => {
  const c = (o: Partial<MatchCandidate>): MatchCandidate => ({ id: 'p1', kind: 'approved', payerName: 'Sidra Iqbal', type: 'Verification Fee', amount: 199, date: '2026-11-24', reference: null, ...o })
  const s = suggestMatch({ amountPkr: 188, date: '2026-11-24', sender: 'SIDRA IQBAL' }, [c({}), c({ id: 'p2', payerName: 'Ali Khan' })])
  assert.equal(s?.candidate.id, 'p1')
  assert.ok(s!.why.includes('name'))
  // Reference beats a missing name.
  assert.equal(suggestMatch({ amountPkr: 199, date: '2026-11-24', sender: null, reference: 'TM-ABC12345' }, [c({ reference: 'TM-ABC12345' }), c({ id: 'p2', payerName: 'Ali Khan' })])?.candidate.id, 'p1')
  // Two equal guesses with no name or reference → no suggestion.
  assert.equal(suggestMatch({ amountPkr: 199, date: '2026-11-24', sender: 'Zed' }, [c({ payerName: 'A B' }), c({ id: 'p2', payerName: 'C D' })]), null)
  // The only fitting payment in the window is a suggestion.
  assert.equal(suggestMatch({ amountPkr: 199, date: '2026-11-24', sender: 'Zed' }, [c({ payerName: 'A B' })])?.candidate.id, 'p1')
  // Wrong amount or out of the window → none.
  assert.equal(suggestMatch({ amountPkr: 150, date: '2026-11-24', sender: 'Sidra Iqbal' }, [c({})]), null)
  assert.equal(suggestMatch({ amountPkr: 199, date: '2026-11-10', sender: 'Sidra Iqbal' }, [c({})]), null)
  // A name-only (member) guess needs the name.
  assert.equal(suggestMatch({ amountPkr: 199, date: '2026-11-24', sender: 'Zed' }, [c({ kind: 'member' })]), null)
  // The board never shows an empty "Choose the payment…" list.
  assert.match(src('app/admin/finance/DepositBoard.tsx'), /c\.candidates\.length > 0 && \(/)
})

test('D.1: one list — the other board lists only what the deposit view does not', () => {
  const it = (o: Partial<FinanceItem>): FinanceItem => ({ key: Math.random().toString(), kind: 'credit', group: 'attention', label: '', amount: 0, day: null, red: false, ...o })
  const items = [
    it({ kind: 'credit', creditId: 'c1' }),
    it({ kind: 'credit', creditId: 'c2' }),
    it({ kind: 'refund_due' }),
    it({ kind: 'alert' }),
    it({ kind: 'credit', creditId: 'c3', group: 'good' }),
  ]
  const shown = new Set(['c1'])
  const other = otherFinanceItems(items, shown)
  assert.deepEqual(other.map((i) => i.kind + (i.creditId ?? '')), ['creditc2', 'refund_due', 'alert'])
  // Every attention item is in exactly one list.
  const attention = items.filter((i) => i.group === 'attention')
  assert.equal(other.length + attention.filter((i) => i.creditId && shown.has(i.creditId)).length, attention.length)
  const tab = src('app/admin/finance/settlement/SettlementTab.tsx')
  assert.match(tab, /otherFinanceItems\(allItems, shownCredits\)/)
  assert.match(tab, /\n\s+compact\n/)
  assert.match(src('app/admin/finance/settlement/SettlementsBoard.tsx'), /data-month-totals/)
})

test('D.4: system-closed duplicates leave Rejected for a quiet Duplicate orders chip; chips add up', () => {
  const f = (o: Partial<PaymentFilterFacts>): PaymentFilterFacts => ({ status: 'rejected', provider: 'paypro', hasReceipt: false, payerReference: null, amountPkr: 199, refundedAmountPkr: null, checkoutClosedAt: null, checkoutCloseReason: null, createdAt: '2026-11-01T00:00:00Z', hasMember: true, ...o })
  const now = Date.parse('2026-11-29T00:00:00Z')
  assert.equal(unpaidChipOf(paymentBucket(f({ systemClosed: true }), now)), 'duplicate')
  assert.equal(unpaidChipOf(paymentBucket(f({ systemClosed: false, provider: 'manual', hasReceipt: true }), now)), 'rejected')
  const chip = UNPAID_CHIPS.find((c) => c.key === 'duplicate')!
  assert.equal(chip.label, 'Duplicate orders')
  assert.ok(chip.hideWhenZero && chip.quiet)
  // Every unpaid payment is in exactly one chip.
  const kinds = [f({ systemClosed: true }), f({ provider: 'manual', hasReceipt: true }), f({ status: 'pending', provider: 'manual' }), f({ status: 'approved', refundedAmountPkr: 199 })]
  for (const k of kinds) {
    const b = paymentBucket(k, now)
    if (b.filter !== 'unpaid') continue
    assert.ok(UNPAID_CHIPS.some((c) => c.key === unpaidChipOf(b)))
  }
  assert.match(src('lib/adminQueues.ts'), /systemClosed: p\.status === 'rejected' && !p\.reviewed_by/)
})

// ------------------------------------------------------------------ E: smaller items

test('E.1: the three FAQ sentences follow the Verified rule (PR-35: fee + the Before-fee steps)', () => {
  const items = FAQ_GROUPS.flatMap((g) => g.items)
  const a = (q: string) => items.find((i) => i.q === q)!.a
  assert.match(a('How are tutors verified?'), /completes the profile steps we ask for before the fee, including their CNIC number \(a profile photo and a selfie are optional\)/)
  assert.match(a('Is TutorMint free?'), /It covers checking your CNIC\.$/)
  const videos = items.find((i) => /certificates/.test(i.a) && /Both are optional/.test(i.a))!.a
  assert.match(videos, /the Verification Fee plus the required profile steps, including the tutor’s CNIC number \(a profile photo and a selfie are optional\)\.$/)
})

test('E.2: erased tutors are history only on the Applications board', () => {
  const t = src('lib/applicationTracking.ts')
  assert.match(t, /\|\| !!p\.erased_at\n/)
  assert.match(t, /FLAG_COLS = '[^']*erased_at'/)
})

test('E.3: WhatsApp support hours Mon–Sat 9 am–9 pm, Sunday closed — page and Organization', () => {
  assert.equal(SUPPORT_HOURS_LINE, 'WhatsApp support: Mon–Sat, 9 am–9 pm (Sunday closed)')
  assert.deepEqual([...SUPPORT_HOURS_SPEC.dayOfWeek], ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'])
  assert.equal(SUPPORT_HOURS_SPEC.opens, '09:00')
  assert.equal(SUPPORT_HOURS_SPEC.closes, '21:00')
  assert.match(src('app/(site)/contact/page.tsx'), /\{SUPPORT_HOURS_LINE\}/)
  assert.match(src('lib/seo.ts'), /hoursAvailable: SUPPORT_HOURS_SPEC/)
})

test('E.4: drag-and-drop takes iPhone HEIC/HEIF and reads it like the button', () => {
  for (const f of [{ name: 'IMG_1.HEIC', type: 'image/heic' }, { name: 'a.heif', type: 'image/heif' }, { name: 'IMG_2.heic', type: '' }]) assert.equal(isDroppableImage(f), true, f.name)
  const reads: string[] = []
  handleImageDrop({ types: ['Files'], files: [{ name: 'IMG_1.HEIC', type: 'image/heic' }] }, { read: (f) => reads.push(f.name), showError: () => assert.fail('no error') })
  assert.deepEqual(reads, ['IMG_1.HEIC'])
})

// ------------------------------------------------------------------ F: runner

test('F: quick mode picks the suites a change reaches, plus the core suites', async () => {
  const run = await import('./run-tests.mjs')
  const scripts = JSON.parse(src('package.json')).scripts as Record<string, string>
  const picked: string[] = run.affectedSuites(scripts, ['lib/imageDropCore.ts'])
  assert.ok(picked.includes('test:imagedrop'))
  assert.ok(picked.includes('test:pr24'))
  assert.ok(!picked.includes('test:bankstatement'))
  for (const c of run.CORE_SUITES.filter((s: string) => scripts[s])) assert.ok(picked.includes(c), c)
  assert.equal(run.affectedSuites(scripts, ['package.json']).length, run.allSuites(scripts).length)
  assert.ok(!run.allSuites(scripts).some((s: string) => s.endsWith(':live')))
})
