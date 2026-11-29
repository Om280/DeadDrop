import { ArrowLeft, ArrowUpRight, Copy, FolderOpen, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { isDesktop } from '../../backend'
import type { FileResult, SimilarFilesResult } from '../../backend/types'
import { FileTypeLabel } from '../../components/editorial'
import { Button, IconButton } from '../../components/ui'
import { formatBytes, formatDate } from '../../lib/format'
import { useNow } from '../../lib/useNow'
import { Highlighted } from '../search/Results'
import '../preview/PreviewPanel.css'
import { copyPath, FAMILY_NAME, openBlocker, openPath, reasonLine, revealPath } from './fileSearch'
import { SimilarFiles } from './SimilarFiles'

const CONTENT_STATE = {
  indexed: 'Text read',
  listed: 'Name and details only',
  pending: 'Not read yet',
  skipped: 'Skipped',
  error: 'Could not be read',
}

/** Detail beside the list. Original-file rendering is not built, so this shows what is known and the file actions. */
/** `back` returns to the listed file after following one of its similar files. */
export function FileDetail({ file, onClose, onView, back }: { file: FileResult; onClose: () => void; onView: (f: FileResult) => void; back?: { name: string; go: () => void } }) {
  const now = useNow()
  const whyId = useId()
  const blocker = openBlocker(file.path)
  const away = !!back
  const titleRef = useRef<HTMLHeadingElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const followed = useRef('') // the similar file opened from the listed one
  const [found] = useState(() => new Map<string, SimilarFilesResult>())
  useEffect(() => {
    // Following a similar file, or going back, removes the button that was pressed: keep focus in the panel,
    // on the same entry when going back.
    if (document.activeElement !== document.body) return
    const entry = away ? null : scrollRef.current?.querySelector<HTMLElement>(`[data-uid="${followed.current}"]`)
    ;(entry ?? titleRef.current)?.focus()
  }, [file.documentId, away])
  const view = (f: FileResult) => {
    if (!away) followed.current = f.uid
    onView(f)
  }
  return (
    <aside className="preview fs-detail" aria-label={`Details of ${file.name}`}>
      <header className="preview-head">
        <span className="fs-type" aria-hidden="true">
          <FileTypeLabel ext={file.ext} />
        </span>
        <div className="preview-title">
          <h2 ref={titleRef} tabIndex={-1}>
            {file.name}
          </h2>
        </div>
        <IconButton label="Close details (Esc)" onClick={onClose}>
          <X />
        </IconButton>
      </header>

      <div className="preview-actions">
        <Button variant="primary" size="sm" icon={<ArrowUpRight />} onClick={() => void openPath(file.path)} disabled={!!blocker} aria-describedby={blocker ? whyId : undefined}>
          Open
        </Button>
        <Button variant="ghost" size="sm" icon={<FolderOpen />} onClick={() => void revealPath(file.path)} disabled={!isDesktop}>
          Show in Explorer
        </Button>
        <Button variant="ghost" size="sm" icon={<Copy />} onClick={() => void copyPath(file.path)}>
          Copy path
        </Button>
      </div>
      {blocker && (
        <p id={whyId} className="fs-why">
          {blocker}
        </p>
      )}

      {back && (
        <div className="fs-back">
          <Button variant="ghost" size="sm" icon={<ArrowLeft />} onClick={back.go}>
            Back to {back.name}
          </Button>
        </div>
      )}

      {/* Keyed: each file starts at the top, while the panel stays mounted and does not slide in again. */}
      <div key={file.documentId} ref={scrollRef} className="preview-scroll">
        {(file.reasons.length > 0 || file.snippet) && (
          <section className="preview-section">
            <h3 className="label">Why it matched</h3>
            <p>{reasonLine(file)}</p>
            {file.snippet && (
              <p className="selectable fs-snippet fs-detail-snippet">
                <Highlighted passage={file.snippet} />
              </p>
            )}
          </section>
        )}
        <section className="preview-section">
          <h3 className="label">Details</h3>
          <dl className="meta">
            <dt>Type</dt>
            <dd>
              {FAMILY_NAME[file.family]} {file.ext && <span className="mono">.{file.ext.replace(/^\./, '')}</span>}
            </dd>
            <dt>Size</dt>
            <dd className="mono">{formatBytes(file.sizeBytes)}</dd>
            <dt>Modified</dt>
            <dd className="mono">{formatDate(file.modifiedAt, now)}</dd>
            {file.createdAt != null && (
              <>
                <dt>Created</dt>
                <dd className="mono">{formatDate(file.createdAt, now)}</dd>
              </>
            )}
            <dt>Contents</dt>
            <dd>{CONTENT_STATE[file.content]}</dd>
            <dt>Location</dt>
            <dd className="mono selectable meta-path">{file.path}</dd>
          </dl>
        </section>
        {file.content === 'indexed' && <SimilarFiles file={file} onView={view} found={found} />}
      </div>
    </aside>
  )
}
