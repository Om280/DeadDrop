import { FolderPlus, Search, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { searchFiles, searchFilesByMeaning } from '../../backend'
import type { FileFamily, FileFilter, FileResult, FileSearchResponse } from '../../backend/types'
import { EmptyState } from '../../components/EmptyState'
import { FileTypeLabel } from '../../components/editorial'
import { Button, Kbd, Progress } from '../../components/ui'
import { formatBytes, formatCount, formatDate, splitPath } from '../../lib/format'
import { useNow } from '../../lib/useNow'
import { useFolders } from '../library/folders'
import { addFolderFlow } from '../library/useAddFolder'
import { Highlighted } from '../search/Results'
import { FOCUS_SEARCH_EVENT } from '../search/SearchField'
import { usePreviewLayout } from '../search/usePreviewLayout'
import { FileDetail } from './FileDetail'
import { copyPath, DATE_PRESETS, dateFilter, FAMILY_NAME, filterLabel, openPath, reasonLine, relativeDir, revealPath, withManual, type DatePreset } from './fileSearch'
import './FilesSearch.css'

/** Typing keeps the last listed files up while the meaning search runs, for at most this long once it starts. */
const HOLD_MS = 600
const clamp = (i: number, n: number) => Math.max(0, Math.min(n - 1, i))
const tokenKey = (f: FileFilter) => `${f.kind}:${filterLabel(f).text}`
const focusVisible = (el: Element) => {
  try {
    return el.matches(':focus-visible')
  } catch {
    return true
  }
}

export function FilesSearch({ input, setInput }: { input: string; setInput: (v: string) => void }) {
  const folders = useFolders()
  const layout = usePreviewLayout()
  const uid = useId()
  const [filters, setFilters] = useState<FileFilter[]>([])
  const [literal, setLiteral] = useState<string[]>([])
  const [datePreset, setDatePreset] = useState<DatePreset | ''>('')
  const [response, setResponse] = useState<(FileSearchResponse & { query: string }) | null>(null)
  const [related, setRelated] = useState<FileResult[] | null>([]) // null: the meaning search has not answered yet
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const fieldRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const tokensRef = useRef<HTMLUListElement>(null)
  const listed = useRef(false)
  const pendingFocus = useRef<string | null | undefined>(undefined)

  // Live search: the previous results stay up until the next response lands; a per-run flag drops stale ones.
  useEffect(() => {
    let stale = false // set by cleanup: any newer query or unmount invalidates this run
    const params = { query: input, filters, literal }
    const timer = setTimeout(async () => {
      const r = await searchFiles(params)
      if (stale) return
      const show = (more: FileResult[] | null) => {
        setResponse({ ...r, query: input })
        setRelated(more)
      }
      const meaning = r.status === 'ok' && !!r.text.trim() // only filters or a quoted phrase: nothing to compare by meaning
      const hold = meaning && r.results.length === 0 && listed.current
      if (!hold) show(meaning ? null : [])
      if (!meaning) return
      await new Promise((done) => setTimeout(done, 340)) // meaning search starts ~400 ms after typing stops
      if (stale) return
      const slow = hold ? setTimeout(() => !stale && show(null), HOLD_MS) : undefined
      const more = await searchFilesByMeaning(params)
      clearTimeout(slow)
      if (stale) return
      const seen = new Set(r.results.map((f) => f.documentId))
      show(more.filter((f) => !seen.has(f.documentId)))
    }, 60)
    return () => {
      clearTimeout(timer)
      stale = true
    }
  }, [input, filters, literal])

  useEffect(() => {
    // Take focus on arrival, but never from a control the user is already using (the mode switch).
    if (!document.activeElement || document.activeElement === document.body) fieldRef.current?.focus()
    const focus = () => {
      fieldRef.current?.focus()
      fieldRef.current?.select()
    }
    addEventListener(FOCUS_SEARCH_EVENT, focus)
    return () => removeEventListener(FOCUS_SEARCH_EVENT, focus)
  }, [])

  const ok = response?.status === 'ok' ? response : null
  const strong = useMemo(() => ok?.results.filter((f) => f.confidence === 'strong') ?? [], [ok])
  const weak = useMemo(() => ok?.results.filter((f) => f.confidence !== 'strong') ?? [], [ok])
  const items = useMemo(() => [...strong, ...weak, ...(related ?? [])], [strong, weak, related])
  const index = items.findIndex((f) => f.documentId === selectedId)
  const current = items[index] ?? null
  // A similar file opened from the panel, shown until the list selection moves.
  const [viewing, setViewing] = useState<{ from: string; file: FileResult } | null>(null)
  const selected = viewing && viewing.from === current?.documentId ? viewing.file : current

  useEffect(() => {
    listed.current = items.length > 0
  }, [items])
  useEffect(() => {
    if (selectedId) document.getElementById(`file-${selectedId}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [selectedId])

  const onInput = (v: string) => {
    pendingFocus.current = undefined // typing cancels a focus move still waiting on a removed filter
    setInput(v)
    if (!v.trim()) setLiteral([]) // dismissed wordings only apply to the query they came from
  }

  // Active tokens: what the core parsed (unless overridden or dismissed) plus what the user set.
  const manualKinds = new Set(filters.map((f) => f.kind))
  const tokens = [...(ok?.filters ?? []).filter((f) => f.source && !manualKinds.has(f.kind) && !literal.includes(f.source)), ...filters]
  const keys = tokens.map(tokenKey)
  const removeToken = (f: FileFilter) => {
    if (f.source) setLiteral((l) => (l.includes(f.source!) ? l : [...l, f.source!]))
    else {
      setFilters((fs) => withManual(fs, f.kind, null))
      if (f.kind === 'date') setDatePreset('')
    }
  }
  const setKind = (kind: FileFilter['kind'], next: FileFilter | null) => {
    if (next) setFilters((fs) => withManual(fs, kind, next))
    else tokens.filter((f) => f.kind === kind).forEach(removeToken)
  }
  const onRemoveClick = (f: FileFilter) => {
    const i = keys.indexOf(tokenKey(f))
    pendingFocus.current = keys[i + 1] ?? keys[i - 1] ?? null // neighbouring token, else the field
    removeToken(f)
  }
  const keySig = keys.join('|')
  useEffect(() => {
    const want = pendingFocus.current
    if (want === undefined) return
    pendingFocus.current = undefined
    const el = want === null ? null : [...(tokensRef.current?.querySelectorAll<HTMLElement>('[data-key]') ?? [])].find((e) => e.dataset.key === want)?.querySelector('button')
    ;(el ?? fieldRef.current)?.focus()
  }, [keySig])

  const tok = (k: FileFilter['kind']) => tokens.find((f) => f.kind === k)
  const typeTok = tok('type')
  const folderTok = tok('folder')
  const dateTok = tok('date')
  const typeValue = typeTok?.kind === 'type' ? typeTok.value : ''
  const folderValue = folderTok?.kind === 'folder' ? folderTok.value : ''
  const dateValue = !dateTok ? '' : dateTok.source ? 'parsed' : datePreset
  const folderPaths = folders.map((f) => f.path)
  const folderOptions = folderValue && !folderPaths.includes(folderValue) ? [folderValue, ...folderPaths] : folderPaths

  const closeDetail = () => {
    setSelectedId(null)
    setViewing(null)
    fieldRef.current?.focus()
  }
  const onRootKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && (selected || e.target === listRef.current)) {
      e.preventDefault()
      closeDetail()
    }
  }
  const onFieldKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === 'ArrowDown' || e.key === 'Enter') && items.length && !e.nativeEvent.isComposing) {
      e.preventDefault()
      if (response?.query !== input) return // the list still answers the previous words
      if (index < 0) setSelectedId(items[0].documentId)
      listRef.current?.focus()
    } else if (e.key === 'Escape' && !selected && input) {
      e.preventDefault()
      onInput('')
    }
  }
  const onListKeyDown = (e: KeyboardEvent) => {
    const pick = (i: number) => {
      e.preventDefault()
      if (!items.length) return
      setSelectedId(items[clamp(i, items.length)].documentId)
      setViewing(null)
    }
    if (e.key === 'ArrowDown') pick(index + 1)
    else if (e.key === 'ArrowUp') pick(index - 1)
    else if (e.key === 'Home') pick(0)
    else if (e.key === 'End') pick(items.length - 1)
    else if (e.key === 'Enter' && current) {
      e.preventDefault()
      void (e.ctrlKey ? revealPath(current.path) : openPath(current.path))
    } else if (e.key.toLowerCase() === 'c' && (e.ctrlKey || e.metaKey) && current && !getSelection()?.toString()) {
      e.preventDefault()
      void copyPath(current.path)
    }
  }

  const query = response?.query.trim() ?? '' // the words the shown results answer, not the ones still being typed
  const now = useNow()
  const row = (f: FileResult) => <FileRow key={f.documentId} file={f} dir={relativeDir(f.path, folderPaths)} now={now} selected={f.documentId === selectedId} onSelect={() => (setSelectedId(f.documentId), setViewing(null))} />
  const group = (id: string, label: string, list: FileResult[]) => (
    <div key={id} role="group" aria-labelledby={`${uid}-${id}`}>
      <div className="fs-head label" id={`${uid}-${id}`}>
        {label}
      </div>
      {list.map(row)}
    </div>
  )

  // One live region for the whole pane: it announces the count, an empty result or a failure, never each keystroke.
  let announce = ''
  if (response?.status === 'error') announce = 'Search failed'
  else if (ok) {
    const n = ok.results.length
    if (n === 0) announce = related === null ? '' : related.length ? 'No exact matches' : folders.length === 0 ? 'Nothing is indexed yet' : 'No files found'
    else announce = ok.truncated ? `Showing the first ${formatCount(n)} files` : `${formatCount(n)} ${n === 1 ? 'file' : 'files'}`
    if (related?.length) announce += ` · ${related.length} related by meaning`
  }
  const showCount = !!ok && items.length > 0

  let body
  if (!response) {
    body = (
      <div className="ws-status">
        <Progress label="Searching" />
        <span className="mono">Searching…</span>
      </div>
    )
  } else if (response.status === 'unavailable') {
    body = (
      <div className="ws-state">
        <EmptyState title="Search runs in the desktop app">
          <p>This is the browser preview of the interface. The file index lives in the Rust core, which only runs inside the DeadDrop window.</p>
        </EmptyState>
      </div>
    )
  } else if (response.status === 'error') {
    body = (
      <div className="ws-state">
        <EmptyState title="Search failed">
          <p className="mono selectable">{response.message}</p>
        </EmptyState>
      </div>
    )
  } else if (folders.length === 0 && items.length === 0) {
    body = (
      <div className="ws-state">
        <EmptyState
          title="Nothing is indexed yet"
          actions={
            <Button variant="primary" icon={<FolderPlus />} onClick={addFolderFlow}>
              Add folder
            </Button>
          }
        >
          <p>Choose a folder and DeadDrop reads what is inside, on this computer only. Nothing is uploaded.</p>
        </EmptyState>
      </div>
    )
  } else if (items.length === 0 && related === null) {
    body = (
      <div className="ws-status">
        <Progress label="Looking for related files" />
        <span>Looking for related files…</span>
      </div>
    )
  } else if (items.length === 0) {
    const imagesOnly = response.filters.some((f) => f.kind === 'type' && f.value === 'image')
    body = (
      <div className="ws-state">
        <EmptyState title={query ? `No files match “${query}”` : 'No files found'}>
          {query && <p>{tokens.length ? 'Try fewer words, or remove a filter.' : 'Try fewer or different words.'}</p>}
          {!query && tokens.length > 0 && <p>Remove a filter to see more files.</p>}
          {imagesOnly && <p>Images are searched by name only: DeadDrop cannot read the text inside them yet.</p>}
        </EmptyState>
      </div>
    )
  } else {
    body = (
      <div
        ref={listRef}
        className="fs-list"
        role="listbox"
        aria-label="Files"
        tabIndex={0}
        aria-activedescendant={current ? `file-${current.documentId}` : undefined}
        onKeyDown={onListKeyDown}
        onFocus={(e) => {
          // Tabbing in selects the first file when the detail docks beside the list; a mouse press or a narrow
          // window (where selecting opens an overlay) waits for an arrow key, Enter or a click.
          if (e.target === e.currentTarget && index < 0 && items[0] && layout.docked && focusVisible(e.currentTarget)) setSelectedId(items[0].documentId)
        }}
      >
        {query ? strong.map(row) : strong.length > 0 && group('recent', 'Recent files', strong)}
        {weak.length > 0 && group('weak', 'Weaker matches', weak)}
        {!!related?.length && group('related', 'Related by meaning', related)}
      </div>
    )
  }

  return (
    <div
      ref={layout.ref}
      className={`ws-results fs-pane ${selected ? 'has-preview' : ''} ${layout.docked ? '' : 'is-overlay'}`}
      style={{ '--preview-w': `${layout.width}px` } as React.CSSProperties}
      onKeyDown={onRootKeyDown}
    >
      <div className="ws-list-pane">
        <div className="ws-docked">
          <div className="sf sf-docked">
            <div className="sf-box">
              <Search className="sf-icon" size={16} strokeWidth={1.75} aria-hidden="true" />
              <input
                ref={fieldRef}
                className="sf-input"
                value={input}
                onChange={(e) => onInput(e.target.value)}
                onKeyDown={onFieldKeyDown}
                placeholder="Search by name, type, date or words inside…"
                aria-label="Search your files"
                spellCheck={false}
                autoComplete="off"
              />
              {input ? (
                <button
                  type="button"
                  className="sf-clear"
                  aria-label="Clear search"
                  onClick={() => {
                    onInput('')
                    fieldRef.current?.focus()
                  }}
                >
                  <X size={14} strokeWidth={2} aria-hidden="true" />
                </button>
              ) : (
                <Kbd>Ctrl K</Kbd>
              )}
            </div>
          </div>
        </div>
        <div className="fs-filters">
          <label className="fs-select">
            <span>Type</span>
            <select value={typeValue} onChange={(e) => setKind('type', e.target.value ? { kind: 'type', value: e.target.value as FileFamily } : null)}>
              <option value="">Any</option>
              {Object.entries(FAMILY_NAME).map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="fs-select">
            <span>Date</span>
            <select
              value={dateValue}
              onChange={(e) => {
                const p = e.target.value as DatePreset | 'parsed' | ''
                if (p === 'parsed') return
                setDatePreset(p)
                setKind('date', p ? dateFilter(p) : null)
              }}
            >
              <option value="">Any time</option>
              {dateTok?.source && <option value="parsed">{dateTok.source}</option>}
              {DATE_PRESETS.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="fs-select">
            <span>Folder</span>
            <select value={folderValue} onChange={(e) => setKind('folder', e.target.value ? { kind: 'folder', value: e.target.value } : null)}>
              <option value="">All folders</option>
              {folderOptions.map((p) => (
                <option key={p} value={p} title={p}>
                  {splitPath(p).name || p}
                </option>
              ))}
            </select>
          </label>
          {tokens.length > 0 && (
            <ul ref={tokensRef} className="fs-tokens" aria-label="Active filters">
              {tokens.map((f, i) => {
                const { text, title } = filterLabel(f)
                return (
                  <li key={keys[i]} data-key={keys[i]} className="fs-token" title={title}>
                    <span>{text}</span>
                    <button type="button" aria-label={`Remove filter ${text}`} onClick={() => onRemoveClick(f)}>
                      <X size={12} aria-hidden="true" />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        <div className="ws-list-scroll">
          <div role="status" className={`ws-summary fs-count ${showCount ? '' : 'sr-only'}`}>
            {announce}
          </div>
          {body}
        </div>
      </div>
      {selected && layout.docked && <div className="ws-resize" {...layout.handle} />}
      {selected && (
        <FileDetail
          file={selected}
          onClose={closeDetail}
          onView={(f) => setViewing({ from: current.documentId, file: f })}
          back={selected === current ? undefined : { name: current.name, go: () => setViewing(null) }}
        />
      )}
    </div>
  )
}

function FileRow({ file, dir, selected, now, onSelect }: { file: FileResult; dir: string; selected: boolean; now: number; onSelect: () => void }) {
  // Found by meaning alone: the group heading already says so.
  const reason = file.reasons.length === 1 && file.reasons[0] === 'semantic' ? '' : reasonLine(file)
  return (
    <div id={`file-${file.documentId}`} role="option" aria-selected={selected} className={`fs-row ${selected ? 'is-selected' : ''} ${file.confidence === 'weak' ? 'is-weak' : ''}`} onClick={onSelect}>
      <span className="fs-type" aria-hidden="true">
        <FileTypeLabel ext={file.ext} />
      </span>
      <div className="fs-body">
        <div className="fs-title">
          <span className="fs-name">{file.name}</span>
          <span className="fs-meta mono">
            {formatDate(file.modifiedAt, now)} · {formatBytes(file.sizeBytes)}
          </span>
        </div>
        <div className="fs-sub">
          <span className="fs-path mono" title={file.path}>
            {dir}
          </span>
          {reason && <span className="fs-reason">{reason}</span>}
        </div>
        {file.snippet && (
          <p className="fs-snippet">
            <Highlighted passage={file.snippet} />
          </p>
        )}
      </div>
    </div>
  )
}
