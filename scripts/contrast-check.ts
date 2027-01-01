/**
 * scripts/contrast-check.ts  —  npm run check:contrast
 *
 * Three assertions about colour, all of them things a reviewer would otherwise
 * have to notice by eye:
 *
 *   1. DRIFT. app/globals.css defines the palette; lib/brand.ts repeats it for
 *      the four render targets that cannot read a CSS custom property (SVG fill
 *      attributes, satori, global-error's inline styles, a standalone HTML
 *      string). Two sources for one colour is how a button ends up a different
 *      red from the badge beside it, so the file is parsed and compared rather
 *      than trusted.
 *
 *   2. CONTRAST. Every foreground/background pair the app actually puts on
 *      screen is checked against WCAG 2.1 AA — 4.5:1 for body text, 3:1 for
 *      large text and UI boundaries. The pairs are listed explicitly: a checker
 *      that infers them from markup would quietly stop covering a pair the day
 *      someone reformatted a className.
 *
 *   3. MISUSE. tm-gold is unreadable as a foreground (2.05:1 on the page
 *      ground) and tm-mint is too light to carry text at all. Both are fills.
 *      The source is scanned for the two ways that rule gets broken.
 *
 * Exit code 1 on any failure, so it can gate CI alongside rls:audit.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { BRAND, BRAND_TOKENS, NEUTRAL } from '../lib/brand'
import { LEDGER_DUE_RED, LEDGER_MUTED, LEDGER_THEME } from '../lib/ledgerTheme'
import { PALETTE_TOKENS, PRESET_LABEL, PRESET_PAIR, THEME_LABEL, THEME_PALETTE, buttonHexes, type PresetId, type ThemeId } from '../lib/seasonalThemesCore'

const GLOBALS = 'app/globals.css'
const ROOTS = ['app', 'components']

// --------------------------------------------------------------- colour ----

function srgb(channel: number): number {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

function luminance(hex: string): number {
  const h = hex.replace('#', '')
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
  return 0.2126 * srgb(r) + 0.7152 * srgb(g) + 0.0722 * srgb(b)
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// ---------------------------------------------------------------- input ----

/** Every --color-* declaration inside the @theme block. */
function themeTokens(): Map<string, string> {
  const css = readFileSync(GLOBALS, 'utf8')
  const block = css.match(/@theme\s*\{([\s\S]*?)\n\}/)
  if (!block) {
    console.error(`✗ no @theme block found in ${GLOBALS}`)
    process.exit(1)
  }
  const out = new Map<string, string>()
  for (const m of block[1].matchAll(/(--color-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    out.set(m[1], m[2].toUpperCase())
  }
  return out
}

function sourceFiles(): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (p.endsWith('.tsx') || p.endsWith('.ts')) out.push(p)
    }
  }
  ROOTS.forEach(walk)
  return out
}

// ----------------------------------------------------------------- pairs ----

const C = {
  white: '#FFFFFF',
  ...Object.fromEntries(Object.entries(BRAND)),
  ...Object.fromEntries(Object.entries(NEUTRAL)),
  slate500: '#64748B',
  slate100: '#F1F5F9',
  slate50: '#F8FAFC',
  slate200: '#E2E8F0',
  slate700: '#334155',
  // Tailwind's own greys, needed because admin leans on them for muted text.
  gray400: '#9CA3AF',
  gray300: '#D1D5DB',
  gray500: '#6B7280',
  gray600: '#4B5563',
  gray100: '#F3F4F6',
  gray200: '#E5E7EB',
  gray700: '#374151',
  // The two added tile tones (PR32 §2). Defined in app/globals.css @theme;
  // repeated here because the pair list needs their hex to check them, exactly
  // as the neutrals above are. Kept in sync with globals.css by hand — a mismatch
  // shows as a failing pair below.
  tintTeal: '#D3F0EF',
  tealInk: '#0F6D70',
  tintViolet: '#ECE9FB',
  violetInk: '#5B21B6',
  // Two more tile hues (PR88): sky blue and soft pink chip/ink.
  skyInk: '#075985',
  pinkInk: '#9D174D',
  // Tinted count-tile tokens (PR34 §2). Kept in sync with the app/globals.css
  // @theme values by hand — a mismatch shows as a failing pair below. There is
  // no dark-mode variant any more (#57): the tiles keep their light tint in
  // every device theme. The chip glyph is white on a brand hue, already covered
  // by the symmetric "ink on white" pairs, so only the box text pairs are listed.
  tileNavyBg: '#E8EAF5', tileNavyInk: '#151E6B',
  tileGreenBg: '#EEFBEE', tileGreenInk: '#2E7D4F',
  tileRedBg: '#FBEAEA', tileRedInk: '#C20202',
  tileGoldBg: '#FEF6E6', tileGoldInk: '#92400E',
  tileTealBg: '#D3F0EF', tileTealInk: '#0F6D70',
  tileVioletBg: '#ECE9FB', tileVioletInk: '#5B21B6',
  tileMintBg: '#CDEEDE', tileMintInk: '#0B6B52',
  tileSkyBg: '#E0F2FE', tileSkyInk: '#075985',
  tilePinkBg: '#FCE7F3', tilePinkInk: '#9D174D',
} as Record<string, string>

