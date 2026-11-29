import { useNow } from '../../lib/useNow'
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import type { Passage, SearchResult } from '../../backend/types'
import { FileTypeLabel } from '../../components/editorial'
import { formatBytes, formatDate, splitPath } from '../../lib/format'
import { segments } from '../../lib/highlight'
import { enter } from '../../styles/motion'
import './Results.css'

export function Highlighted({ passage }: { passage: Pick<Passage, 'text' | 'highlights'> }) {
  return (
    <>
      {segments(passage.text, passage.highlights).map((s, i) =>
        s.match ? <mark key={i}>{s.text}</mark> : <span key={i}>{s.text}</span>,
      )}
    </>
  )
}

export function locationOf(p: Passage | undefined): string | null {
  if (!p) return null
  if (p.page !== undefined) return `p. ${p.page}`
  return p.heading ?? null
}

/** Which retrievers found the file, in words. */
export const foundBy = (r: SearchResult['retrievers']) => `Matched by ${[r.semantic && 'meaning', r.keyword && 'exact words', r.filename && 'file name'].filter(Boolean).join(', ')}`

function ResultRow({ result, selected, onSelect, id }: { result: SearchResult; selected: boolean; onSelect: () => void; id: string }) {
  const best = result.passages[0]
  const loc = locationOf(best)
  const now = useNow()
  return (
    <li id={id} role="option" aria-selected={selected} className={`fs-row ${selected ? 'is-selected' : ''} ${result.confidence === 'weak' ? 'is-weak' : ''}`} onClick={onSelect}>
      <span className="fs-type" aria-hidden="true">
        <FileTypeLabel ext={result.ext} />
      </span>
      <span className="fs-name">{result.name}</span>
      <span className="fs-path mono" title={result.path}>
        <bdi dir="ltr">{splitPath(result.path).dir}</bdi>
      </span>
      <span className="fs-meta mono">
        <span>{formatDate(result.modifiedAt, now)}</span> <span>{formatBytes(result.sizeBytes)}</span>
      </span>
      <span className="fs-reason">
        {result.confidence === 'weak' && <span>Weak match</span>}
        {loc && <span>{loc}</span>}
        <span>{foundBy(result.retrievers)}</span>
      </span>
      {best && (
        <p className="fs-snippet">
          {best.source === 'ocr' && <span className="row-flag">OCR</span>}
          <Highlighted passage={best} />
        </p>
      )}
    </li>
  )
}

export function ResultsList({
  results,
  selectedId,
  onSelect,
  onOpen,
  listRef,
}: {
  results: SearchResult[]
  selectedId: string | null
  onSelect: (id: string) => void
  onOpen: (r: SearchResult) => void
  listRef?: React.RefObject<HTMLUListElement | null>
}) {
  const localRef = useRef<HTMLUListElement>(null)
  const ref = listRef ?? localRef
  const index = results.findIndex((r) => r.documentId === selectedId)

  useEffect(() => {
    if (selectedId) document.getElementById(`res-${selectedId}`)?.scrollIntoView({ block: 'nearest' })
  }, [selectedId])

  // Motion only, after the rows are on screen.
  const shown = useRef(new Set<string>())
  useLayoutEffect(() => {
    const rows = [...(ref.current?.children ?? [])]
    enter(rows.filter((e) => !shown.current.has(e.id)))
    shown.current = new Set(rows.map((e) => e.id))
  }, [results, ref])

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = e.key === 'ArrowDown' ? Math.min(results.length - 1, index + 1) : Math.max(0, index - 1)
      onSelect(results[next].documentId)
    } else if (e.key === 'Enter' && index >= 0) {
      onOpen(results[index])
    }
  }

  return (
    <ul
      ref={ref}
      className="results"
      role="listbox"
      aria-label="Results"
      tabIndex={0}
      aria-activedescendant={selectedId ? `res-${selectedId}` : undefined}
      onKeyDown={onKeyDown}
      onFocus={() => {
        if (index < 0 && results[0]) onSelect(results[0].documentId)
      }}
    >
      {results.map((r) => (
        <ResultRow
          key={r.documentId}
          id={`res-${r.documentId}`}
          result={r}
          selected={r.documentId === selectedId}
          onSelect={() => onSelect(r.documentId)}
        />
      ))}
    </ul>
  )
}
