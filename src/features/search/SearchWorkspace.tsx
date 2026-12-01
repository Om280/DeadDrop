import { useNow } from '../../lib/useNow'
import { ArrowLeft, FolderOpen, FolderPlus, History, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { answer, search } from '../../backend'
import type { Answer, BackendInfo, SearchResponse, SearchResult, GroundedAnswer } from '../../backend/types'
import { Button, IconButton, Progress, SectionLabel } from '../../components/ui'
import { formatCount, formatRelative, splitPath } from '../../lib/format'
import { addFolderFlow } from '../library/useAddFolder'
import { removeFolder, useFolders } from '../library/folders'
import { FilesSearch, Skeleton } from '../files/FilesSearch'
import { ModeSwitch } from '../files/ModeSwitch'
import { useSearchMode } from '../files/mode'
import { PreviewPanel } from '../preview/PreviewPanel'
import { usePreviewLayout } from './usePreviewLayout'
import { clearHistory, forgetSearch, recordSearch, useHistory } from './history'
import { AnswerPanel } from './AnswerPanel'
import { GeneratedAnswer } from './GeneratedAnswer'
import { ResultsList } from './Results'
import { SearchField } from './SearchField'
import './SearchWorkspace.css'

/**
 * Runs a DOM change inside a View Transition when supported and motion is allowed.
 * Resolves once the change is applied, so callers never race the deferred update.
 */
function withTransition(fn: () => void): Promise<void> {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
  if (!document.startViewTransition || reduce) {
    fn()
    return Promise.resolve()
  }
  return document.startViewTransition(() => flushSync(fn)).updateCallbackDone.catch(() => {})
}

/** Files (live file discovery) or Research (grounded answers). The typed text is kept when switching. */
export function SearchWorkspace({ info }: { info: BackendInfo | null }) {
  const mode = useSearchMode()
  const [input, setInput] = useState('')
  return (
    <div className="ws-shell">
      <div className="ws-modebar">
        <ModeSwitch />
      </div>
      <div className="ws-body">{mode === 'files' ? <FilesSearch input={input} setInput={setInput} /> : <ResearchWorkspace info={info} input={input} setInput={setInput} />}</div>
    </div>
  )
}

function ResearchWorkspace({ info, input, setInput }: { info: BackendInfo | null; input: string; setInput: (v: string) => void }) {
  const [submitted, setSubmitted] = useState<string | null>(null)
  const [response, setResponse] = useState<SearchResponse | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [generatedResult, setGeneratedResult] = useState<GroundedAnswer | null>(null)
  const [focusPage, setFocusPage] = useState<number | undefined>(undefined)
  const [ans, setAns] = useState<{ loading: boolean; data: Answer | null }>({ loading: false, data: null })
  const request = useRef(0)
  const listRef = useRef<HTMLUListElement>(null)
  const layout = usePreviewLayout()
  const docked = useRef(true)
  useEffect(() => {
    docked.current = layout.docked
  }, [layout.docked])

  const run = async (raw: string) => {
    const q = raw.trim()
    if (!q) return
    const id = ++request.current
    const apply = () => {
      recordSearch(q)
      setSubmitted(q)
      setResponse(null)
      setSelectedId(null)
    }
    if (submitted === null) await withTransition(apply)
    else apply()
    // The answer is slower than search: fetch both, show results as soon as they arrive.
    setAns({ loading: true, data: null })
    void answer(q).then((a) => {
      if (id === request.current) setAns({ loading: false, data: a.status === 'ok' ? a.answer : null })
    })
    const r = await search(q)
    if (id !== request.current) return // a newer search replaced this one
    setResponse(r)
    // Docked, the best match opens beside the list; in a narrow window the preview waits to be asked for.
    if (r.status === 'ok' && r.results[0] && docked.current) setSelectedId(r.results[0].documentId)
  }

  const goHome = () =>
    withTransition(() => {
      request.current++
      setSubmitted(null)
      setResponse(null)
      setSelectedId(null)
    })

  // Focus goes to the list before the pane goes, so it never falls to BODY.
  const closePane = () => {
    listRef.current?.focus()
    setSelectedId(null)
  }

  const results = response?.status === 'ok' ? response.results : []
  const selected = results.find((r) => r.documentId === selectedId) ?? null

  useEffect(() => {
    if (!selected) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target instanceof HTMLInputElement)) closePane()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [selected])

  if (submitted === null) {
    return <SearchHome input={input} setInput={setInput} run={run} />
  }
  const { headline, note } = outcome(submitted, response, info)

  return (
    <div
      ref={layout.ref}
      className={`ws-results ws-research ${selected ? 'has-preview' : ''} ${layout.docked ? '' : 'is-overlay'}`}
      style={{ '--preview-w': `${layout.width}px` } as React.CSSProperties}
    >
      <div className="ws-list-pane">
        <header className="ws-band">
          {!response && <Progress label="Searching" />}
          <IconButton className="ws-back" label="Back to search home" onClick={goHome}>
            <ArrowLeft />
          </IconButton>
          <h1 className="ws-headline" title={headline}>
            {headline}
          </h1>
          {response?.status === 'ok' && results.length > 0 && <p className="fs-took">{response.tookMs} ms</p>}
        </header>
        <div role="status" className="sr-only">
          {headline}
        </div>
        <div className="ws-field">
          <SearchField size="docked" value={input} onChange={setInput} onSubmit={run} autoFocus onArrowDownOut={() => listRef.current?.focus()} />
        </div>
        <div className="ws-list-scroll">
          <ResultsBody
            response={response}
            note={note}
            selectedId={selectedId}
            onSelect={(id) => {
              setFocusPage(undefined)
              setSelectedId(id)
            }}
            listRef={listRef}
            answerPanel={
              <AnswerPanel
                answer={ans.data}
                loading={ans.loading}
                generatedResult={generatedResult}
                generated={
                  <GeneratedAnswer
                    query={submitted}
                    onDone={setGeneratedResult}
                    onCite={(c) => {
                      setSelectedId(c.documentId)
                      setFocusPage(c.page)
                    }}
                  />
                }
                onCite={(c) => {
                  setSelectedId(c.documentId)
                  setFocusPage(c.page)
                }}
                onConcept={(label) => {
                  setInput(label)
                  void run(label)
                }}
              />
            }
          />
        </div>
      </div>
      {selected && layout.docked && <div className="ws-resize" {...layout.handle} />}
      {selected && <PreviewPanel result={selected} initialPage={focusPage} onClose={closePane} />}
    </div>
  )
}

