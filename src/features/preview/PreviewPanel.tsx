import { useNow } from '../../lib/useNow'
import { ArrowUpRight, ChevronLeft, ChevronRight, FolderOpen, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { checkOpen, isDesktop, openFile, revealInFolder } from '../../backend'
import type { SearchResult } from '../../backend/types'
import { FileGlyph } from '../../components/FileGlyph'
import { toast } from '../../components/toastStore'
import { Button, IconButton } from '../../components/ui'
import { formatBytes, formatCount, formatDate, splitPath } from '../../lib/format'
import { Highlighted, locationOf, RetrievalSignal } from '../search/Results'
import './PreviewPanel.css'

const FAMILY_NAME = { pdf: 'PDF', document: 'Document', image: 'Image', code: 'Source code', data: 'Data', text: 'Text' }

export function PreviewPanel({ result, onClose, initialPage }: { result: SearchResult; onClose: () => void; initialPage?: number }) {
  const pages = useMemo(
    () => [...new Set(result.passages.map((p) => p.page).filter((p): p is number => p !== undefined))].sort((a, b) => a - b),
    [result],
  )
  // The panel is keyed by document, so this resets per result without an effect.
  const [page, setPage] = useState<number | undefined>(initialPage ?? pages[0])

  const act = (fn: (p: string) => Promise<void>, what: string) => async () => {
    try {
      await fn(result.path)
    } catch (e) {
      toast({ tone: 'error', title: `Could not ${what}`, body: String(e) })
    }
  }
  const pageIdx = page === undefined ? -1 : pages.indexOf(page)
  const now = useNow()
  const { dir } = splitPath(result.path)
  const disabledWhy = isDesktop ? undefined : 'Available in the desktop app'
  const openCheck = checkOpen(result.path) // openFile enforces this too; the button only reflects it

  return (
    <aside className="preview" aria-label={`Preview of ${result.name}`}>
      <header className="preview-head">
        <FileGlyph family={result.family} ext={result.ext} size={1.25} />
        <div className="preview-title">
          <h2>{result.name}</h2>
          <p className="mono selectable">{dir}</p>
        </div>
        <IconButton label="Close preview (Esc)" onClick={onClose}>
          <X />
        </IconButton>
      </header>

      <div className="preview-actions">
        <Button variant="secondary" size="sm" icon={<ArrowUpRight />} onClick={act(openFile, 'open the file')} disabled={!isDesktop || !openCheck.ok} title={disabledWhy ?? (openCheck.ok ? undefined : openCheck.reason)}>
          Open
        </Button>
        <Button variant="ghost" size="sm" icon={<FolderOpen />} onClick={act(revealInFolder, 'show the folder')} disabled={!isDesktop} title={disabledWhy}>
          Show in folder
        </Button>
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

      <div className="preview-scroll">
        <section className="preview-section">
          <h3 className="label">Matching passages</h3>
          <ol className="passages">
            {result.passages.map((p, i) => (
              <li key={i}>
                <button className={`passage ${p.page !== undefined && p.page === page ? 'is-current' : ''}`} onClick={() => p.page !== undefined && setPage(p.page)}>
                  <span className="passage-loc mono">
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
          <h3 className="label">Original</h3>
          <div className="original-unavailable">
            <p>Page preview is not available yet.</p>
            <p className="mono">Rendering of the original file arrives in phase 7.</p>
          </div>
        </section>

        <section className="preview-section">
          <h3 className="label">Details</h3>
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
            <dd>
              <RetrievalSignal r={result.retrievers} />
            </dd>
            <dt>Location</dt>
            <dd className="mono selectable meta-path">{result.path}</dd>
          </dl>
        </section>
      </div>
    </aside>
  )
}
