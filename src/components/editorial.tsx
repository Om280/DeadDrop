/**
 * The Editorial Computing component language (design-audit/08-design-system-plan.md §5).
 * Small, stateless pieces; screens compose them. Behaviour (ARIA, keys) lives here once.
 */
import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { useIndicator } from '../styles/motion'
import './editorial.css'

/** Page title band, as in Search: the folio line, a 2px ink rule, the title in serif, a note in the margin. */
export function Masthead({ title, folio, note }: { title: ReactNode; folio?: ReactNode; note?: ReactNode }) {
  return (
    <>
      <div className="page-folio">{folio}</div>
      <header className="masthead">
        <h1 className="masthead-title">{title}</h1>
        {note && <p className="masthead-note">{note}</p>}
      </header>
    </>
  )
}

/** A scrolling page on the 12-column grid, with the masthead on top. */
export function Page({ title, folio, note, children, className }: { title?: ReactNode; folio?: ReactNode; note?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`page ${className ?? ''}`}>
      <div className="page-inner">
        {title && <Masthead title={title} folio={folio} note={note} />}
        {children}
      </div>
    </div>
  )
}

export function Rule({ strong }: { strong?: boolean }) {
  return <hr className={`rule ${strong ? 'is-strong' : ''}`} />
}

/** Single-line choice of a few options (radiogroup with roving focus: arrows move, Space/Enter not needed). */
export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string
  value: T
  options: readonly (readonly [T, string])[]
  onChange: (v: T) => void
  disabled?: (v: T) => boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const thumb = useIndicator('[aria-checked="true"]', value)
  const onKey = (e: KeyboardEvent) => {
    const dir = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    if (!dir) return
    e.preventDefault()
    const enabled = options.filter(([v]) => !disabled?.(v))
    const i = enabled.findIndex(([v]) => v === value)
    const next = enabled[(i + dir + enabled.length) % enabled.length][0]
    onChange(next)
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus())
  }
  return (
    <div ref={ref} className="segmented" role="radiogroup" aria-label={label} onKeyDown={onKey}>
      <span ref={thumb} className="segmented-thumb" aria-hidden="true" />
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={v === value}
          tabIndex={v === value ? 0 : -1}
          disabled={disabled?.(v)}
          className="segmented-item"
          onClick={() => onChange(v)}
        >
          {text}
        </button>
      ))}
    </div>
  )
}

/** A journal-style citation mark: superscript numeral that opens its source. */
export function Citation({ n, label, onOpen, active }: { n: number; label: string; onOpen: () => void; active?: boolean }) {
  return (
    <button type="button" className={`citation ${active ? 'is-active' : ''}`} onClick={onOpen} aria-label={`Source ${n}: ${label}`} title={label}>
      {n}
    </button>
  )
}

export interface Source {
  n: number
  name: string
  where?: string
}

/** Numbered references, like the end of a journal article. */
export function SourceList({ sources, onOpen, active }: { sources: Source[]; onOpen: (s: Source) => void; active?: number }) {
  return (
    <ol className="sources">
      {sources.map((s) => (
        <li key={s.n}>
          <button type="button" className={`source ${active === s.n ? 'is-selected' : ''}`} onClick={() => onOpen(s)} aria-current={active === s.n ? 'true' : undefined}>
            <span className="source-n">{s.n}</span>
            <span className="source-name">{s.name}</span>
            {s.where && <span className="source-where">{s.where}</span>}
          </button>
        </li>
      ))}
    </ol>
  )
}

/** The file's own words: serif italic with an ink rule, and where they come from. */
export function Quotation({ children, source }: { children: ReactNode; source?: ReactNode }) {
  return (
    <figure className="quotation">
      <blockquote className="selectable">{children}</blockquote>
      {source && <figcaption>{source}</figcaption>}
    </figure>
  )
}

const CLAIM: Record<'quoted' | 'stated' | 'inferred', { text: string; title: string }> = {
  quoted: { text: 'Quoted', title: 'The file’s own words' },
  stated: { text: 'Stated', title: 'Closely supported by one cited passage' },
  inferred: { text: 'Inferred', title: 'Drawn from several passages; read the sources' },
}

/** The trust vocabulary, as text (never colour alone). */
export function ClaimLabel({ kind }: { kind: 'quoted' | 'stated' | 'inferred' }) {
  return (
    <span className={`claim-label is-${kind}`} title={CLAIM[kind].title}>
      {CLAIM[kind].text}
    </span>
  )
}

/** The file type as a mono extension label (PDF, DOCX, MD): replaces coloured file glyphs. */
export function FileTypeLabel({ ext }: { ext: string }) {
  return <span className="filetype">{ext.replace(/^\./, '').toUpperCase().slice(0, 4) || 'FILE'}</span>
}

export interface Column<R> {
  key: string
  label: ReactNode
  numeric?: boolean
  render: (row: R) => ReactNode
}

/** Caption-style head over a strong rule; numbers right-aligned in mono; the first column heads each row. */
export function DataTable<R>({ columns, rows, rowKey, caption }: { columns: Column<R>[]; rows: R[]; rowKey: (r: R) => string; caption?: string }) {
  return (
    <table className="datatable">
      {caption && <caption className="sr-only">{caption}</caption>}
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.key} scope="col" className={c.numeric ? 'is-num' : undefined}>
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={rowKey(r)}>
            {columns.map((c, i) =>
              i === 0 ? (
                <th key={c.key} scope="row">
                  {c.render(r)}
                </th>
              ) : (
                <td key={c.key} className={c.numeric ? 'is-num' : undefined}>
                  {c.render(r)}
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function Chip({ children, onClick, title }: { children: ReactNode; onClick?: () => void; title?: string }) {
  return onClick ? (
    <button type="button" className="chip" onClick={onClick} title={title}>
      {children}
    </button>
  ) : (
    <span className="chip" title={title}>
      {children}
    </span>
  )
}

/** Label / value pairs (file details, model facts). Values are mono when they are measurements. */
export function MetaList({ children }: { children: ReactNode }) {
  return <dl className="metalist">{children}</dl>
}
export function MetaRow({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="metarow">
      <dt>{label}</dt>
      <dd className={mono ? 't-micro' : undefined}>{children}</dd>
    </div>
  )
}
