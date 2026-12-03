import { ArrowLeft, ArrowUpRight, Minus, Plus } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { findRegions, readerLayout, readerPage, readerText } from '../../backend'
import type { FileResult, RegionPage, SourceImage } from '../../backend/types'
import { Button, IconButton } from '../../components/ui'
import { DUR, glide, useLeave, type Box } from '../../styles/motion'
import { canRead, hasThumbnail, openBlocker, openPath } from './fileSearch'
import { Picture } from './SourcePreview'
import './Reader.css'

/** Where the reader was opened from: the picture on screen there grows into the page. */
export interface Origin {
  box: Box
  src: string
}

const ZOOMS = [0.75, 1, 1.25, 1.5, 2]
/** Pages drawn ahead of and behind the one being read; those further than KEEP are dropped to save memory. */
const NEAR = [0, 1, -1, 2]
const KEEP = 4

type Drawn = { image: SourceImage | null; side: number }

/** A file read inside the app, over the results, which stay as they were underneath. */
export function Reader({ file, query, page: first, origin, onClose }: { file: FileResult; query: string; page: number; origin?: Origin; onClose: () => void }) {
  const kind = file.ext === 'pdf' ? 'pdf' : hasThumbnail(file) ? 'image' : canRead(file) ? 'text' : 'none'
  const root = useLeave<HTMLDivElement>('scale(0.94)', DUR.slow, true)
  const scroll = useRef<HTMLDivElement>(null)
  const [from] = useState(() => document.activeElement as HTMLElement | null)
  const [sizes, setSizes] = useState<[number, number][] | null>(kind === 'image' ? [[origin?.box.width ?? 4, origin?.box.height ?? 3]] : null)
  const [failed, setFailed] = useState('')
  const [text, setText] = useState<{ text: string; truncated: boolean } | null>(null)
  const [drawn, setDrawn] = useState<ReadonlyMap<number, Drawn>>(new Map())
  const [regions, setRegions] = useState<RegionPage[]>([])
  const [current, setCurrent] = useState(kind === 'pdf' ? first : 1)
  const [draft, setDraft] = useState<string | null>(null) // what is being typed into the page box
  const [zoom, setZoom] = useState(1)
  const reading = useRef(current)
  const busy = useRef(false)
  const [round, setRound] = useState(0)
  const side = Math.min(2600, Math.round(1250 * zoom * (globalThis.devicePixelRatio || 1)))

  useEffect(() => {
    reading.current = current
  }, [current])

  useEffect(() => {
    let gone = false
    if (kind === 'pdf') readerLayout(file.uid).then((r) => !gone && setSizes(r.pages), (e: Error) => !gone && setFailed(e.message))
    if (kind === 'text') readerText(file.uid).then((r) => !gone && setText(r), (e: Error) => !gone && setFailed(e.message))
    if (kind === 'pdf' || kind === 'image') findRegions(file.uid, query).then((r) => !gone && setRegions(r), () => {})
    return () => {
      gone = true
    }
  }, [kind, file.uid, query])

  // One page is asked for at a time, the one being read first: turning quickly never queues work in the core.
  useEffect(() => {
    if (!sizes || busy.current) return
    const next = NEAR.map((d) => current + d).find((p) => p >= 1 && p <= sizes.length && drawn.get(p)?.side !== side)
    if (!next) return
    busy.current = true
    const keep = (image: SourceImage | null) =>
      setDrawn((had) => new Map([...had].filter(([p]) => Math.abs(p - reading.current) <= KEEP)).set(next, { image: image ?? had.get(next)?.image ?? null, side }))
    readerPage(file.uid, next, side)
      .then(keep, () => keep(null))
      .finally(() => {
        busy.current = false
        setRound((n) => n + 1)
      })
  }, [sizes, current, drawn, side, round, file.uid])

  const pageEl = (p: number) => scroll.current?.querySelector<HTMLElement>(`[data-page="${p}"]`)
  const goTo = (p: number) => {
    const el = pageEl(p)
    if (el && scroll.current) scroll.current.scrollTop = el.offsetTop - 16
    setCurrent(p)
  }

  // The reader takes the pane: what is under it is out of reach until it closes, and focus goes back where it was.
  useLayoutEffect(() => {
    const el = root.current!
    const under = [...el.parentElement!.children].filter((c): c is HTMLElement => c !== el && c instanceof HTMLElement && !('leaving' in c.dataset))
    under.forEach((c) => (c.inert = true))
    scroll.current?.focus({ preventScroll: true })
    const page = pageEl(reading.current)
    if (origin && page) {
      const at = el.getBoundingClientRect()
      el.style.transformOrigin = `${origin.box.x + origin.box.width / 2 - at.x}px ${origin.box.y + origin.box.height / 2 - at.y}px`
      glide(page, origin.box, DUR.slow)
    }
    return () => {
      under.forEach((c) => (c.inert = false))
      queueMicrotask(() => !el.isConnected && from?.isConnected && from.focus({ preventScroll: true }))
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once, as it opens

  // Once the other pages have their places, and after a zoom, stay on the page being read.
  useLayoutEffect(() => {
    if (sizes) goTo(Math.min(reading.current, sizes.length))
  }, [sizes?.length, zoom]) // eslint-disable-line react-hooks/exhaustive-deps

  const onScroll = () => {
    const box = scroll.current!
    const mark = box.scrollTop + box.clientHeight / 3
    let at = 1
    for (const el of box.querySelectorAll<HTMLElement>('[data-page]')) {
      if (el.offsetTop > mark) break
      at = Number(el.dataset.page)
    }
    if (sizes && at !== current) setCurrent(at)
  }
  const step = (d: number) => setZoom((z) => ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, ZOOMS.indexOf(z) + d))])
  const onKeyDown = (e: React.KeyboardEvent) => {
    const typing = (e.target as HTMLElement).tagName === 'INPUT'
    if (e.key === 'Escape') onClose()
    else if (!typing && !e.ctrlKey && (e.key === '+' || e.key === '=')) step(1)
    else if (!typing && !e.ctrlKey && e.key === '-') step(-1)
    else return
    e.preventDefault()
    e.stopPropagation() // Escape here must not also clear the search underneath
  }

  const pages = sizes ? sizes.map((_, i) => i + 1) : kind === 'pdf' ? [first] : []
  const blocker = openBlocker(file.path)
  return (
    <div ref={root} className="rd" role="dialog" aria-label={`Reading ${file.name}`} onKeyDown={onKeyDown}>
      <header className="rd-bar">
        <Button variant="ghost" size="sm" icon={<ArrowLeft />} onClick={onClose}>
          Back
        </Button>
        <h2 title={file.name}>{file.name}</h2>
        {kind === 'pdf' && sizes && (
          <form
            className="rd-page-of"
            onSubmit={(e) => {
              e.preventDefault()
              const p = Math.round(Number(draft))
              if (p >= 1) goTo(Math.min(p, sizes.length))
              setDraft(null)
            }}
          >
            <label>
              Page
              <input inputMode="numeric" value={draft ?? String(current)} onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))} onBlur={() => setDraft(null)} />
            </label>
            <span>of {sizes.length}</span>
          </form>
        )}
        {(kind === 'pdf' || kind === 'image') && (
          <div className="rd-zoom">
            <IconButton label="Zoom out (-)" onClick={() => step(-1)} disabled={zoom === ZOOMS[0]}>
              <Minus />
            </IconButton>
            <span className="mono">{Math.round(zoom * 100)}%</span>
            <IconButton label="Zoom in (+)" onClick={() => step(1)} disabled={zoom === ZOOMS.at(-1)}>
              <Plus />
            </IconButton>
          </div>
        )}
        <Button variant="ghost" size="sm" icon={<ArrowUpRight />} onClick={() => void openPath(file.path)} disabled={!!blocker}>
          Open outside
        </Button>
      </header>
      <div ref={scroll} className="rd-scroll" data-keep-scroll tabIndex={0} onScroll={onScroll} style={{ '--zoom': zoom } as React.CSSProperties}>
        {failed && <p className="rd-note">This file cannot be shown here. {failed}</p>}
        {kind === 'text' && !failed && (
          <article className="rd-sheet selectable">
            {text ? <pre>{text.text}</pre> : <p className="rd-note">Opening…</p>}
            {text?.truncated && <p className="rd-note">Only the beginning is shown here. Open the file to read the rest.</p>}
          </article>
        )}
        {!failed &&
          pages.map((p) => {
            const image = drawn.get(p)?.image
            const lent = p === first ? origin?.src : undefined // the picture already on screen, until the sharp one arrives
            const size = sizes?.[p - 1] ?? (origin ? [origin.box.width, origin.box.height] : [595, 842])
            const ratio = kind === 'image' && image ? image.width / image.height : size[0] / size[1]
            return (
              <div key={p} className="rd-page" data-page={p} style={{ aspectRatio: String(ratio) }}>
                {image ? (
                  <Picture image={image} page={regions.find((r) => r.page === p) ?? null} label={kind === 'pdf' ? `${file.name}, page ${p}` : file.name} />
                ) : lent ? (
                  <img src={lent} alt="" />
                ) : (
                  <span className="rd-note">{drawn.has(p) ? 'This page cannot be shown.' : `Page ${p}`}</span>
                )}
              </div>
            )
          })}
      </div>
    </div>
  )
}
