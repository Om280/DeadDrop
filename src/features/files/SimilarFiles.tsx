import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { findSimilarFiles } from '../../backend'
import type { FileResult, SimilarFilesResult, SimilarPassage } from '../../backend/types'
import { Button, Progress } from '../../components/ui'
import { enter } from '../../styles/motion'

const EMPTY = {
  'no-model': 'Comparing files by meaning needs the search model. Install it in Settings.',
  'no-text': 'This file has no passages to compare yet.',
}

/** On request, the files whose passages are closest in meaning, with the passages shown so the reader can judge. */
export function SimilarFiles({ file, onView, found }: { file: FileResult; onView: (f: FileResult) => void; found: Map<string, SimilarFilesResult> }) {
  // `found` outlives this section, so coming back to a file shows what was listed for it.
  const [state, setState] = useState<'idle' | 'loading' | 'error' | SimilarFilesResult>(found.get(file.uid) ?? 'idle')
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
    }
  }, [])
  const find = async () => {
    setState('loading')
    const r = await findSimilarFiles([file.uid]).catch(() => 'error' as const)
    if (gone.current) return
    if (r !== 'error') found.set(file.uid, r)
    arriving.current = true
    setState(r)
  }
  // Results fade in as they arrive; coming back to them, they are simply there.
  const listRef = useRef<HTMLUListElement>(null)
  const arriving = useRef(false)
  useLayoutEffect(() => {
    if (arriving.current) enter([...(listRef.current?.children ?? [])])
    arriving.current = false
  }, [state])
  const results = typeof state === 'object' ? state.results : []
  const sharesName = (name: string) => name === file.name || results.filter((r) => r.file.name === name).length > 1
  const status =
    state === 'error' ? 'Similar files could not be searched.' : state === 'loading' ? 'Finding similar files…' : typeof state !== 'object' ? '' : state.reason ? EMPTY[state.reason] : results.length ? `${results.length} ${results.length === 1 ? 'file' : 'files'} alike in wording or topic. Being similar does not mean one supports the other.` : 'No similar files found.'
  return (
    <section className="preview-section">
      {/* Sweeps the section's own rule, so nothing moves when it comes and goes. */}
      {state === 'loading' && <Progress label="Finding similar files" />}
      <h3>Similar files</h3>
      {/* Stays in place while it works: removing or disabling it would drop keyboard focus. */}
      <Button size="sm" aria-disabled={state === 'loading'} onClick={() => state !== 'loading' && void find()}>
        Find similar files
      </Button>
      <p role="status" className="fs-similar-note">
        {status}
      </p>
      {results.length > 0 && (
        <ul ref={listRef} className="fs-similar">
          {results.map((r, i) => (
            <li key={r.file.uid} className={r.file.confidence === 'weak' ? 'is-loose' : undefined}>
              <span className="fs-similar-mark" aria-hidden="true">
                {r.file.confidence === 'weak' ? '○' : '●'}
              </span>
              <h4>
                <Button variant="ghost" size="sm" data-uid={r.file.uid} title={r.file.path} onClick={() => onView(r.file)}>
                  {r.file.name}
                </Button>
              </h4>
              {sharesName(r.file.name) && <p className="mono selectable">{r.file.path}</p>}
              <p>
                <span className="fs-similar-word">{r.file.confidence === 'weak' ? 'Loose match.' : 'Close match.'}</span> {r.explanation}
              </p>
              {r.pairs[0] && (
                <dl className="fs-pair selectable">
                  <Passage label="This file" p={r.pairs[0].source} repeated={r.pairs[0].source.text === results[i - 1]?.pairs[0]?.source.text} />
                  <Passage label="Similar file" p={r.pairs[0].target} />
                </dl>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Passage({ label, p, repeated }: { label: string; p: SimilarPassage; repeated?: boolean }) {
  return (
    <>
      <dt>
        {label}
        {p.page != null ? `, page ${p.page}` : p.heading ? `, ${p.heading}` : ''}
      </dt>
      <dd className={repeated ? 'is-repeat' : undefined}>{repeated ? 'Same passage as above.' : p.text}</dd>
    </>
  )
}
