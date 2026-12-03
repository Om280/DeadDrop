import { ArrowLeft, ArrowUpRight, BookOpen, Check, Copy, FolderOpen } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { isDesktop } from '../../backend'
import type { FileResult, SimilarFilesResult } from '../../backend/types'
import { Button } from '../../components/ui'
import { formatBytes, formatDate } from '../../lib/format'
import { useNow } from '../../lib/useNow'
import { turn } from '../../styles/motion'
import { Pane } from '../preview/Pane'
import type { Origin } from './Reader'
import { Highlighted } from '../search/Results'
import { canRead, FAMILY_NAME, hasPreview, openBlocker, openPath, reasonLine, revealPath } from './fileSearch'
import { SimilarFiles } from './SimilarFiles'
import { SourcePreview } from './SourcePreview'
import { useCopied } from './useCopied'

const CONTENT_STATE = {
  indexed: 'Text read',
  listed: 'Name and details only',
  pending: 'Not read yet',
  skipped: 'Skipped',
  error: 'Could not be read',
}

/** Detail beside the list: why it matched, the original picture or page, what is known, and the file actions. */
/** `back` returns to the listed file after following one of its similar files. */
export function FileDetail({ file, query, onClose, onView, back, onRead }: { file: FileResult; query: string; onClose: () => void; onView: (f: FileResult) => void; back?: { name: string; go: () => void }; onRead: (page: number, origin?: Origin) => void }) {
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
  // Into a similar file from the right, back to the listed one from the left; between rows, only the crossfade.
  const step = useRef(0)
  useLayoutEffect(() => {
    turn(scrollRef.current, step.current)
    step.current = 0
  }, [file.documentId])
  // Opens at the page shown here, growing out of that picture when it is on screen.
  const read = () => {
    const figure = scrollRef.current?.querySelector<HTMLElement>('.src-fig')
    const picture = figure?.querySelector('.src-pic')
    const box = picture?.getBoundingClientRect()
    const src = picture?.querySelector('image')?.getAttribute('href')
    const seen = box && box.height > 0 && box.bottom > 0 && box.top < innerHeight
    onRead(Number(figure?.dataset.shown) || file.snippet?.page || 1, seen && src ? { box, src } : undefined)
  }
  const readable = canRead(file)
  const view = (kind: 'files' | 'pictures') => (f: FileResult) => {
    if (!away) followed.current = `${kind}:${f.uid}`
    step.current = 1
    onView(f)
  }
  return (
    <Pane
      id={file.documentId}
      className="fs-detail"
      label={`Details of ${file.name}`}
      ext={file.ext}
      name={file.name}
      closeLabel="Close details (Esc)"
      onClose={onClose}
      titleRef={titleRef}
      actions={
        <>
          {readable && (
            <Button variant="primary" size="sm" icon={<BookOpen />} onClick={read}>
              Read
            </Button>
          )}
          <Button variant={readable ? 'ghost' : 'primary'} size="sm" icon={<ArrowUpRight />} onClick={() => void openPath(file.path)} disabled={!!blocker} aria-describedby={blocker ? whyId : undefined}>
            Open
          </Button>
          <Button variant="ghost" size="sm" icon={<FolderOpen />} onClick={() => void revealPath(file.path)} disabled={!isDesktop}>
            Show in Explorer
          </Button>
          <CopyPath path={file.path} />
        </>
      }
    >
      {blocker && (
        <p id={whyId} className="fs-why">
          {blocker}
        </p>
      )}
      {back && (
        <div className="fs-back">
          <Button
            variant="ghost"
            size="sm"
            icon={<ArrowLeft />}
            onClick={() => {
              step.current = -1
              back.go()
            }}
          >
            Back to {back.name}
          </Button>
        </div>
      )}

      {/* Keyed: each file starts at the top, while the panel stays mounted and does not slide in again. */}
      <div key={file.documentId} ref={scrollRef} className="preview-scroll">
        {(file.reasons.length > 0 || file.snippet) && (
          <section className="preview-section">
            <h3>Why it matched</h3>
            <ul className="fs-why-list">
              {reasonLine(file)
                .split(' · ')
                .map((r) => (
                  <li key={r}>{r}</li>
                ))}
            </ul>
            {file.snippet && (
              <p className={`selectable fs-snippet fs-detail-snippet ${file.family === 'code' || file.family === 'data' || file.snippet.source === 'ocr' ? 'is-plain' : ''} ${file.snippet.source === 'ocr' ? 'is-ocr' : ''} ${file.reasons.every((r) => r === 'semantic') ? 'is-related' : ''}`}>
                <Highlighted passage={file.snippet} />
              </p>
            )}
          </section>
        )}
        {hasPreview(file) && <SourcePreview file={file} query={query} onRead={read} />}
        <section className="preview-section">
          <h3>Details</h3>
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
            <dd>{file.content === 'indexed' && file.family === 'image' ? 'Text recognised in the image' : (file.note ?? CONTENT_STATE[file.content])}</dd>
            <dt>Location</dt>
            <dd className="mono selectable meta-path">{file.path}</dd>
          </dl>
        </section>
        {file.content === 'indexed' && <SimilarFiles file={file} onView={view('files')} found={found} />}
        {file.family === 'image' && <SimilarFiles file={file} onView={view('pictures')} found={found} kind="pictures" />}
      </div>
    </Pane>
  )
}

function CopyPath({ path }: { path: string }) {
  const [copied, copy] = useCopied(path)
  return (
    <Button variant="ghost" size="sm" icon={copied ? <Check /> : <Copy />} onClick={() => void copy()}>
      <span className={`swap ${copied ? 'is-on' : ''}`}>
        <span>Copy path</span>
        <span aria-hidden="true">Copied</span>
      </span>
    </Button>
  )
}