/** `top` laid over `under` at `alpha` (0..1), as a browser blends it — hex out. */
function over(top: string, under: string, alpha: number): string {
  const ch = (h: string, i: number) => parseInt(h.replace('#', '').slice(i, i + 2), 16)
  return (
    '#' +
    [0, 2, 4]
      .map((i) => Math.round(ch(top, i) * alpha + ch(under, i) * (1 - alpha)).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  )
}

// Homepage "crystal" polish (owner PR-09, 18 Nov 2026). The percentages are the
// ones in app/globals.css (.tm-hero-glow, .tm-glass, .tm-glass-chip). The glow's
// three peaks are stacked — darker than any spot the layout produces — so a
// pass here holds anywhere in the hero. Glass is 66% white over that; where
// backdrop-filter is unsupported the cards are solid white (already listed).
C.heroGlow = over(C.greenDeep, over(C.navy, over(C.mint, C.bg, 0.28), 0.06), 0.05)
C.glassOnGlow = over(C.white, C.heroGlow, 0.66)
C.glassChip = over(C.white, C.bg, 0.7)

type Pair = { fg: string; bg: string; where: string; large?: boolean }

/** Large text = 18.66px bold or 24px regular; AA allows 3:1 there. */
const PAIRS: Pair[] = [
  // Solid brand surfaces with white text.
  { fg: 'white', bg: 'red', where: 'primary buttons, alerts' },
  { fg: 'white', bg: 'redHover', where: 'primary button hover' },
  { fg: 'white', bg: 'navy', where: 'Find Tuitions button, dark buttons' },
  { fg: 'white', bg: 'navyHover', where: 'navy button hover' },
  { fg: 'white', bg: 'greenDeep', where: 'Find Tutors button, success buttons' },
  { fg: 'white', bg: 'greenDeepHover', where: 'green button hover' },
  { fg: 'white', bg: 'black', where: 'footer, dark panels' },

  // Gold is a fill and takes dark text.
  { fg: 'black', bg: 'gold', where: 'social-post Featured chip, admin Hold button' },
  { fg: 'black', bg: 'goldHover', where: 'Hold button hover' },
  { fg: 'navy', bg: 'gold', where: 'FeaturedTag pill' },

  // Mint is a fill; the only text near it is dark.
  { fg: 'black', bg: 'mint', where: 'mint fills' },

  // Brand foregrounds on light grounds.
  { fg: 'red', bg: 'white', where: 'links, headings, prices' },
  { fg: 'red', bg: 'bg', where: 'homepage subline, body text' },
  { fg: 'red', bg: 'tintRed', where: 'error and danger panels' },
  { fg: 'navy', bg: 'white', where: 'headings' },
  { fg: 'navy', bg: 'bg', where: 'headings on the page ground' },
  { fg: 'navy', bg: 'tintNavy', where: 'info panels' },
  { fg: 'greenDeep', bg: 'white', where: 'Verified badge label, success text' },
  { fg: 'greenDeep', bg: 'bg', where: 'HIRE, eyebrow pill' },
  { fg: 'greenDeep', bg: 'tintGreen', where: 'success panels, homepage pill' },
  { fg: 'greenDeep', bg: 'tintGreen', where: '"CNIC verified" chip on tutor cards and profiles (owner, 17 Oct 2026)' },
  { fg: 'slate700', bg: 'slate200', where: 'initials avatar when a tutor hides their photo (owner, 17 Oct 2026)' },
  { fg: 'slate700', bg: 'gray200', where: 'sign-up Create account button before the form is ready (owner, 24 Oct 2026)' },
  { fg: 'slate700', bg: 'gray200', where: '/pay/choose Submit before a receipt is attached (owner, 27 Oct 2026)' },
  { fg: 'white', bg: 'greenDeep', where: '/pay/choose Submit once a receipt is attached (owner, 27 Oct 2026)' },
  { fg: 'white', bg: 'greenDeepHover', where: '/pay/choose Submit hover, "Ask parent" consent button hover (owner, 27 Oct 2026)' },
  { fg: 'red', bg: 'tintRed', where: '"Consent not recorded" chip (owner, 27 Oct 2026)' },
  { fg: 'goldInk', bg: 'white', where: 'Featured badge label, warnings' },
  { fg: 'goldInk', bg: 'bg', where: 'quota and expiry warnings' },
  { fg: 'goldInk', bg: 'tintGold', where: 'warning panels' },

  // The footer, which is the one place mint is a foreground.
  { fg: 'mint', bg: 'black', where: 'footer column headings' },
  { fg: 'slate300', bg: 'black', where: 'footer links' },
  { fg: 'slate400', bg: 'black', where: 'footer brand blurb, copyright line' },
  // slate-500 on tm-black is 4.16:1 and is deliberately NOT used: it was the
  // footer's copyright colour until this check rejected it.

  // Body copy.
  { fg: 'slate700', bg: 'white', where: 'body text on cards' },
  { fg: 'slate700', bg: 'bg', where: 'body text on the page ground' },

  // Input colour states (PR106-F §7): the typed text on a valid (green) or error
  // (red) field fill, and the "Rs" adornment (gray-500) on those fills.
  { fg: 'slate700', bg: 'tintGreen', where: 'valid input field text' },
  { fg: 'slate700', bg: 'tintRed', where: 'error input field text' },
  // The fee "Rs" adornment (gray-500) only ever sits on an empty (bg) or valid
  // (tintGreen) field — the fee step passes no showError, so the field never
  // turns red. gray-500 on tintRed is not a combination the UI produces (and it
  // is 4.16:1, under AA), so it is deliberately NOT listed.
  { fg: 'gray500', bg: 'tintGreen', where: 'fee "Rs" adornment on a valid field' },

  // Muted copy. gray-400 is 2.54:1 on white and cannot be text at any size --
  // section 3 greps for it. gray-500 is the lightest grey that clears AA, and
  // is what the admin panel's labels, timestamps and empty states use.
  { fg: 'gray500', bg: 'white', where: 'admin labels, table headers, empty states' },
  { fg: 'gray500', bg: 'bg', where: 'admin muted copy on the page ground' },
  // slate-500 on slate-100 is 4.34:1 -- under AA, and invisible to a palette
  // check because both are Tailwind neutrals rather than brand tokens. It was
  // carrying the role and status chips on /admin/users, /admin/team and the
  // member timeline until a rendered audit measured it.
  { fg: 'slate700', bg: 'slate100', where: 'admin role and status chips' },
  // gray-500 on gray-100 is 4.39:1 -- the same near-miss as the slate pair, in
  // the 'expired' and 'inactive' chips. Both neutrals, so again invisible to a
  // brand-token check.
  { fg: 'gray700', bg: 'gray100', where: 'expired and inactive chips' },
  // PR-11: the grey "Deleted user" rows (lib/deletedUserCore DELETED_ROW_CLASS) and
  // the navy / slate text that sits on them.
  { fg: 'gray600', bg: 'gray100', where: 'Deleted user rows (PR-11)' },
  { fg: 'navy', bg: 'gray100', where: 'Deleted user rows: amounts and labels (PR-11)' },
  { fg: 'slate700', bg: 'gray100', where: 'Deleted user rows: cells and Open record (PR-11)' },
  { fg: 'slate700', bg: 'gray100', where: 'tutor dashboard "Not verified yet" chip; parent My demos declined/cancelled rows (PR-17)' },
  // PR-25: the green-grey "✓ Not needed" chip on a missing (optional) profile
  // photo / selfie in admin (components/admin/TutorDocumentReview).
  { fg: 'greenDeep', bg: 'gray100', where: 'admin "✓ Not needed" chip on an optional photo/selfie (PR-25)' },
  // PR-19: components/RatingStars — the number (slate-700) and "(N ratings)" /
  // "No reviews yet" (gray-500) on every surface it sits on. The gold stars are
  // aria-hidden fills beside the number; the label carries the rating.
  { fg: 'slate700', bg: 'white', where: 'RatingStars number on cards, profiles, admin' },
  { fg: 'slate700', bg: 'bg', where: 'RatingStars number on the page ground (Similar tutors links)' },
  { fg: 'gray500', bg: 'white', where: 'RatingStars count and "No reviews yet"' },
  { fg: 'gray500', bg: 'bg', where: 'RatingStars count on the page ground' },

  // Admin, explicitly. These combinations are already checked above through
  // the public surfaces that share them; they are named again so the gate
  // states in words that the admin panel is covered, and so removing a public
  // use does not silently drop admin's only guarantee.
  { fg: 'white', bg: 'red', where: 'admin Suspend and destructive buttons' },
  { fg: 'goldInk', bg: 'tintGold', where: 'admin Warn chips and hold notices' },
  { fg: 'red', bg: 'tintRed', where: 'admin suspended badges, rejection panels' },
  { fg: 'greenDeep', bg: 'tintGreen', where: 'admin approved and reinstated badges' },
  { fg: 'navy', bg: 'white', where: 'admin headings and table text' },
  { fg: 'mint', bg: 'black', where: 'admin header wordmark on the black bar' },

  // The admin sidebar (4 Sep 2026). A dark rail with a white content column,
  // so every label on it is a foreground on tm-black.
  { fg: 'gray300', bg: 'black', where: 'admin sidebar nav labels and group headings' },
  { fg: 'white', bg: 'black', where: 'admin sidebar, the active section' },
  { fg: 'mint', bg: 'black', where: 'admin sidebar wordmark' },
  { fg: 'navy', bg: 'white', where: 'admin header page title' },
  { fg: 'gray500', bg: 'white', where: 'admin header breadcrumbs and Exit' },
  { fg: 'greenDeep', bg: 'tintGreen', where: 'admin header role chip' },

  // The overview charts. Marks carry the series colour; every piece of TEXT on
  // them wears an ink token, which is why the axis is gray-500 and not the
  // slate-400 a chart would otherwise reach for -- see CHART.axisInk.
  //
  // NOT LISTED, and deliberately: tm-gold as a bar fill is 2.09:1 against the
  // card. It is a fill, never text, and the dataviz validator's contrast
  // relief is satisfied by the table view every chart ships with.
  { fg: 'gray500', bg: 'white', where: 'chart axis ticks and direct labels' },
  { fg: 'navy', bg: 'white', where: 'chart titles and tooltip headings' },
  { fg: 'slate700', bg: 'white', where: 'chart tooltip body and table cells' },
  { fg: 'goldInk', bg: 'tintGold', where: 'needs-attention count disc' },

  // The homepage hero pill, authorised 2 Sep 2026.
  { fg: 'navy', bg: 'tintGreen', where: 'homepage hero pill' },

  // Homepage glass (PR-09): text straight on the glow, and text on glass over it.
  { fg: 'black', bg: 'heroGlow', where: 'homepage H1 and Urdu line over the glow (PR-09)' },
  { fg: 'red', bg: 'heroGlow', where: 'homepage red subline over the glow (PR-09)' },
  { fg: 'navy', bg: 'glassOnGlow', where: 'homepage glass pill, card headings (PR-09)' },
  { fg: 'slate700', bg: 'glassOnGlow', where: 'homepage glass card points (PR-09)' },
  { fg: 'red', bg: 'glassOnGlow', where: 'homepage glass card links (PR-09)' },
  { fg: 'greenDeep', bg: 'glassOnGlow', where: 'homepage glass card check icons (PR-09)', large: true },
  { fg: 'navy', bg: 'glassChip', where: 'homepage city chips (PR-09)' },

  // "Your things" dashboard tiles (components/dashboard/YourThings.tsx). Each
  // tile is washed in one of five light tints; the number/icon carry that
  // family's ink and the label is gray-700 over the tint. The mint tone uses
  // navy ink (its tint is more saturated than the others, and green-deep would
  // be marginal on it). The five ink-on-tint number pairs; the five gray-700
  // label pairs.
  { fg: 'navy', bg: 'tintNavy', where: 'your-things tile value, navy tone' },
  { fg: 'greenDeep', bg: 'tintGreen', where: 'your-things tile value, green tone' },
  { fg: 'greenDeep', bg: 'tintGreen', where: 'People card "Approved today" label (PR-07)' },
  // PR-37: the Matching tutors box on the admin tuition page.
  { fg: 'greenDeep', bg: 'tintGreen', where: 'Matching tutors "Same area" chip (PR-37)' },
  { fg: 'white', bg: 'greenDeep', where: 'Matching tutors "WhatsApp tutor" button (PR-37)' },
  { fg: 'greenDeep', bg: 'white', where: 'Matching tutors "Sent ✓ by …" line (PR-37)' },
  { fg: 'gray500', bg: 'white', where: 'Matching tutors last active, masked number; People card "Reviewed after payment" (PR-37)' },
  // PR-39: the compact Browse tuitions list, its sticky filter row and city chips.
  { fg: 'greenDeep', bg: 'tintGreen', where: 'compact tuition card "Matches you" tag (PR-39)' },
  { fg: 'greenDeep', bg: 'white', where: 'compact tuition card Verified tuition tick (PR-39)', large: true },
  { fg: 'navy', bg: 'tintNavy', where: 'compact tuition card "Female tutor" / "Male tutor" tag (PR-39)' },
  { fg: 'goldInk', bg: 'tintGold', where: 'compact tuition card "Under review" tag (PR-39)' },
  { fg: 'slate700', bg: 'white', where: 'compact tuition card meta line (PR-39)' },
  { fg: 'slate700', bg: 'bg', where: 'compact tuition card subject chips (PR-39)' },
  { fg: 'white', bg: 'red', where: 'compact tuition card Apply; filter row active count (PR-39)' },
  { fg: 'slate800', bg: 'gray200', where: 'compact tuition card Applied / disabled Apply (PR-39)' },
  { fg: 'white', bg: 'navy', where: 'sticky filter row active pill (PR-39)' },
  { fg: 'navy', bg: 'white', where: 'sticky filter row pills, top city chips, school group heading (PR-39)' },
  { fg: 'red', bg: 'bg', where: 'sticky filter row "Clear" (PR-39)' },
  { fg: 'gray500', bg: 'white', where: 'top city chip counts, More cities counts (PR-39)' },
  // PR-40: the school group's "+N more openings" line and the intro's "Read more" sit on the page ground.
  { fg: 'navy', bg: 'bg', where: 'school group "+N more openings at …" line; city intro "Read more" (PR-40)' },
  { fg: 'navy', bg: 'white', where: 'compact tuition card fee (PR-40)' },
  { fg: 'red', bg: 'tintRed', where: 'your-things tile value, red tone' },
  { fg: 'goldInk', bg: 'tintGold', where: 'your-things tile value, gold tone' },
  { fg: 'navy', bg: 'tintMint', where: 'your-things tile value, mint tone' },
  { fg: 'gray700', bg: 'tintNavy', where: 'your-things tile label, navy tone' },
  { fg: 'gray700', bg: 'tintGreen', where: 'your-things tile label, green tone' },
  { fg: 'gray700', bg: 'tintRed', where: 'your-things tile label, red tone' },
  { fg: 'gray700', bg: 'tintGold', where: 'your-things tile label, gold tone' },
  { fg: 'gray700', bg: 'tintMint', where: 'your-things tile label, mint tone' },
  { fg: 'gray700', bg: 'white', where: 'your-things tile note pill' },

  // The count-tile tones (lib/tileTones.ts, PR32 §2). Every dashboard and admin
  // Overview count tile is a white card with a tinted icon chip and a coloured
  // number. The ink is on the tint (the chip glyph) and on white (the number);
  // navy/green/red/gold are already above, so only the two added tones need
  // listing — on their own tint (chip) and on white (number).
  { fg: 'tealInk', bg: 'tintTeal', where: 'count tile chip glyph, teal tone' },
  { fg: 'tealInk', bg: 'white', where: 'count tile number, teal tone' },
  { fg: 'violetInk', bg: 'tintViolet', where: 'count tile chip glyph, violet tone' },
  { fg: 'violetInk', bg: 'white', where: 'count tile number, violet tone' },

  // The tinted count-tile boxes (PR34 §2): the number, label and helper all take
  // the tone's ink on the tone's box tint — one mode only (#57: no dark variant).
  // The chip glyph is white on a brand hue — covered by the symmetric
  // ink-on-white pairs above.
  { fg: 'tileNavyInk', bg: 'tileNavyBg', where: 'tinted tile text, navy — light' },
  { fg: 'tileGreenInk', bg: 'tileGreenBg', where: 'tinted tile text, green — light' },
  { fg: 'tileRedInk', bg: 'tileRedBg', where: 'tinted tile text, red — light' },
  { fg: 'tileGoldInk', bg: 'tileGoldBg', where: 'tinted tile text, gold — light' },
  { fg: 'tileTealInk', bg: 'tileTealBg', where: 'tinted tile text, teal — light' },
  { fg: 'tileVioletInk', bg: 'tileVioletBg', where: 'tinted tile text, violet — light' },
  { fg: 'tileMintInk', bg: 'tileMintBg', where: 'tinted tile text, mint — light' },
  { fg: 'tileSkyInk', bg: 'tileSkyBg', where: 'tinted tile text, sky — light' },
  { fg: 'tilePinkInk', bg: 'tilePinkBg', where: 'tinted tile text, pink — light' },
  // The admin Overview square cards' tiny grey bottom line (owner, 17 Oct
  // 2026): gray-700 on each of the six card tints.
  { fg: 'gray700', bg: 'tileGreenBg', where: 'Overview card bottom line, green (Revenue)' },
  { fg: 'gray700', bg: 'tileTealBg', where: 'Overview card bottom line, teal (Paid)' },
  { fg: 'gray700', bg: 'tileNavyBg', where: 'Overview card bottom line, navy (New tutors)' },
  { fg: 'gray700', bg: 'tileVioletBg', where: 'Overview card bottom line, violet (New parents)' },
  { fg: 'gray700', bg: 'tileGoldBg', where: 'Overview card bottom line, gold (Tuitions posted)' },
  { fg: 'gray700', bg: 'tilePinkBg', where: 'Overview card bottom line, pink' },
  // chip glyphs (white on the solid hue) — symmetric with ink-on-white, listed
  // explicitly since these two hues are new (PR88).
  { fg: 'white', bg: 'skyInk', where: 'count tile chip glyph, sky tone' },
  { fg: 'white', bg: 'pinkInk', where: 'count tile chip glyph, pink tone' },

  // The four initials-avatar pairs (lib/brand.ts AVATAR_TINTS). Named here
  // rather than left to the identical pairs above, because the avatar is the
  // one place a tint carries text at a small size on every list on the site,
  // and dropping one of those public uses must not silently drop its check.
  { fg: 'navy', bg: 'tintNavy', where: 'initials avatar, navy' },
  { fg: 'greenDeep', bg: 'tintGreen', where: 'initials avatar, green' },
  { fg: 'red', bg: 'tintRed', where: 'initials avatar, red' },
  { fg: 'goldInk', bg: 'tintGold', where: 'initials avatar, gold' },

  // The activity-card discs (lib/activityFamily.ts FAMILY_STYLE). The same
  // four brand pairs as the avatar above, listed separately because they are a
  // second public use of them: an icon glyph rather than two letters, at a
  // different size, on every dashboard and on /account/notifications. If the
  // avatar were ever dropped these rows must still hold the tints to account.
  { fg: 'navy', bg: 'tintNavy', where: 'activity card disc, messages' },
  { fg: 'goldInk', bg: 'tintGold', where: 'activity card disc, plans and payments' },
  { fg: 'greenDeep', bg: 'tintGreen', where: 'activity card disc, verification and hires' },
  { fg: 'red', bg: 'tintRed', where: 'activity card disc, moderation' },

  // The inbox (components/messages/*). The selected conversation row sits on
  // tm-tint-navy and carries three different weights of text over it -- the
  // name, the preview and the timestamp -- so all three are listed rather than
  // only the one that looked most at risk. The unread count is white on
  // tm-red, and the suspended composer notice is tm-red on tm-tint-red.
  // The selected row is tm-bg with a navy left bar rather than a tint fill.
  // These four pairs were first written against tm-tint-navy and this gate
  // rejected two of them -- gray-500 at 4.03:1 and tm-green-deep at 4.21:1 --
  // which is what moved the selection to the page ground, where all four
  // already clear AA through the rows above.
  { fg: 'navy', bg: 'bg', where: 'inbox selected conversation, name' },
  { fg: 'navy', bg: 'bg', where: 'Post a tuition "Reading image…" progress line (PR-21)' },
  { fg: 'slate700', bg: 'bg', where: 'inbox selected conversation, preview' },
  { fg: 'gray500', bg: 'bg', where: 'inbox selected conversation, timestamp' },
  { fg: 'greenDeep', bg: 'bg', where: 'inbox selected conversation, job title' },
  { fg: 'white', bg: 'red', where: 'inbox unread count' },
  { fg: 'red', bg: 'tintRed', where: 'inbox suspended composer notice' },
  // PR-46: the application-limit banner (Browse / city pages) and sheet.
  { fg: 'navy', bg: 'tintRed', where: 'application-limit banner text (PR-46)' },
  { fg: 'white', bg: 'red', where: 'application-limit banner "See plans" / sheet "See Premium" (PR-46)' },
  { fg: 'navy', bg: 'tintNavy', where: 'application-limit sheet benefit lines (PR-46)' },
  { fg: 'goldInk', bg: 'tintGold', where: 'inbox masked-number notice' },

  // PR-18 (owner, 23 Nov 2026): "Paste a post" notes, the AI "Check this" marks,
  // the contact-check panels, the follow-up mode, "I'm on it", OTP alert setting.
  { fg: 'greenDeep', bg: 'tintGreen', where: 'Paste a post: filled note; follow-up mode session count' },
  { fg: 'navy', bg: 'tintNavy', where: 'Paste a post: drag-and-drop overlay (25 Nov 2026)' },
  // PR-53: Admin → Seasonal themes status chips (Active now / Scheduled / Off).
  { fg: 'greenDeep', bg: 'tintGreen', where: 'Seasonal themes status "Active now" (PR-53)' },
  { fg: 'navy', bg: 'tintNavy', where: 'Seasonal themes status "Scheduled: <dates>" (PR-53)' },
  { fg: 'slate700', bg: 'slate100', where: 'Seasonal themes status "Off" / "Off until dates are set" (PR-53)' },
  { fg: 'slate800', bg: 'slate50', where: 'Seasonal themes Button colours / Greeting strip panels (PR-53)' },
  { fg: 'navy', bg: 'white', where: 'Paste a post: "first picture was used" drop note' },
  { fg: 'goldInk', bg: 'tintGold', where: 'AI "Check this" marks, same-number repeat panel, OTP alert budget warning' },
  { fg: 'red', bg: 'tintRed', where: 'contact-check block (withdrawn / erased / on hold)' },
  { fg: 'slate700', bg: 'tintRed', where: 'Owner override reason label inside the block' },
  { fg: 'white', bg: 'greenDeep', where: 'follow-up mode Open WhatsApp' },
  { fg: 'navy', bg: 'tintNavy', where: '"<name> is on it" chip' },

  // Blog editor 'Fix with AI' before/after panel (owner, 7 Oct 2026).
  { fg: 'slate700', bg: 'tintRed', where: 'blog fix panel, before text' },
  { fg: 'red', bg: 'tintRed', where: 'blog fix panel, Before label' },
  { fg: 'slate700', bg: 'tintGreen', where: 'blog fix panel, after text' },
  { fg: 'greenDeep', bg: 'tintGreen', where: 'blog fix panel, After label' },
  { fg: 'navy', bg: 'tintNavy', where: 'blog Fix with AI button hover' },

  // Own message bubbles in the conversation. Sender is told apart by
  // alignment, colour AND a squared corner -- three signals, because two of
  // them are colour-dependent and the third is not.
  { fg: 'navy', bg: 'tintNavy', where: 'inbox own message bubble' },

  // The social banner (next/og). Its colours are literals from lib/brand.ts,
  // so they are invisible to a className grep and have to be listed by hand.
  { fg: 'black', bg: 'white', where: 'social banner wordmark, light template' },
  { fg: 'red', bg: 'white', where: 'social banner "Mint", light template' },
  { fg: 'white', bg: 'navy', where: 'social banner wordmark, bold template' },
  { fg: 'mint', bg: 'navy', where: 'social banner "Mint", bold template' },
  { fg: 'goldInk', bg: 'white', where: 'social banner rating, light template' },
  { fg: 'gold', bg: 'navy', where: 'social banner rating, bold template' },
  { fg: 'slate300', bg: 'navy', where: 'social banner muted copy, bold template' },

  // Social templates v2 — the band and the richer body, on every template ×
  // format. Colours do not change by format (only sizes do), so one row per
  // (fg, bg) covers all three formats. The band is fixed across all four
  // templates; the rest are the body pairs each template uses.
  { fg: 'greenDeep', bg: 'white', where: 'social v2 eyebrow, light templates' },
  { fg: 'navy', bg: 'white', where: 'social v2 name / CTA / band tagline, light templates' },
  { fg: 'slate700', bg: 'white', where: 'social v2 place, facts & band handles, light templates' },
  { fg: 'navy', bg: 'tintNavy', where: 'social v2 subject chip, spotlight' },
  { fg: 'white', bg: 'slate800', where: 'social v2 subject chip, bold' },
  { fg: 'white', bg: 'greenDeep', where: 'social v2 teaching chip / Verified badge' },
  { fg: 'navy', bg: 'mint', where: 'social v2 teaching chip, bold' },
  { fg: 'black', bg: 'gold', where: 'social v2 Featured badge & announcement date chip' },
  { fg: 'navy', bg: 'tintGreen', where: 'social v2 success panel occasion & name' },
  { fg: 'greenDeep', bg: 'tintGreen', where: 'social v2 success "Congratulations" script' },
  { fg: 'navy', bg: 'white', where: 'social v2 inverted Premium badge, bold (navy on white)' },
  // "I'm a Verified Tutor" template (owner, 21 Oct 2026) — the light page ground.
  { fg: 'navy', bg: 'bg', where: 'social verified template headline + footer tagline' },
  { fg: 'greenDeep', bg: 'bg', where: 'social verified template "Verified Tutor"' },
  { fg: 'slate700', bg: 'bg', where: 'social verified template sub-line, footnote, footer handles' },
  { fg: 'black', bg: 'bg', where: 'social verified template wordmark "Tutor"' },
  { fg: 'red', bg: 'bg', where: 'social verified template wordmark "Mint"' },
  { fg: 'navy', bg: 'tintNavy', where: 'social C2 subject chip, verified + success' },
  { fg: 'white', bg: 'greenDeep', where: 'social C2 filled CTA pill (verified, success) + ✓ badge' },
  // PR C2 (owner, 21 Oct 2026) — every text pair the five redesigned templates use.
  { fg: 'navy', bg: 'white', where: 'social C2 headline/name on white (spotlight, success); chips on navy (bold, announcement)' },
  { fg: 'greenDeep', bg: 'white', where: 'social C2 green key word on white; spotlight outlined CTA' },
  { fg: 'slate700', bg: 'white', where: 'social C2 sub-line + footer handles, white templates' },
  { fg: 'navy', bg: 'tintGreen', where: 'social C2 subject chip, spotlight' },
  { fg: 'white', bg: 'navy', where: 'social C2 headline/name/Premium pill (bold, announcement); Premium pill on light' },
  { fg: 'mint', bg: 'navy', where: 'social C2 green key word + outlined CTA + footer tagline, navy templates' },
  { fg: 'navy', bg: 'mint', where: 'social C2 filled CTA pill, bold' },
  { fg: 'slate300', bg: 'navy', where: 'social C2 sub-line + footer handles, navy templates' },
  { fg: 'black', bg: 'gold', where: 'social C2 Featured pill + announcement date chip' },

  // Social C3 (owner, 21 Oct 2026) — the seven new layouts' grounds and the
  // neutral link-preview card. Pairs already listed above (navy/white/mint on
  // white, navy, bg; navy on tintNavy / tintGreen) are not repeated.
  { fg: 'red', bg: 'bg', where: 'social profile preview key word "TutorMint" + pin' },
  { fg: 'white', bg: 'navy', where: 'social C3 ID card band title + profile-preview CTA pill' },
  { fg: 'greenDeep', bg: 'tintNavy', where: 'social C3 ID card ground: green key word (headline only, 56px+ heavy)', large: true },
  // (The /pay/choose fee card heading was removed in PR-45 — owner-authorised.)
  { fg: 'slate700', bg: 'tintNavy', where: 'social C3 ID card ground: footer handles' },
  { fg: 'black', bg: 'tintNavy', where: 'social C3 ID card ground: wordmark "Tutor"' },
  { fg: 'red', bg: 'tintNavy', where: 'social C3 ID card ground: wordmark "Mint"' },
  { fg: 'slate700', bg: 'white', where: 'social C3 ID card subjects (on the white card)' },
  { fg: 'greenDeep', bg: 'white', where: 'social C3 ID card seal "Verified by TutorMint"' },
  { fg: 'greenDeep', bg: 'tintGreen', where: 'social C3 quote / polaroid ground: green key word' },
  { fg: 'slate700', bg: 'tintGreen', where: 'social C3 quote / polaroid ground: city + footer handles' },
  { fg: 'black', bg: 'tintGreen', where: 'social C3 quote / polaroid ground: wordmark "Tutor"' },
  { fg: 'red', bg: 'tintGreen', where: 'social C3 quote / polaroid ground: wordmark "Mint"' },
  { fg: 'navy', bg: 'white', where: 'social C3 chips on tint grounds + polaroid handwritten name' },
  { fg: 'navy', bg: 'slate100', where: 'social C3 polaroid ground: headline, name, city' },
  { fg: 'greenDeep', bg: 'slate100', where: 'social C3 polaroid ground: green key word' },
  { fg: 'slate700', bg: 'slate100', where: 'social C3 polaroid ground: footer handles' },
  { fg: 'black', bg: 'slate100', where: 'social C3 polaroid ground: wordmark "Tutor"' },
  { fg: 'red', bg: 'slate100', where: 'social C3 polaroid ground: wordmark "Mint"' },
  { fg: 'white', bg: 'navy', where: 'social C3 polaroid CTA pill (navy fill)' },
  { fg: 'navy', bg: 'tintNavy', where: 'social C3 subject chips (split, just verified)' },

  // Blog composed covers (lib/covers/compose.tsx). next/og literals from
  // lib/brand.ts. ONE fixed layout (owner, 14 Oct 2026): every word sits on the
  // white text column, whatever the scene's ground — so these are all the pairs.
  { fg: 'navy', bg: 'white', where: 'blog cover title + site address, white text column' },
  { fg: 'slate700', bg: 'white', where: 'blog cover brand line, white text column' },
  { fg: 'red', bg: 'white', where: 'blog cover tagline + wordmark "Mint", white text column' },
  { fg: 'black', bg: 'white', where: 'blog cover wordmark "Tutor" (when the logo image is missing)' },

  // Tutor CV (owner, 24 Oct 2026): the Modern sidebar and the Classic header
  // band take the chosen accent (navy / green / charcoal) with WHITE text; the
  // main column puts the accent as section titles on white. lib/cv/pdfDocument
  // ACCENT_HEX and components/cv/CvPreview ACCENT are the same three colours.
  { fg: 'white', bg: 'navy', where: 'CV sidebar / header text, navy accent' },
  { fg: 'white', bg: 'greenDeep', where: 'CV sidebar / header text, green accent' },
  { fg: 'white', bg: 'slate800', where: 'CV sidebar / header text, charcoal accent' },
  { fg: 'navy', bg: 'white', where: 'CV section titles + footer, navy accent' },
  { fg: 'greenDeep', bg: 'white', where: 'CV section titles + footer, green accent; the subject level labels' },
  { fg: 'slate800', bg: 'white', where: 'CV section titles + footer, charcoal accent' },
  { fg: 'slate700', bg: 'white', where: 'CV body text and title line' },
  { fg: 'red', bg: 'white', where: 'CV Minimal section titles' },
  // PR-30: the Performance table's differences (My day, Team activity).
  { fg: 'greenDeep', bg: 'white', where: 'Performance table: better than yesterday / last week / last month (PR-30)' },
  { fg: 'red', bg: 'white', where: 'Performance table: worse than the period compared (PR-30)' },
  { fg: 'gray600', bg: 'white', where: 'Performance table: same as the period compared (PR-30)' },
  // PR-34: the Partners' ledger summary cards (lib/ledgerTheme — the page and
  // the PDF read the same values): the figure in the tone's ink, labels and
  // small lines in slate-700, and the red Due figure on the partners' grounds.
  ...Object.entries(LEDGER_THEME).flatMap(([tone, t]) => [
    { fg: `ledger:${t.ink}`, bg: `ledger:${t.bg}`, where: `Partners' ledger ${tone} card: figure + Total border (PR-34)` },
    { fg: `ledger:${LEDGER_MUTED}`, bg: `ledger:${t.bg}`, where: `Partners' ledger ${tone} card: label and small lines (PR-34)` },
    ...(tone === 'alee' || tone === 'mohsin'
      ? [{ fg: `ledger:${LEDGER_DUE_RED}`, bg: `ledger:${t.bg}`, where: `Partners' ledger ${tone} Due figure above 0 (PR-34)` }]
      : []),
  ]),
]
// PR-51 / PR-52: every seasonal theme palette (lib/seasonalThemesCore
// THEME_PALETTE — the theme stylesheet is built from it). For BOTH button
// colours (primary and secondary): the text on its fill, on its hover / pressed
// fill, the icon on its icon tile (the tile laid over the fill — a graphic,
// 3:1), and the focus ring on the page (white and tm-bg — a UI boundary, 3:1).
// Then the greeting strip's text on the strip. The strip icon and the bottom
// edge are fills (never text).
const mixHex = (top: string, alpha: number, under: string): string => {
  const ch = (h: string, i: number) => parseInt(h.replace('#', '').slice(i, i + 2), 16)
  return (
    '#' +
    [0, 2, 4]
      .map((i) => Math.round(ch(top, i) * alpha + ch(under, i) * (1 - alpha)).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  )
}
// PR-53: every button-colour preset too (the Owner's picker; a theme's
// starting colours are its preset, and Default (everyday) starts as Green & Navy).
const SEASON_BUTTON_SETS: { name: string; primary: (typeof THEME_PALETTE)[ThemeId]['primary']; secondary: (typeof THEME_PALETTE)[ThemeId]['primary']; strip?: (typeof THEME_PALETTE)[ThemeId] }[] = [
  ...(Object.entries(THEME_PALETTE) as [ThemeId, (typeof THEME_PALETTE)[ThemeId]][]).map(([id, p]) => ({ name: THEME_LABEL[id], primary: p.primary, secondary: p.secondary, strip: p })),
  ...(Object.entries(PRESET_PAIR) as [PresetId, (typeof PRESET_PAIR)[PresetId]][]).map(([id, p]) => ({ name: `preset ${PRESET_LABEL[id]}`, primary: p.primary, secondary: p.secondary })),
]
for (const p of SEASON_BUTTON_SETS) {
  const name = p.name
  for (const [which, b] of [
    ['primary', p.primary],
    ['secondary', p.secondary],
  ] as const) {
    const at = `Seasonal theme ${name}, ${which} button`
    // The tile's strongest tint (light: white 26% at its top; dark: text 10%).
    const tile = b.tile === 'light' ? mixHex('#FFFFFF', 0.26, b.bg) : mixHex(b.fg, 0.1, b.bg)
    const tileHover = b.tile === 'light' ? mixHex('#FFFFFF', 0.26, b.hover) : mixHex(b.hoverFg, 0.1, b.hover)
    PAIRS.push(
      { fg: `season:${b.fg}`, bg: `season:${b.bg}`, where: `${at}: text (PR-52)` },
      { fg: `season:${b.hoverFg}`, bg: `season:${b.hover}`, where: `${at}: text on hover / pressed (PR-52)` },
      { fg: `season:${b.fg}`, bg: `season:${tile}`, where: `${at}: icon on its tile (PR-52)`, large: true },
      { fg: `season:${b.hoverFg}`, bg: `season:${tileHover}`, where: `${at}: icon on its tile, hover (PR-52)`, large: true },
      { fg: `season:${b.ring}`, bg: 'white', where: `${at}: focus ring on white (PR-52)`, large: true },
      { fg: `season:${b.ring}`, bg: 'bg', where: `${at}: focus ring on the page ground (PR-52)`, large: true },
    )
    if (b.border) PAIRS.push({ fg: `season:${b.border}`, bg: 'bg', where: `${at}: border on the page ground (PR-52)`, large: true })
  }
  if (p.strip) PAIRS.push({ fg: `season:${p.strip.stripFg}`, bg: `season:${p.strip.stripBg}`, where: `Seasonal theme ${name}: greeting strip text (PR-51)` })
}
// The ledger and seasonal pairs carry their hex; look them up as-is.
for (const p of PAIRS) for (const k of [p.fg, p.bg]) if (k.startsWith('ledger:')) C[k] = k.slice('ledger:'.length)
for (const p of PAIRS) for (const k of [p.fg, p.bg]) if (k.startsWith('season:')) C[k] = k.slice('season:'.length)

// ----------------------------------------------------------------- run ------

let failures = 0
const fail = (msg: string) => {
  console.log(`  ✗ ${msg}`)
  failures++
}

console.log('\nBrand colour check\n' + '='.repeat(64))

// 1. drift ------------------------------------------------------------------
console.log('\n1. globals.css @theme  vs  lib/brand.ts')
const tokens = themeTokens()
let drift = 0
for (const [key, token] of Object.entries(BRAND_TOKENS)) {
  if (!token) continue // `white` is not a theme token
  const css = tokens.get(token)
  const ts = BRAND[key as keyof typeof BRAND].toUpperCase()
  if (!css) {
    fail(`${token} is in lib/brand.ts but not in ${GLOBALS}`)
    drift++
  } else if (css !== ts) {
    fail(`${token}: ${GLOBALS} says ${css}, lib/brand.ts says ${ts}`)
    drift++
  }
}
console.log(`  ${tokens.size} tokens defined, ${Object.keys(BRAND_TOKENS).length - 1} mirrored, ${drift} mismatched`)

// PR-34: lib/ledgerTheme's hex must be the tile tokens' values (the page uses
// the Tailwind classes, the PDF the hex — the two must never drift apart).
let ledgerDrift = 0
for (const [tone, t] of Object.entries(LEDGER_THEME)) {
  for (const [part, hex] of [['bg', t.bg], ['ink', t.ink]] as const) {
    const token = `--color-tm-tile-${t.token}-${part}`
    const css = tokens.get(token)
    if (css !== hex.toUpperCase()) {
      fail(`lib/ledgerTheme ${tone}.${part} is ${hex}, ${GLOBALS} ${token} is ${css ?? 'missing'}`)
      ledgerDrift++
    }
    const cls = part === 'bg' ? t.cardClass : t.inkClass
    if (!cls.includes(`tm-tile-${t.token}-${part}`)) {
      fail(`lib/ledgerTheme ${tone}: class ${cls} is not the ${t.token} ${part} token`)
      ledgerDrift++
    }
  }
  if (t.totalBorderClass !== `border-tm-tile-${t.token}-ink`) {
    fail(`lib/ledgerTheme ${tone}: Total border ${t.totalBorderClass} is not the ${t.token} ink token`)
    ledgerDrift++
  }
}
if (tokens.get('--color-tm-red') !== LEDGER_DUE_RED.toUpperCase()) {
  fail(`lib/ledgerTheme LEDGER_DUE_RED ${LEDGER_DUE_RED} is not --color-tm-red`)
  ledgerDrift++
}
console.log(`  Partners' ledger theme: ${Object.keys(LEDGER_THEME).length} tones, ${ledgerDrift} mismatched with the tile tokens`)

// PR-51 / PR-52: every seasonal palette hex (both buttons, every part) is an app/globals.css token's value.
let seasonDrift = 0
const seasonHex = new Set<string>()
for (const p of Object.values(THEME_PALETTE))
  for (const v of [...buttonHexes(p.primary), ...buttonHexes(p.secondary), p.stripBg, p.stripFg, p.icon]) seasonHex.add(v.toUpperCase())
for (const p of Object.values(PRESET_PAIR)) for (const v of [...buttonHexes(p.primary), ...buttonHexes(p.secondary)]) seasonHex.add(v.toUpperCase())
for (const hex of seasonHex) {
  if (hex === '#FFFFFF') continue // white is not a theme token (as in lib/brand)
  const token = PALETTE_TOKENS[hex]
  const css = token ? tokens.get(token) : undefined
  if (!token) {
    fail(`lib/seasonalThemesCore colour ${hex} has no token in PALETTE_TOKENS`)
    seasonDrift++
  } else if (css !== hex) {
    fail(`lib/seasonalThemesCore ${hex} is ${token}, which ${GLOBALS} sets to ${css ?? 'nothing'}`)
    seasonDrift++
  }
}
console.log(`  Seasonal themes: ${seasonHex.size} colours, ${seasonDrift} mismatched with their tokens`)

// 2. contrast ---------------------------------------------------------------
console.log('\n2. WCAG AA contrast')
for (const p of PAIRS) {
  const fg = C[p.fg]
  const bg = C[p.bg]
  if (!fg || !bg) {
    fail(`unknown colour in pair ${p.fg}/${p.bg}`)
    continue
  }
  const r = ratio(fg, bg)
  const need = p.large ? 3 : 4.5
  const ok = r >= need
  const grade = r >= 7 ? 'AAA' : r >= 4.5 ? 'AA' : r >= 3 ? 'AA-large' : 'FAIL'
  const line = `${p.fg} on ${p.bg}`.padEnd(30) + `${r.toFixed(2).padStart(6)}  ${grade.padEnd(9)} ${p.where}`
  if (ok) console.log(`  ✓ ${line}`)
  else fail(`${line}  (needs ${need}:1)`)
}

// 3. misuse -----------------------------------------------------------------
console.log('\n3. fill-only colours used as foregrounds')
// text- (which is also how lucide sets an icon's stroke), not fill- or stroke-.
// Gold as the FILL of a shape is the use the brief endorses. The star ratings
// are gold, and in both places they convey nothing by colour alone: TutorCard's
// are aria-hidden beside the numeric rating in slate-700, and ReviewForm's are
// role="radio" with aria-checked. A gold glyph standing in for text is the case
// that actually fails a reader.
// PR-19: the rating-star gold (tm-star, 1.9:1 on white) is a fill too — the
// shared components/RatingStars draws it aria-hidden beside the number.
const GOLD_FG = /\b(?:[a-z-]+:)*(?:text|placeholder|caret|decoration)-tm-(?:gold\b(?!-ink)|star\b)/
const MINT_BG_WITH_TEXT = /className=(?:"|'|\{`)([^"'`]*\bbg-tm-mint\b[^"'`]*)(?:"|'|`\})/g
const GOLD_BG_WITH_LIGHT_TEXT =
  /\bbg-tm-gold\b(?!-)((?:(?!["'`]).)*?)\b(text-white|text-tm-bg)\b|\b(text-white|text-tm-bg)\b((?:(?!["'`]).)*?)\bbg-tm-gold\b(?!-)/g

// gray-400 is 2.54:1 on white and 2.43:1 on the page ground. It carried empty
// states, table headers, timestamps and field labels in 140 places -- all of
// them small text, so the large-text allowance never applied either. The pair
// list cannot catch this on its own: it checks the palette, and the palette
// never declared gray-400. Only a source scan does, and without one the next
// person who wants a lighter grey reaches for it again.
const FORBIDDEN_GREY = /\b(?:[a-z-]+:)*text-gray-400\b/

// tm-red on tm-black is 3.11:1. Red is a light-surface colour; the brand's
// readable member on a dark surface is tm-mint.
//
// LIMIT, stated because it matters: this is a per-line scan, so it catches the
// two classes on ONE element and nothing else. The case that actually shipped
// -- the admin header, where bg-tm-black is on the <header> and text-tm-red
// four lines below on a child -- is invisible to it, and was found by
// rendering the page and measuring, not by this check. Catching inherited
// backgrounds properly means resolving the JSX tree; until something does
// that, a rendered audit is the only reliable check for text on a dark
// surface. Treat a pass here as 'no obvious same-element mistake', not as
// proof.
const RED_ON_BLACK =
  /\bbg-tm-black\b(?:(?!["'`]).)*?\btext-tm-red\b|\btext-tm-red\b(?:(?!["'`]).)*?\bbg-tm-black\b/

let misuse = 0
for (const file of sourceFiles()) {
  const src = readFileSync(file, 'utf8')

  src.split('\n').forEach((line, i) => {
    if (GOLD_FG.test(line)) {
      fail(`${file}:${i + 1} uses tm-gold as a foreground (2.05:1) — use tm-gold-ink`)
      misuse++
    }
    if (FORBIDDEN_GREY.test(line)) {
      fail(`${file}:${i + 1} uses text-gray-400 (2.54:1 on white) - use text-gray-500`)
      misuse++
    }
    if (RED_ON_BLACK.test(line)) {
      fail(`${file}:${i + 1} puts text-tm-red on bg-tm-black (3.11:1) - use text-tm-mint`)
      misuse++
    }
  })

  // White on gold is 2.15:1. This is the failure the pair list cannot see,
  // because it checks the palette rather than what is written on what -- it
  // shipped on an admin button and only a source scan finds it.
  for (const m of src.matchAll(GOLD_BG_WITH_LIGHT_TEXT)) {
    fail(`${file} puts ${m[2] ?? m[3]} on bg-tm-gold (2.15:1) — gold takes text-tm-black`)
    misuse++
  }

  for (const m of src.matchAll(MINT_BG_WITH_TEXT)) {
    // A mint fill is fine; a mint fill with a text utility on the same element
    // means something is written on it.
    if (/\btext-(?!\[|xs|sm|base|lg|xl|\d)/.test(m[1])) {
      fail(`${file} puts text on bg-tm-mint — mint never carries text`)
      misuse++
    }
  }
}
if (misuse === 0)
  console.log(
    '  OK  tm-gold is never text; tm-mint never carries text; no gray-400; no red on black',
  )

// ---------------------------------------------------------------------------
console.log('\n' + '='.repeat(64))
if (failures === 0) {
  console.log(`PASS — ${PAIRS.length} pairs at WCAG AA, palette in sync.\n`)
} else {
  console.log(`FAIL — ${failures} problem(s).\n`)
  process.exit(1)
}
