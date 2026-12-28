// PR-40 (owner, 28 Dec 2026): a hub page's intro, two lines on a phone with
// "Read more"; the whole text from 640px. No script: a hidden checkbox (the
// peer) un-clamps the paragraph, so the full text is always in the server HTML
// for Google and for screen readers (line-clamp only hides it visually).

/** Text this short fits in two phone lines: no "Read more" for it. */
const FITS_TWO_LINES = 110

export default function ClampedIntro({ text, id = 'hub-intro-more' }: { text: string; id?: string }) {
  const long = text.length > FITS_TWO_LINES
  return (
    <div data-clamped-intro="" className="max-w-3xl">
      {long && <input id={id} type="checkbox" className="peer sr-only" aria-label="Read more of this introduction" />}
      <p className={`text-xs leading-relaxed text-gray-600 sm:text-sm ${long ? 'line-clamp-2 peer-checked:line-clamp-none sm:line-clamp-none' : ''}`}>{text}</p>
      {long && (
        <label htmlFor={id} aria-hidden="true" className="-mb-2 -mt-1 inline-flex min-h-[44px] cursor-pointer items-center text-xs font-bold text-tm-navy underline peer-checked:hidden sm:hidden">
          Read more
        </label>
      )}
    </div>
  )
}
