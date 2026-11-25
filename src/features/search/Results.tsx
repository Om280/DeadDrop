import { useNow } from '../../lib/useNow'
import { useEffect, useRef, type KeyboardEvent } from 'react'
import type { Passage, SearchResult } from '../../backend/types'
import { FileGlyph } from '../../components/FileGlyph'
import { Tip } from '../../components/ui'
import { formatBytes, formatDate, splitPath } from '../../lib/format'
import { segments } from '../../lib/highlight'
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

/** Three segments: which retrievers found the file. Mirrors Figma "Retrieval Signal". */
export function RetrievalSignal({ r }: { r: SearchResult['retrievers'] }) {
  const found = [r.semantic && 'meaning', r.keyword && 'exact words', r.filename && 'file name'].filter(Boolean)
  const text = `Matched by ${found.join(', ')}`
  return (
    <Tip text={text} side="left">
      <span className="signal" aria-label={text}>
        <i className={r.semantic ? 'on' : ''} />
        <i className={r.keyword ? 'on' : ''} />
        <i className={r.filename ? 'on' : ''} />
      </span>
    </Tip>
  )
}

function ResultRow({ result, rank, selected, onSelect, id }: { result: SearchResult; rank: number; selected: boolean; onSelect: () => void; id: string }) {
  const best = result.passages[0]
  const loc = locationOf(best)
  const now = useNow()
  return (
    <li
      id={id}
      role="option"
      aria-selected={selected}
      className={`row ${selected ? 'is-selected' : ''} ${result.confidence === 'weak' ? 'is-weak' : ''}`}
      onClick={onSelect}
    >
      <span className="row-rank mono">{String(rank).padStart(2, '0')}</span>
      <FileGlyph family={result.family} ext={result.ext} />
      <div className="row-body">
        <div className="row-title">
          <span className="row-name">{result.name}</span>
          <span className="row-meta mono">
            {[loc, formatDate(result.modifiedAt, now), formatBytes(result.sizeBytes)].filter(Boolean).join(' · ')}
          </span>
        </div>
        <div className="row-path mono" title={result.path}>
          {splitPath(result.path).dir}
        </div>
        {best && (
          <p className="row-snippet">
            {best.source === 'ocr' && <span className="row-flag mono">OCR</span>}
            <Highlighted passage={best} />
          </p>
        )}
      </div>
      <RetrievalSignal r={result.retrievers} />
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
      {results.map((r, i) => (
        <ResultRow
          key={r.documentId}
          id={`res-${r.documentId}`}
          result={r}
          rank={i + 1}
          selected={r.documentId === selectedId}
          onSelect={() => onSelect(r.documentId)}
        />
      ))}
    </ul>
  )
}
