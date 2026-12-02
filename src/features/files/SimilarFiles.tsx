import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { findLookalikes, findSimilarFiles } from '../../backend'
import type { FileResult, SimilarFilesResult, SimilarPassage } from '../../backend/types'
import { Button, Progress } from '../../components/ui'
import { enter } from '../../styles/motion'
import { Thumbnail } from './Thumbnail'

const WORDS = {
  files: {
    heading: 'Similar files',
    button: 'Find similar files',
    loading: 'Finding similar files…',
    error: 'Similar files could not be searched.',
    none: 'No similar files found.',
    'no-model': 'Comparing files by meaning needs the search model. Install it in Settings.',
    'no-text': 'This file has no passages to compare yet.',
  },
  pictures: {
    heading: 'Similar pictures',
    button: 'Find similar pictures',
    loading: 'Finding similar pictures…',
    error: 'Similar pictures could not be searched.',
    none: 'No similar pictures found.',
    'no-model': 'Comparing pictures needs visual search. Install it in Settings.',
    'no-text': 'This picture has not been looked at yet.',
  },
}

/** On request, the files whose passages are closest in meaning, with the passages shown so the reader can judge; or, for `pictures`, the pictures that look alike. */
export function SimilarFiles({ file, onView, found, kind = 'files' }: { file: FileResult; onView: (f: FileResult) => void; found: Map<string, SimilarFilesResult>; kind?: 'files' | 'pictures' }) {
  const w = WORDS[kind]
  const key = kind === 'files' ? file.uid : `pictures:${file.uid}`
  // `found` outlives this section, so coming back to a file shows what was listed for it.
  const [state, setState] = useState<'idle' | 'loading' | 'error' | SimilarFilesResult>(found.get(key) ?? 'idle')
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
    }
  }, [])
  const find = async () => {
    setState('loading')
    const r = await (kind === 'files' ? findSimilarFiles([file.uid]) : findLookalikes(file.uid)).catch(() => 'error' as const)
    if (gone.current) return
    if (r !== 'error') found.set(key, r)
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
    const found_ = results.length === 1 ? 'file' : 'files'
  const status =
    state === 'error' ? w.error : state === 'loading' ? w.loading : typeof state !== 'object' ? '' : state.reason ? w[state.reason] : results.length ? (kind === 'files' ? `${results.length} ${found_} alike in wording or topic. Being similar does not mean one supports the other.` : `${results.length} ${results.length === 1 ? 'picture' : 'pictures'}. Looking alike does not mean they show the same thing.`) : w.none
  return (
    <section className="preview-section">
      {/* Sweeps the section's own rule, so nothing moves when it comes and goes. */}
      {state === 'loading' && <Progress label={w.loading.replace('…', '')} />}
      <h3>{w.heading}</h3>
      {/* Stays in place while it works: removing or disabling it would drop keyboard focus. */}
      <Button size="sm" aria-disabled={state === 'loading'} onClick={() => state !== 'loading' && void find()}>
        {w.button}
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
              {kind === 'pictures' && <Thumbnail uid={r.file.uid} version={r.file.modifiedAt} />}
              {sharesName(r.file.name) && <p className="mono selectable">{r.file.path}</p>}
              {(kind === 'files' || r.explanation) && (
                <p>
                  {kind === 'files' && <span className="fs-similar-word">{r.file.confidence === 'weak' ? 'Loose match.' : 'Close match.'} </span>}
                  {r.explanation}
                </p>
              )}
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
