import { useNow } from '../../lib/useNow'
import { ArrowUpRight, ChevronLeft, ChevronRight, FolderOpen } from 'lucide-react'
import { useMemo, useState } from 'react'
import { checkOpen, isDesktop, openFile, revealInFolder } from '../../backend'
import type { SearchResult } from '../../backend/types'
import { toast } from '../../components/toastStore'
import { Button, IconButton } from '../../components/ui'
import { formatBytes, formatCount, formatDate } from '../../lib/format'
import { FAMILY_NAME } from '../files/fileSearch'
import { foundBy, Highlighted, locationOf } from '../search/Results'
import { Pane } from './Pane'

export function PreviewPanel({ result, onClose, initialPage }: { result: SearchResult; onClose: () => void; initialPage?: number }) {
  const act = (fn: (p: string) => Promise<void>, what: string) => async () => {
    try {
      await fn(result.path)
    } catch (e) {
      toast({ tone: 'error', title: `Could not ${what}`, body: String(e) })
    }
  }
  const disabledWhy = isDesktop ? undefined : 'Available in the desktop app'
  const openCheck = checkOpen(result.path) // openFile enforces this too; the button only reflects it

  return (
    <Pane
      id={result.documentId}
      label={`Preview of ${result.name}`}
      ext={result.ext}
      name={result.name}
      closeLabel="Close preview (Esc)"
      onClose={onClose}
      actions={
        <>
          <Button variant="primary" size="sm" icon={<ArrowUpRight />} onClick={act(openFile, 'open the file')} disabled={!isDesktop || !openCheck.ok} title={disabledWhy ?? (openCheck.ok ? undefined : openCheck.reason)}>
            Open
          </Button>
          <Button variant="ghost" size="sm" icon={<FolderOpen />} onClick={act(revealInFolder, 'show the folder')} disabled={!isDesktop} title={disabledWhy}>
            Show in folder
          </Button>
        </>
      }
    >
      <PreviewBody key={`${result.documentId}:${initialPage ?? ''}`} result={result} initialPage={initialPage} />
    </Pane>
  )
}

function PreviewBody({ result, initialPage }: { result: SearchResult; initialPage?: number }) {
  const pages = useMemo(
    () => [...new Set(result.passages.map((p) => p.page).filter((p): p is number => p !== undefined))].sort((a, b) => a - b),
    [result],
  )
  // The body is keyed by document, so this resets per result without an effect.
  const [page, setPage] = useState<number | undefined>(initialPage ?? pages[0])
  const pageIdx = page === undefined ? -1 : pages.indexOf(page)
  const now = useNow()
  return (
    <div className="preview-scroll">
      <section className="preview-section">
        <div className="preview-section-head">
          <h3>Matching passages</h3>
          {pages.length > 0 && result.pageCount && (
            <div className="pager">
              <IconButton label="Previous matching page" disabled={pageIdx <= 0} onClick={() => setPage(pages[pageIdx - 1])}>
                <ChevronLeft />
              </IconButton>
              <span className="mono">
                p. {page} <span className="pager-of">/ {result.pageCount}</span>
              </span>
              <IconButton label="Next matching page" disabled={pageIdx >= pages.length - 1} onClick={() => setPage(pages[pageIdx + 1])}>
                <ChevronRight />
              </IconButton>
            </div>
          )}
        </div>
        <ol className="passages">
          {result.passages.map((p, i) => (
            <li key={i}>
              <button className={`passage ${p.page !== undefined && p.page === page ? 'is-current' : ''}`} aria-current={p.page !== undefined && p.page === page ? 'true' : undefined} onClick={() => p.page !== undefined && setPage(p.page)}>
                <span className="passage-loc">
                  {locationOf(p) ?? `Passage ${i + 1}`}
                  {p.source === 'ocr' && <span className="passage-ocr">OCR text</span>}
                </span>
                <span className="passage-text selectable">
                  <Highlighted passage={p} />
                </span>
              </button>
            </li>
          ))}
        </ol>
      </section>

      <section className="preview-section">
        <h3>Original</h3>
        <p className="preview-note">Page preview is not available yet.</p>
      </section>

      <section className="preview-section">
        <h3>Details</h3>
        <dl className="meta">
          <dt>Type</dt>
          <dd>
            {FAMILY_NAME[result.family]} <span className="mono">.{result.ext}</span>
          </dd>
          <dt>Size</dt>
          <dd className="mono">{formatBytes(result.sizeBytes)}</dd>
          {result.pageCount && (
            <>
              <dt>Pages</dt>
              <dd className="mono">{formatCount(result.pageCount)}</dd>
            </>
          )}
          <dt>Modified</dt>
          <dd className="mono">{formatDate(result.modifiedAt, now)}</dd>
          <dt>Indexed</dt>
          <dd className="mono">{formatDate(result.indexedAt, now)}</dd>
          <dt>Chunks</dt>
          <dd className="mono">{formatCount(result.chunkCount)}</dd>
          <dt>Found by</dt>
          <dd>{foundBy(result.retrievers)}</dd>
          <dt>Location</dt>
          <dd className="mono selectable meta-path">{result.path}</dd>
        </dl>
      </section>
    </div>
  )
}