function SearchHome({ input, setInput, run }: { input: string; setInput: (v: string) => void; run: (q: string) => void }) {
  const history = useHistory()
  const folders = useFolders()
  const now = useNow()
  return (
    <div className="ws-home">
      <div className="ws-col">
        <header className="ws-band">
          <h1 className="ws-headline is-display">What do you remember?</h1>
          <p className="ws-band-note">
            {folders.length
              ? 'Describe a file the way you would to a friend: a topic, a phrase, what it looked like.'
              : 'Add a folder first. DeadDrop only searches what you choose to index.'}
          </p>
        </header>
        <div className="ws-field">
          <SearchField size="hero" value={input} onChange={setInput} onSubmit={run} autoFocus />
        </div>

        {history.length > 0 && (
          <section className="ws-block" aria-label="Recent searches">
            <SectionLabel
              action={
                <Button variant="ghost" size="sm" onClick={() => void clearHistory().catch(() => {})}>
                  Clear
                </Button>
              }
            >
              Recent searches
            </SectionLabel>
            <ul className="ws-list">
              {history.slice(0, 5).map((h) => (
                <li key={h.query} className="ws-item">
                  <button
                    className="ws-item-main"
                    onClick={() => {
                      setInput(h.query)
                      run(h.query)
                    }}
                  >
                    <History size={15} strokeWidth={1.75} aria-hidden="true" />
                    <span className="ws-item-text">{h.query}</span>
                    <span className="mono ws-item-meta">{formatRelative(h.at, now)}</span>
                  </button>
                  <IconButton className="ws-item-remove" label={`Remove “${h.query}” from history`} onClick={() => void forgetSearch(h.query).catch(() => {})}>
                    <X />
                  </IconButton>
                </li>
              ))}
            </ul>
          </section>
        )}

        {folders.length === 0 ? (
          <section className="fs-note ws-block">
            <h2>Nothing is indexed yet</h2>
            <p>Choose a folder and DeadDrop reads what is inside, on this computer only. Nothing is uploaded.</p>
            <Button variant="primary" icon={<FolderPlus />} onClick={addFolderFlow}>
              Add folder
            </Button>
          </section>
        ) : (
          <section className="ws-block" aria-label="Folders">
            <SectionLabel
              action={
                <Button variant="ghost" size="sm" icon={<FolderPlus />} onClick={addFolderFlow}>
                  Add folder
                </Button>
              }
            >
              Folders
            </SectionLabel>
            <ul className="ws-list">
              {folders.map((f) => (
                <li key={f.path} className="ws-item ws-folder">
                  <div className="ws-item-main">
                    <FolderOpen size={15} strokeWidth={1.75} aria-hidden="true" />
                    <span className="ws-folder-name">{splitPath(f.path).name || f.path}</span>
                    <span className="mono ws-folder-path" title={f.path}>
                      <bdi dir="ltr">{f.path}</bdi>
                    </span>
                    {f.lastScanAt == null ? (
                      <span className="mono ws-folder-state">scanning</span>
                    ) : (
                      <span className="mono ws-item-meta">{formatCount(f.files)} files</span>
                    )}
                  </div>
                  <IconButton className="ws-item-remove" label={`Remove ${f.path} from the library`} onClick={() => removeFolder(f.path)}>
                    <X />
                  </IconButton>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}

/** What happened, for the headline, and what to say about it when there is nothing to list. */
function outcome(query: string, response: SearchResponse | null, info: BackendInfo | null): { headline: string; note?: React.ReactNode } {
  if (!response) return { headline: 'Searching…' }
  if (response.status === 'unavailable') {
    const copy = {
      browser: {
        title: 'Search runs in the desktop app',
        body: 'This is the browser preview of the interface. The index and the search engine live in the Rust core, which only runs inside the DeadDrop window.',
      },
      engine_not_built: {
        title: 'The search engine is not built yet',
        body: `Semantic and keyword search arrive in phases 5 and 6${info?.version ? ` (this is v${info.version})` : ''}. “${query}” was saved to your recent searches.`,
      },
      no_index: { title: 'Nothing is indexed yet', body: 'Add a folder and let it finish indexing, then search again.' },
    }[response.reason]
    return { headline: copy.title, note: <p>{copy.body}</p> }
  }
  if (response.status === 'error') return { headline: 'Search failed', note: <p className="mono selectable">{response.message}</p> }
  const n = response.results.length
  if (n === 0) return { headline: `No files match “${query}”`, note: <p>Try describing the topic differently, or search for a phrase you remember from inside the file.</p> }
  return { headline: n === 1 ? 'One file' : `${n} files` }
}

function ResultsBody({
  response,
  note,
  selectedId,
  onSelect,
  listRef,
  answerPanel,
}: {
  response: SearchResponse | null
  note?: React.ReactNode
  selectedId: string | null
  onSelect: (id: string) => void
  listRef: React.RefObject<HTMLUListElement | null>
  answerPanel?: React.ReactNode
}) {
  if (!response) return <Skeleton />
  if (note || response.status !== 'ok') return <div className="fs-note">{note}</div>
  return (
    <>
      {answerPanel}
      <ResultsSection results={response.results} selectedId={selectedId} onSelect={onSelect} listRef={listRef} />
    </>
  )
}

export function ResultsSection({
  results,
  selectedId,
  onSelect,
  listRef,
}: {
  results: SearchResult[]
  selectedId: string | null
  onSelect: (id: string) => void
  listRef?: React.RefObject<HTMLUListElement | null>
}) {
  const allWeak = results.every((r) => r.confidence === 'weak')
  return (
    <>
      <div className="fs-head ws-files">
        <span className="fs-mark" aria-hidden="true">
          {allWeak && '○'}
        </span>
        <h2 className="fs-head-name">Files</h2>
      </div>
      {allWeak && <p className="ws-weak">Only weak matches. These share a few words with your search but may not be what you meant.</p>}
      <ResultsList results={results} selectedId={selectedId} onSelect={onSelect} onOpen={() => {}} listRef={listRef} />
    </>
  )
}
