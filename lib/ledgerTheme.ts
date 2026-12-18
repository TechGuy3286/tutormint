// lib/ledgerTheme.ts — the Partners' ledger summary-card colours (PR-34), ONE
// place for the page (Tailwind classes) and the PDF (react-pdf needs literal
// hex). Pure; no I/O.
//
// Every tone is an existing tile token pair in app/globals.css (light tint
// ground, dark ink). `npm run check:contrast` checks that each hex below is the
// token's value (no drift) and that every text/ground pair here clears WCAG AA:
// the ink, slate-700 (labels and small lines) and the red "Due" figure on each
// ground.

export type LedgerTone = 'spending' | 'infra' | 'salaries' | 'alee' | 'mohsin'

export type LedgerToneStyle = {
  /** The globals.css tile token stem: --color-tm-tile-<token>-bg / -ink. */
  token: 'navy' | 'violet' | 'gold' | 'sky' | 'green'
  /** Light tinted ground. */
  bg: string
  /** Dark text (the figure) — also the Total cards' bold border. */
  ink: string
  /** Page classes (literal strings so Tailwind generates them). */
  cardClass: string
  inkClass: string
  /** The bold partner-colour border of a "Total" card. */
  totalBorderClass: string
}

export const LEDGER_THEME: Record<LedgerTone, LedgerToneStyle> = {
  // Business spending: light navy
  spending: {
    token: 'navy',
    bg: '#E8EAF5',
    ink: '#151E6B',
    cardClass: 'bg-tm-tile-navy-bg',
    inkClass: 'text-tm-tile-navy-ink',
    totalBorderClass: 'border-tm-tile-navy-ink',
  },
  // Monthly infrastructure: light purple
  infra: {
    token: 'violet',
    bg: '#ECE9FB',
    ink: '#5B21B6',
    cardClass: 'bg-tm-tile-violet-bg',
    inkClass: 'text-tm-tile-violet-ink',
    totalBorderClass: 'border-tm-tile-violet-ink',
  },
  // Monthly salaries: light amber
  salaries: {
    token: 'gold',
    bg: '#FEF6E6',
    ink: '#92400E',
    cardClass: 'bg-tm-tile-gold-bg',
    inkClass: 'text-tm-tile-gold-ink',
    totalBorderClass: 'border-tm-tile-gold-ink',
  },
  // Alee's three cards: light blue
  alee: {
    token: 'sky',
    bg: '#E0F2FE',
    ink: '#075985',
    cardClass: 'bg-tm-tile-sky-bg',
    inkClass: 'text-tm-tile-sky-ink',
    totalBorderClass: 'border-tm-tile-sky-ink',
  },
  // Mohsin's three cards: light green
  mohsin: {
    token: 'green',
    bg: '#EEFBEE',
    ink: '#2E7D4F',
    cardClass: 'bg-tm-tile-green-bg',
    inkClass: 'text-tm-tile-green-ink',
    totalBorderClass: 'border-tm-tile-green-ink',
  },
}

/** Labels and small lines inside every card (Tailwind slate-700). */
export const LEDGER_MUTED = '#334155'
export const LEDGER_MUTED_CLASS = 'text-slate-700'

/** A "Due" figure above 0: red text inside its card (tm-red). */
export const LEDGER_DUE_RED = '#C20202'
export const LEDGER_DUE_RED_CLASS = 'text-tm-red'

/** The Total cards' bold border width: page `border-2`, PDF 2 pt. */
export const LEDGER_TOTAL_BORDER_PT = 2
