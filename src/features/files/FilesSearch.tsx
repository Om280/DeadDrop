import { ArrowUpRight, Check, Copy, FolderOpen, FolderPlus, Search, X } from 'lucide-react'
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { findPictures, isDesktop, searchFiles, searchFilesByMeaning } from '../../backend'
import type { FileFamily, FileFilter, FileResult, FileSearchResponse } from '../../backend/types'
import { FileTypeLabel } from '../../components/editorial'
import { Button, Kbd, Progress } from '../../components/ui'
import { formatBytes, formatCount, formatDate, splitPath } from '../../lib/format'
import { useNow } from '../../lib/useNow'
import { DUR, enter, glide, leave, useLeave, type Box } from '../../styles/motion'
import { useFolders } from '../library/folders'
import { addFolderFlow } from '../library/useAddFolder'
import { Highlighted } from '../search/Results'
import { FOCUS_SEARCH_EVENT } from '../search/SearchField'
import { usePreviewLayout } from '../search/usePreviewLayout'
import { FileDetail } from './FileDetail'
import { Reader, type Origin } from './Reader'
import { combine, type Lead, copyPath, DATE_PRESETS, dateFilter, FAMILY_NAME, filterLabel, hasThumbnail, openBlocker, openPath, reasonLine, relativeDir, revealPath, withManual, type DatePreset } from './fileSearch'
import { Thumbnail } from './Thumbnail'
import { useCopied } from './useCopied'
import './FilesSearch.css'
import { droppedRows, useDropped } from './useDropped'

/** Typing keeps the last listed files up while the meaning search runs, for at most this long once it starts. */
const HOLD_MS = 600
/** The first of the two guess searches waits this long for the other, so they arrive as one list. */
const PAIR_MS = 300
/** How each group differs from a plain match, in words and as a mark in the margin: never by colour alone. */
const GROUP_NOTE = { recent: '', weak: 'Fewer words in common', likely: 'Alike in meaning or appearance', close: 'Alike in content or appearance' }
const GROUP_MARK = { recent: '', weak: '○', likely: '≈', close: '≈' }
const clamp = (i: number, n: number) => Math.max(0, Math.min(n - 1, i))
const tokenKey = (f: FileFilter) => `${f.kind}:${filterLabel(f).text}`
const focusVisible = (el: Element) => {
  try {
    return el.matches(':focus-visible')
  } catch {
    return true
  }
}

