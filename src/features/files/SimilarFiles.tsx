import { useEffect, useRef, useState } from 'react'
import { findSimilarFiles } from '../../backend'
import type { FileResult, SimilarFilesResult, SimilarPassage } from '../../backend/types'
import { Button, Progress } from '../../components/ui'

const EMPTY = {
  'no-model': 'Comparing files by meaning needs the search model. Install it in Settings.',
  'no-text': 'This file has no passages to compare yet.',
}

/** On request, the files whose passages are closest in meaning, with the passages shown so the reader can judge. */
export function SimilarFiles({ file, onView }: { file: FileResult; onView: (f: FileResult) => void }) {
  const [state, setState] = useState<'idle' | 'loading' | 'error' | SimilarFilesResult>('idle')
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
    if (!gone.current) setState(r)
  }
  const results = typeof state === 'object' ? state.results : []
  const status =
    state === 'error' ? 'Similar files could not be searched.' : typeof state !== 'object' ? '' : state.reason ? EMPTY[state.reason] : results.length ? 'Alike in wording or topic. Being similar does not mean one supports the other.' : 'No similar files found.'
  return (
    <section className="preview-section">
      <h3 className="label">Similar files</h3>
      {/* Stays in place while it works: removing or disabling it would drop keyboard focus. */}
      <Button size="sm" aria-disabled={state === 'loading'} onClick={() => state !== 'loading' && void find()}>
        Find similar files
      </Button>
      {state === 'loading' && <Progress label="Finding similar files" />}
      <p role="status" className="fs-similar-note">
        {status}
      </p>
      {results.length > 0 && (
        <ul className="fs-similar">
          {results.map((r) => (
            <li key={r.file.uid}>
              <Button variant="ghost" size="sm" title={r.file.path} onClick={() => onView(r.file)}>
                {r.file.name}
              </Button>
              <p>
                {r.file.confidence === 'weak' && 'Loosely. '}
                {r.explanation}
              </p>
              {r.pairs[0] && (
                <dl className="selectable">
                  <Passage label="Here" p={r.pairs[0].source} />
                  <Passage label="There" p={r.pairs[0].target} />
                </dl>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Passage({ label, p }: { label: string; p: SimilarPassage }) {
  return (
    <>
      <dt>
        {label}
        {p.page != null ? `, page ${p.page}` : p.heading ? `, ${p.heading}` : ''}
      </dt>
      <dd>{p.text}</dd>
    </>
  )
}
