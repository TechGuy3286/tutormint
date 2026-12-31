// lib/nonRefundableCore.ts
//
// The non-refundable Verification Fee wording (owner, 20 Nov 2026 — PR-12).
// PURE and client-safe: Terms, the FAQ, the receipt messages and the tests read
// these exact strings. PR-47 (owner, 31 Dec 2026): the payment page no longer
// shows a notice or a tick, and the receipt route no longer asks for one. Never an amount here (no prices on
// public pages — the fee amount is shown only on /pay/choose's own Amount row).

/** Terms → Fees and refunds, and the FAQ. */
export const NON_REFUNDABLE_NOTICE =
  'The verification fee is non-refundable. It covers the cost of checking your documents and running the platform. Paying is your choice — you can use TutorMint without paying.'

/** Terms → Fees and refunds: what we do return. */
export const DOUBLE_CHARGE_LINE =
  'If you are charged twice, or money is taken but the payment fails, contact us on WhatsApp and we will return the extra amount.'

/** The one line on the fee receipt email and in-app message. */
export const NON_REFUNDABLE_RECEIPT_LINE = 'This fee is non-refundable.'

