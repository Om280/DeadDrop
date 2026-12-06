import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { findRegions, readerLayout, sourcePreview } from '../../backend'
import type { FileResult, RegionPage, SourceImage } from '../../backend/types'
import { IconButton } from '../../components/ui'
import { useCoreStatus } from '../library/folders'
import { around, type Box } from './fileSearch'

/** Moving quickly through a list must not draw every file passed on the way. */
const SETTLE_MS = 150
const LINES = 3

/** The original picture or page, with the recognised lines that hold the searched words marked where they are. */
export function SourcePreview({ file, query, onRead }: { file: FileResult; query: string; onRead?: () => void }) {
  const headId = useId()
  const ocr = useCoreStatus()?.ocr?.state
  const [image, setImage] = useState<SourceImage | null | 'failed'>(null)
  const [found, setFound] = useState<RegionPage | null>(null)
  const [shown, setShown] = useState<number | null>(null) // the page drawn
  const [turned, setTurned] = useState<number | null>(null) // a page chosen with the arrows, instead of the matched one
  const [count, setCount] = useState(0) // pages in the file, once known
  useEffect(() => setTurned(null), [file.uid, file.snippet?.page, query])
  useEffect(() => {
    let gone = false
    setCount(0)
    if (file.ext === 'pdf') readerLayout(file.uid).then((r) => !gone && setCount(r.pages.length), () => {})
    return () => {
      gone = true
    }
  }, [file.uid, file.ext])
  useEffect(() => {
    let gone = false
    const timer = setTimeout(async () => {
      const pages = await findRegions(file.uid, query).catch(() => [])
      const at = turned ?? file.snippet?.page ?? best(pages) ?? 1
      const drawn = await sourcePreview(file.uid, at).catch(() => 'failed' as const)
      if (gone) return
      setFound(pages.find((p) => p.page === at) ?? null)
      setShown(at)
      setImage(drawn)
    }, turned ? 0 : SETTLE_MS)
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [file.uid, file.snippet?.page, query, turned])

  const matches = (found?.regions.filter((r) => r.match) ?? []).sort((a, b) => b.match - a.match) // the line with most of the words first
  const number = shown ?? file.snippet?.page ?? 1
  const page = file.ext === 'pdf' ? `Page ${number}` : ''
  const unread = file.family === 'image' && file.content === 'skipped'
  return (
    <section className="preview-section" aria-labelledby={headId}>
      <h3 id={headId}>Original</h3>
      <figure className="src-fig" data-shown={number}>
        {image === 'failed' && <p className="src-note">This file cannot be shown here.</p>}
        {image === null && <div className="src-wait" aria-hidden="true" />}
        {image && image !== 'failed' && (
          <>
            <Picture image={image} page={found} label={`${file.name}${page && `, ${page.toLowerCase()}`}`} />
            {/* Laid over the picture, for the pointer: the Read button above is the named way in. */}
            {onRead && <button type="button" className="src-open" tabIndex={-1} aria-hidden="true" onClick={onRead} />}
            {found && matches.length > 0 && <Picture image={image} page={found} crop={around(found, matches[0].quad)} />}
          </>
        )}
        <figcaption className="src-note">
          {page &&
            (count > 1 ? (
              <span className="src-turn">
                <IconButton label="Previous page" disabled={number <= 1} onClick={() => setTurned(number - 1)}>
                  <ChevronLeft />
                </IconButton>
                <span className="mono">
                  {page} of {count}
                </span>
                <IconButton label="Next page" disabled={number >= count} onClick={() => setTurned(number + 1)}>
                  <ChevronRight />
                </IconButton>
              </span>
            ) : (
              <span className="mono">{page}</span>
            ))}
          {matches.length > 0 && (
            <span>
              {image === 'failed' ? 'Text recognised' : 'Outlined text was recognised'} in the {file.ext === 'pdf' ? 'scan' : 'image'}, so it may contain mistakes:
            </span>
          )}
        </figcaption>
        {matches.length > 0 && (
          <ul className="src-lines selectable">
            {matches.slice(0, LINES).map((r, i) => (
              <li key={i}>{r.text}</li>
            ))}
            {matches.length > LINES && <li className="src-note">and {matches.length - LINES} more</li>}
          </ul>
        )}
      </figure>
      {unread && ocr === 'missing' && <p className="src-note">Text in images is not read yet. Install text recognition in Settings.</p>}
    </section>
  )
}

/** The page whose best line holds most of the words. */
function best(pages: RegionPage[]): number | undefined {
  const score = (p: RegionPage) => Math.max(0, ...p.regions.map((r) => r.match))
  return pages.filter(score).sort((a, b) => score(b) - score(a))[0]?.page
}

/** Drawn as SVG so the marks share the picture's own coordinates at any size. A crop only enlarges what the list below
 *  already says, so it has no name of its own. */
export function Picture({ image, page, label, crop }: { image: SourceImage; page: RegionPage | null; label?: string; crop?: Box }) {
  const w = page?.width || image.width / image.scale
  const h = page?.height || image.height / image.scale
  const box = crop ?? { x: 0, y: 0, w, h }
  // Close up, a box would cut through the letters around it: underline instead, a little under the quad's bottom edge.
  const points = (q: number[]) => (crop ? q.slice(4).map((v, i) => v + (q[6 + (i % 2)] - q[i % 2]) * 0.15) : q).join(' ')
  return (
    <svg className={`src-pic ${crop ? 'is-close' : ''}`} viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} style={{ aspectRatio: `${box.w} / ${box.h}` }} {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      <image href={`data:image/jpeg;base64,${image.data}`} width={w} height={h} preserveAspectRatio="none" />
      {page?.regions
        .filter((r) => r.match)
        .map((r, i) => (
          <g key={i} className="src-mark">
            {/* Two tones: one of them shows on any picture. */}
            <polygon points={points(r.quad)} vectorEffect="non-scaling-stroke" />
            <polygon points={points(r.quad)} vectorEffect="non-scaling-stroke" />
          </g>
        ))}
    </svg>
  )
}
