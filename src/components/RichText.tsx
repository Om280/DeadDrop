import katex from 'katex'
import 'katex/dist/katex.min.css'
import type { ReactNode } from 'react'

/**
 * Inline rendering for answer text: $math$, $$display math$$, \( \), **bold** and `code`.
 * Everything else is plain text (React escapes it). KaTeX runs with trust: false, so no links,
 * classes or HTML can come from model output.
 */
export function RichText({ text }: { text: string }) {
  const out: ReactNode[] = []
  const re = /\$\$([^$]+)\$\$|\$([^$\n]{1,200})\$|\\\((.+?)\\\)|\*\*([^*]+)\*\*|`([^`]+)`/g
  let last = 0
  let k = 0
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push(text.slice(last, m.index))
    const [, display, inline, paren, bold, code] = m
    const tex = display ?? inline ?? paren
    if (tex !== undefined) {
      const html = katex.renderToString(tex, { throwOnError: false, displayMode: display !== undefined, trust: false, strict: 'ignore', output: 'html' })
      out.push(<span key={k++} className="math" dangerouslySetInnerHTML={{ __html: html }} />)
    } else if (bold !== undefined) out.push(<strong key={k++}>{bold}</strong>)
    else out.push(<code key={k++}>{code}</code>)
    last = m.index! + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return <>{out}</>
}
