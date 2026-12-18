// scripts/ledgerPdfText.ts — PR-33. Every text string a react-pdf document
// draws, collected from its element tree (function components are expanded,
// every element's children walked). react-pdf writes compressed streams with
// subset fonts, so the bytes cannot be searched for words; the tree can.
// Used by test:ledgerpdf and scripts/report-ledger-sample.mts (wording check).

export function treeText(node: unknown, out: string[] = []): string[] {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (Array.isArray(node)) {
    for (const n of node) treeText(n, out)
    return out
  }
  if (typeof node !== 'object') return out
  const el = node as { type?: unknown; props?: Record<string, unknown> }
  const props = el.props ?? {}
  if (typeof el.type === 'function') return treeText((el.type as (p: unknown) => unknown)(props), out)
  // A component's text props (a card's label / value / sub) are drawn too.
  for (const k of ['label', 'value', 'sub', 'title']) if (typeof props[k] === 'string') out.push(props[k] as string)
  return treeText(props.children, out)
}

/** The PR-32 debt wording (o-w-e and its three other forms) as whole words, any case. */
export const OWE_WORD = /\bow(e|ed|es|ing)\b/i