/** `base`: the Library's own filters (a type, a date), kept out of the filter tokens and under the user's. */
export function FilesSearch({ input, setInput, base, heading }: { input: string; setInput: (v: string) => void; base?: FileFilter[]; heading?: string }) {
  const folders = useFolders()
  const layout = usePreviewLayout()
  const uid = useId()
  const [filters, setFilters] = useState<FileFilter[]>([])
  const [literal, setLiteral] = useState<string[]>([])
  const [datePreset, setDatePreset] = useState<DatePreset | ''>('')
  const [response, setResponse] = useState<(FileSearchResponse & { query: string }) | null>(null)
  const [related, setRelated] = useState<FileResult[] | null>([]) // null: the meaning search has not answered yet
  const [pictures, setPictures] = useState<FileResult[] | null>([]) // null: the picture search has not answered yet
  const [lead, setLead] = useState<Lead>('both')
  const [limit, setLimit] = useState(100)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const fieldRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const tokensRef = useRef<HTMLUListElement>(null)
  const filtersRef = useRef<HTMLDivElement>(null)
  const listed = useRef(false)
  const pendingFocus = useRef<string | null | undefined>(undefined)

  // Live search: the previous results stay up until the next response lands; a per-run flag drops stale ones.
  useEffect(() => {
    let stale = false // set by cleanup: any newer query or unmount invalidates this run
    const sent = base ? [...base.filter((b) => !filters.some((f) => f.kind === b.kind)), ...filters] : filters
    const params = { query: input, filters: sent, literal }
    const timer = setTimeout(async () => {
      const r = await searchFiles(base ? { ...params, limit } : params) // the Library lists more than a search shows
      if (stale) return
      const show = (more: FileResult[] | null) => {
        setResponse({ ...r, query: input })
        setRelated(more)
        setPictures(more && [])
      }
      const meaning = r.status === 'ok' && !!r.text.trim() // only filters or a quoted phrase: nothing to compare by meaning
      const hold = meaning && r.results.length === 0 && listed.current
      if (!hold) show(meaning ? null : [])
      if (!meaning) return
      await new Promise((done) => setTimeout(done, 340)) // meaning search starts ~400 ms after typing stops
      if (stale) return
      // Meaning and pictures are asked at the same moment. The first answer waits a moment for the other; after
      // that whatever comes later is added below, so nothing already listed moves.
      let rel: FileResult[] | null = null
      let pic: FileResult[] | null = null
      let first: Lead | null = null
      let pairing: ReturnType<typeof setTimeout> | undefined
      const publish = () => {
        clearTimeout(pairing)
        if (stale) return
        first ??= rel && pic ? 'both' : rel ? 'related' : pic ? 'pictures' : null
        setResponse({ ...r, query: input })
        setLead(first ?? 'both')
        setRelated(rel)
        setPictures(pic)
      }
      // While the old list is held on screen, it is given up only after HOLD_MS or when meaning answers.
      let swapped = !hold
      const arrived = () => {
        clearTimeout(pairing)
        if (stale) return
        if (first || (rel && pic)) {
          if (rel || swapped) publish()
        } else if (swapped || rel) pairing = setTimeout(publish, PAIR_MS)
        if (rel) swapped = true
      }
      const slow = hold
        ? setTimeout(() => {
            swapped = true
            publish()
          }, HOLD_MS)
        : undefined
      void findPictures(params).then((p) => {
        pic = p // names already listed are left out later; their rows still get the thumbnail
        arrived()
      })
      void searchFilesByMeaning(params).then((m) => {
        clearTimeout(slow)
        rel = m
        arrived()
      })
    }, 60)
    return () => {
      clearTimeout(timer)
      stale = true
    }
  }, [input, filters, literal, base, limit])

  // The file open in the reader, over the results.
  const [reading, setReading] = useState<{ file: FileResult; page: number; origin?: Origin } | null>(null)
  useEffect(() => {
    // Take focus on arrival, but never from a control the user is already using (the mode switch).
    if (!document.activeElement || document.activeElement === document.body) fieldRef.current?.focus()
    const focus = () => {
      setReading(null)
      requestAnimationFrame(() => {
        // after the reader has let go of the field
        fieldRef.current?.focus()
        fieldRef.current?.select()
      })
    }
    addEventListener(FOCUS_SEARCH_EVENT, focus)
    return () => removeEventListener(FOCUS_SEARCH_EVENT, focus)
  }, [])

  const ok = response?.status === 'ok' ? response : null
  const strong = useMemo(() => ok?.results.filter((f) => f.confidence === 'strong') ?? [], [ok])
  const weak = useMemo(() => ok?.results.filter((f) => f.confidence !== 'strong') ?? [], [ok])
  const likely = useMemo(() => {
    const listed = new Set([...strong, ...weak].map((f) => f.documentId))
    const unlisted = (l: FileResult[] | null) => (l ?? []).filter((f) => !listed.has(f.documentId))
    return combine(unlisted(related), unlisted(pictures), lead)
  }, [strong, weak, related, pictures, lead])
  // A similar file opened from the panel, shown until the list selection moves.
  const [viewing, setViewing] = useState<{ from: string; file: FileResult } | null>(null)
  // A file search starts clean: nothing stays open from before, and focus is never left on what is about to go.
  const { dropped, over, choose, clear } = useDropped(() => {
    setSelectedId(null)
    setViewing(null)
    setReading(null)
    fieldRef.current?.focus()
  })
  const found = useMemo(() => (dropped?.result ? droppedRows(dropped.result) : null), [dropped])
  const close = useMemo(() => (found ? combine(found.files, found.pictures, 'both') : []), [found])
  const items = useMemo(() => (dropped ? close : [...strong, ...weak, ...likely]), [dropped, close, strong, weak, likely])
  // With nothing else listed, "no match" waits for the pictures, however long the model takes to start.
  const picturesPending = pictures === null && related !== null
  const index = items.findIndex((f) => f.documentId === selectedId)
  const current = items[index] ?? null
  const selected = viewing && viewing.from === current?.documentId ? viewing.file : current

  useEffect(() => {
    listed.current = items.length > 0
  }, [items])
  useEffect(() => {
    if (selectedId) document.getElementById(`file-${selectedId}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [selectedId])

  /** Back to ordinary search, with the field ready: whatever was dropped is let go. */
  const leaveDropped = () => {
    clear()
    setSelectedId(null)
    fieldRef.current?.focus()
  }
  const onInput = (v: string) => {
    if (dropped) clear()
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
    if (e.key === 'Escape' && (selected || (!dropped && e.target === listRef.current))) {
      e.preventDefault()
      closeDetail()
    } else if (e.key === 'Escape' && dropped) {
      e.preventDefault()
      leaveDropped()
    }
  }
  const onFieldKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === 'ArrowDown' || e.key === 'Enter') && items.length && !e.nativeEvent.isComposing) {
      e.preventDefault()
      if (response?.query !== input) return // the list still answers the previous words
      if (index < 0) setSelectedId(items[0].documentId)
      listRef.current?.focus()
    } else if (e.key === 'Escape' && !selected && input && !dropped) {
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

  // Motion only, after the change is on screen: rows and group headings that were not listed before fade in, filters slide to their
  // new places and a removed one fades out where it stood.
  const shown = useRef(new Set<string>())
  useLayoutEffect(() => {
    const els = [...(listRef.current?.querySelectorAll('.fs-head, .fs-row') ?? [])]
    const id = (e: Element) => e.id || (e.querySelector('[id]')?.id ?? '') // a heading is known by its name's id
    const added = els.filter((e) => !shown.current.has(id(e)))
    for (const kind of ['fs-head', 'fs-row']) enter(added.filter((e) => e.classList.contains(kind))) // apart: a heading takes no row's turn
    shown.current = new Set(els.map(id))
  }, [items])
  const placed = useRef(new Map<string, { node: HTMLElement; at: Box }>())
  useLayoutEffect(() => {
    const base = filtersRef.current!.getBoundingClientRect()
    const at = (n: HTMLElement) => ({ x: base.x + n.offsetLeft, y: base.y + n.offsetTop, width: n.offsetWidth, height: n.offsetHeight }) // where it is laid out, whatever is in flight
    const now = new Map([...(tokensRef.current?.querySelectorAll<HTMLElement>('[data-key]') ?? [])].map((node) => [node.dataset.key!, { node, at: at(node) }]))
    for (const [k, was] of placed.current) {
      const is = now.get(k)
      if (is) glide(is.node, was.at)
      else leave(was.node, was.at, filtersRef.current!)
    }
    placed.current = now
  }, [keySig])

  const query = response?.query.trim() ?? '' // the words the shown results answer, not the ones still being typed
  const now = useNow()
  const select = useCallback((id: string) => {
    setSelectedId(id)
    setViewing(null)
  }, [setViewing])
  const words = useMemo(() => (dropped ? [] : (ok?.text ?? '').split(/\s+/).filter((w) => w.length > 1)), [ok, dropped])
  const searching = !dropped && !!ok?.text.trim()
  const row = (f: FileResult) => (
    <FileRow
      key={f.documentId}
      file={f}
      words={words}
      dir={relativeDir(f.path, folderPaths)}
      date={formatDate(f.modifiedAt, now)}
      selected={f.documentId === selectedId}
      onSelect={select}
      // Searched by words, a picture may yet match by what it shows: its thumbnail has its room from the start,
      // so a late answer never pushes the rows below.
      picture={searching && hasThumbnail(f)}
    />
  )
  const group = (id: 'recent' | 'weak' | 'likely' | 'close', label: string, list: FileResult[]) => (
    <div key={id} role="group" aria-labelledby={`${uid}-${id}`} aria-describedby={GROUP_NOTE[id] && `${uid}-${id}-note`} className={`fs-group is-${id} ${id === 'likely' || id === 'close' ? 'is-related' : ''}`}>
      <div className="fs-head">
        <span className="fs-mark" aria-hidden="true">
          {GROUP_MARK[id]}
        </span>
        <span className="fs-head-name" id={`${uid}-${id}`}>
          {label}
        </span>
        {GROUP_NOTE[id] ? (
          <span className="fs-head-note" id={`${uid}-${id}-note`} aria-hidden="true">
            {GROUP_NOTE[id]}
          </span>
        ) : (
          <>
            <span aria-hidden="true">Folder</span>
            <span aria-hidden="true">Changed</span>
            <span aria-hidden="true">Size</span>
          </>
        )}
      </div>
      {list.map(row)}
    </div>
  )

  // One live region for the whole pane: it announces the count, an empty result or a failure, never each keystroke.
  let announce = ''
  if (response?.status === 'error') announce = 'Search failed'
  else if (ok) {
    const n = ok.results.length
    // What is already listed is named at once; only "nothing found" waits for both searches.
    if (n === 0) announce = likely.length ? 'No exact matches' : related === null || pictures === null ? '' : folders.length === 0 ? 'Nothing is indexed yet' : 'No files found'
    else announce = ok.truncated ? `Showing the first ${formatCount(n)} files` : n === 1 ? 'One file' : `${formatCount(n)} files`
    if (likely.length) announce += ` · ${likely.length === 1 ? 'One' : formatCount(likely.length)} also likely`
  }

  // The headline says what happened, in the same place and size of space every time, so the field never moves.
  let headline = announce
  let body
  let waiting = false
  const resting = (!response || !!ok) && !query && tokens.length === 0 && !base
  if (!response) {
    body = <Skeleton />
  } else if (response.status === 'unavailable') {
    headline = 'Search runs in the desktop app'
    body = (
      <div className="fs-note">
        <p>This is the browser preview of the interface. The file index lives in the Rust core, which only runs inside the DeadDrop window.</p>
      </div>
    )
  } else if (response.status === 'error') {
    body = (
      <div className="fs-note">
        <p className="mono selectable">{response.message}</p>
      </div>
    )
  } else if (folders.length === 0 && items.length === 0) {
    headline = 'Nothing is indexed yet'
    body = (
      <div className="fs-note">
        <p>Choose a folder and DeadDrop reads what is inside, on this computer only. Nothing is uploaded.</p>
        <Button variant="primary" icon={<FolderPlus />} onClick={addFolderFlow}>
          Add folder
        </Button>
      </div>
    )
  } else if (items.length === 0 && (related === null || pictures === null)) {
    waiting = true
    headline = related === null ? 'Looking for related files…' : 'Looking at pictures…'
    body = <Skeleton />
  } else if (items.length === 0) {
    const imagesOnly = response.filters.some((f) => f.kind === 'type' && f.value === 'image')
    headline = query ? `No files match “${query}”` : 'No files found'
    body = (
      <div className="fs-note">
        {query && <p>{tokens.length ? 'Try fewer words, or remove a filter.' : 'Try fewer or different words.'}</p>}
        {!query && tokens.length > 0 && <p>Remove a filter to see more files.</p>}
        {imagesOnly && <p>Images are searched by name only: DeadDrop cannot read the text inside them yet.</p>}
      </div>
    )
  } else {
    if (resting) headline = 'What are you looking for?'
    body = (
      <>
        <div
          ref={listRef}
          className={`fs-list ${query ? '' : 'is-contents'}`}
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
          {strong.length > 0 &&
            (query ? (
              <div role="presentation" className="fs-found">
                {strong.map(row)}
              </div>
            ) : (
              group('recent', heading ?? 'Recent files', strong)
            ))}
          {weak.length > 0 && group('weak', 'Weaker matches', weak)}
          {likely.length > 0 && group('likely', 'Also likely', likely)}
        </div>
        {base && ok?.truncated && limit < 1000 && ( // shortcut: the Library lists at most 1000 files; paging by offset if that is not enough
          <Button size="sm" className="fs-more" onClick={() => setLimit((n) => Math.min(1000, n + 200))}>
            Show more files
          </Button>
        )}
        {/* What the keys do while the list has focus. The keys and the detail panel are the accessible route; this is a reminder. */}
        <div className="fs-keys" aria-hidden="true">
          <span>
            <Kbd>↑ ↓</Kbd> Choose
          </span>
          <span>
            <Kbd>Enter</Kbd> Open
          </span>
          <span>
            <Kbd>Ctrl Enter</Kbd> Show in Explorer
          </span>
          <span>
            <Kbd>Ctrl C</Kbd> Copy path
          </span>
        </div>
      </>
    )
  }
  if (!response) headline = 'What are you looking for?'
  let status = announce || (picturesPending ? 'Looking at pictures…' : '')
  if (dropped) {
    // Searching with a file takes the list's place until it is left again.
    const what = dropped.names.length === 1 ? dropped.names[0] : `${dropped.names.length} files`
    waiting = !dropped.result && !dropped.error
    const unread = !!dropped.result?.sources.every((s) => s.problem)
    headline = waiting ? `Comparing ${what}…` : dropped.error ? 'Could not compare' : unread ? `Could not compare ${what}` : items.length ? `Like ${what}` : `Nothing close to ${what}`
    const skipped = dropped.result?.sources.filter((s) => s.problem).length ?? 0
    status = waiting ? headline : headline + (items.length ? ` · ${items.length === 1 ? 'One' : items.length} found` : '') + (skipped ? ` · ${skipped} not compared` : '')
    const notes = dropped.result?.sources.filter((s) => s.problem || s.indexedAs) ?? []
    body = (
      <>
        <div className="fs-dropped">
          <p>{waiting ? 'Read on this computer, compared, and not kept.' : 'Being similar does not mean one supports the other. The files you chose were not added to your library.'}</p>
          {dropped.error && <p className="mono selectable">{dropped.error}</p>}
          {notes.length > 0 && (
            <ul>
              {notes.map((s, i) => (
                <li key={i}>
                  <strong>{s.name}</strong>: {s.problem ?? `already in your library as ${s.indexedAs}`}
                </li>
              ))}
            </ul>
          )}
          <Button size="sm" onClick={leaveDropped}>
            {waiting ? 'Cancel' : 'Back to search'}
          </Button>
        </div>
        {waiting && <Skeleton />}
        {items.length > 0 && (
          <div ref={listRef} className="fs-list" role="listbox" aria-label="Similar files" tabIndex={0} aria-activedescendant={current ? `file-${current.documentId}` : undefined} onKeyDown={onListKeyDown}>
            {group('close', 'Close to what you chose', close)}
          </div>
        )}
      </>
    )
  }
  const display = resting && !dropped

  return (
    <div
      ref={layout.ref}
      className={`ws-results fs-pane ${selected ? 'has-preview' : ''} ${layout.docked ? '' : 'is-overlay'}`}
      style={{ '--preview-w': `${layout.width}px` } as React.CSSProperties}
      onKeyDown={onRootKeyDown}
    >
      {over && <DropHint />}
      <div className="ws-list-pane">
        <header className="ws-band">
          {(!response || waiting) && <Progress label={waiting ? headline.replace('…', '') : 'Searching'} />}
          <h1 key={String(display)} className={`ws-headline ${display ? 'is-display' : ''}`} title={display ? undefined : headline}>
            {headline}
          </h1>
          {display ? (
            <p className="ws-band-note">A type, a date or a folder in your words becomes a filter. Quote a phrase to match it exactly.</p>
          ) : (
            !dropped && ok && items.length > 0 && <p className="fs-took">{Math.max(1, Math.round(ok.tookMs))} ms</p>
          )}
        </header>
        <div role="status" className="sr-only">
          {status}
        </div>
        <div className="ws-field">
          <div className="sf">
            <div className="sf-box">
              <Search className="sf-icon" size={20} strokeWidth={1.5} aria-hidden="true" />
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
                  <X size={16} strokeWidth={1.5} aria-hidden="true" />
                </button>
              ) : (
                <Kbd>Ctrl K</Kbd>
              )}
            </div>
          </div>
        </div>
        <div ref={filtersRef} className={`fs-filters ${dropped ? 'is-off' : ''}`}>
          {isDesktop && (
            <Button variant="ghost" size="sm" className="fs-choose" onClick={() => void choose()}>
              Search with a file…
            </Button>
          )}
          {!base?.some((b) => b.kind === 'type') && (
          <label className="fs-select">
            <span className="sr-only">Type</span>
            <select value={typeValue} onChange={(e) => setKind('type', e.target.value ? { kind: 'type', value: e.target.value as FileFamily } : null)}>
              <option value="">Any type</option>
              {Object.entries(FAMILY_NAME).map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          )}
          {!base?.some((b) => b.kind === 'date') && (
          <label className="fs-select">
            <span className="sr-only">Date</span>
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
          )}
          <label className="fs-select">
            <span className="sr-only">Folder</span>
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
                    <span>
                      <bdi dir="ltr">{text}</bdi>
                    </span>
                    <button type="button" aria-label={`Remove filter ${text}`} onClick={() => onRemoveClick(f)}>
                      <X size={12} aria-hidden="true" />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        <div className="ws-list-scroll">{body}</div>
      </div>
      {selected && layout.docked && <div className="ws-resize" {...layout.handle} />}
      {selected && (
        <FileDetail
          onRead={(page, origin) => setReading({ file: selected, page, origin })}
          file={selected}
          query={dropped ? '' : (response?.query ?? '')}
          onClose={closeDetail}
          onView={(f) => setViewing({ from: current.documentId, file: f })}
          back={selected === current ? undefined : { name: current.name, go: () => setViewing(null) }}
        />
      )}
      {reading && <Reader key={reading.file.documentId} file={reading.file} query={query} page={reading.page} origin={reading.origin} onClose={() => setReading(null)} />}
    </div>
  )
}

/** Covers the pane while files are dragged over it. */
function DropHint() {
  const ref = useLeave<HTMLDivElement>('none', DUR.base, true)
  return (
    <div ref={ref} className="fs-drop" aria-hidden="true">
      <p>Drop to find files like these</p>
      <span>Nothing is added to your library.</span>
    </div>
  )
}

/** Drawn only while nothing is listed, and only once the wait is noticeable (CSS delay). */
export function Skeleton() {
  return (
    <div className="fs-skeleton" aria-hidden="true">
      {[62, 48, 70, 40].map((w) => (
        <div key={w}>
          <i />
          <i style={{ width: `${w}%` }} />
          <i style={{ width: `${w / 2}%` }} />
        </div>
      ))}
    </div>
  )
}

/** The searched words, marked where they occur in a name. */
function MarkedName({ name, words }: { name: string; words: string[] }) {
  const hit = words.length > 0 && new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi')
  return <span className="fs-name">{hit ? name.split(hit).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part)) : name}</span>
}

const FileRow = memo(function FileRow({
  file,
  words,
  dir,
  date,
  selected,
  onSelect,
  picture,
}: {
  file: FileResult
  words: string[]
  dir: string
  date: string
  picture: boolean
  selected: boolean
  onSelect: (id: string) => void
}) {
  const [over, setOver] = useState(false)
  // The list of guesses mixes kinds, so every row says how it was found.
  const reason = reasonLine(file)
  return (
    <div
      id={`file-${file.documentId}`}
      role="option"
      aria-selected={selected}
      className={`fs-row ${selected ? 'is-selected' : ''} ${over ? 'is-over' : ''} ${file.confidence === 'weak' ? 'is-weak' : ''}`}
      onClick={() => onSelect(file.documentId)}
      onPointerEnter={() => setOver(true)}
      onPointerLeave={() => setOver(false)}
    >
      <span className="fs-type" aria-hidden="true">
        <FileTypeLabel ext={file.ext} />
      </span>
      <MarkedName name={file.name} words={words} />
      <span className="fs-path mono" title={file.path}>
        <bdi dir="ltr">{dir}</bdi>
      </span>
      <span className="fs-meta mono">
        <span>{date}</span> <span>{formatBytes(file.sizeBytes)}</span>
      </span>
      {reason && (
        <span className="fs-reason">
          {reason.split(' · ').map((r) => (
            <span key={r}>{r}</span>
          ))}
        </span>
      )}
      {(picture || file.reasons.includes('visual')) && <Thumbnail uid={file.uid} version={file.modifiedAt} />}
      {file.snippet && (
        <p className={`fs-snippet ${file.family === 'code' || file.family === 'data' || file.snippet.source === 'ocr' ? 'is-plain' : ''} ${file.snippet.source === 'ocr' ? 'is-ocr' : ''}`}>
          <Highlighted passage={file.snippet} />
        </p>
      )}
      {over && <RowActions path={file.path} />}
    </div>
  )
})

/** Pointer shortcuts for what Enter, Ctrl+Enter and Ctrl+C do: not in the tab order, and pressing one leaves focus and selection alone. */
function RowActions({ path }: { path: string }) {
  const blocker = openBlocker(path)
  const [copied, copy] = useCopied(path)
  return (
    <span className="fs-acts" aria-hidden="true" onMouseDown={(e) => e.preventDefault()} onClick={(e) => e.stopPropagation()}>
      <button type="button" tabIndex={-1} title={blocker ?? 'Open (Enter)'} disabled={!!blocker} onClick={() => void openPath(path)}>
        <ArrowUpRight />
      </button>
      <button type="button" tabIndex={-1} title="Show in Explorer (Ctrl Enter)" disabled={!isDesktop} onClick={() => void revealPath(path)}>
        <FolderOpen />
      </button>
      <button type="button" tabIndex={-1} title="Copy path (Ctrl C)" onClick={() => void copy()}>
        {copied ? <Check /> : <Copy />}
      </button>
    </span>
  )
}
