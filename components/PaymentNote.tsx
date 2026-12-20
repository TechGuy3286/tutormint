import { PARENT_PAYMENT_NOTE, TUTOR_PAYMENT_NOTE } from '@/lib/paymentDisclaimerCore'

// PR-35: the one-line payment disclaimer, small grey text. "parent" near
// Contact / Hire / demo requests; "tutor" where a tutor accepts a demo or sees
// a hire. Never on the sign-in or sign-up screens.
export default function PaymentNote({ side, className = '' }: { side: 'parent' | 'tutor'; className?: string }) {
  return (
    <p data-payment-note={side} className={`text-[11px] leading-snug text-gray-500 ${className}`}>
      {side === 'parent' ? PARENT_PAYMENT_NOTE : TUTOR_PAYMENT_NOTE}
    </p>
  )
}
