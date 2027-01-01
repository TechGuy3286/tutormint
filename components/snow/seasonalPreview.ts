// PR-51 Part C.6: the Owner's theme preview — its OWN chunk, loaded by the
// seasonal gate only after the Owner-only preview route answered (so never for
// a visitor, and never in a page's first JavaScript). It adds:
//   • the previewed theme's greeting strip (its rules come from the route — the
//     public stylesheet carries only the preview's colours);
//   • a small bar "Preview: <theme> · Exit". Exit clears the preview cookie and
//     reloads the page as everyone else sees it.
// Plain DOM; no raw hex (rgb() values, like the snow engine).

export type PreviewAnswer = { label?: string; css?: string }

export function showPreview(p: PreviewAnswer, doc: Document = document): void {
  if (doc.querySelector('[data-tm-preview-bar]')) return
  if (p.css) {
    const style = doc.createElement('style')
    style.setAttribute('data-tm-preview-style', '')
    style.textContent = p.css
    doc.head.appendChild(style)
  }
  const bar = doc.createElement('div')
  bar.setAttribute('data-tm-preview-bar', '')
  bar.setAttribute('role', 'status')
  Object.assign(bar.style, {
    position: 'fixed',
    left: '12px',
    bottom: 'calc(12px + env(safe-area-inset-bottom))',
    zIndex: '95',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '4px 4px 4px 12px',
    borderRadius: '9999px',
    background: 'rgb(10 10 10)',
    color: 'rgb(255 255 255)',
    font: '700 12px/1.2 system-ui, sans-serif',
    boxShadow: '0 4px 14px rgb(10 10 10 / 0.3)',
  } as Partial<CSSStyleDeclaration>)
  const text = doc.createElement('span')
  text.textContent = `Preview: ${p.label ?? 'theme'}`
  const exit = doc.createElement('button')
  exit.type = 'button'
  exit.textContent = 'Exit'
  Object.assign(exit.style, {
    minHeight: '36px',
    minWidth: '44px',
    padding: '0 12px',
    borderRadius: '9999px',
    border: '0',
    background: 'rgb(255 255 255)',
    color: 'rgb(10 10 10)',
    font: 'inherit',
    cursor: 'pointer',
  } as Partial<CSSStyleDeclaration>)
  exit.addEventListener('click', () => {
    doc.cookie = 'tm_theme_preview=; path=/; max-age=0'
    void fetch('/api/admin/settings/seasonal-themes/preview', { method: 'DELETE', credentials: 'same-origin' })
      .catch(() => {})
      .finally(() => doc.defaultView?.location.reload())
  })
  const dot = doc.createElement('span')
  dot.setAttribute('aria-hidden', 'true')
  dot.textContent = '·'
  bar.append(text, dot, exit)
  doc.body.appendChild(bar)
}
