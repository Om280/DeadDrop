/**
 * Text recognition as its own background pass: it never holds up cataloguing, text indexing or search.
 * A document is due when it needs recognition and `ocr_key` does not name the current model and content.
 */
import { stat } from 'node:fs/promises'
import { chunkSections } from './chunk.ts'
import { tx, type Db } from './db.ts'
import { SkipFile } from './extract.ts'
import type { OcrResult, OcrTask } from './ocr/types.ts'
import { findTerms, terms } from './search.ts'
import type { Section } from './types.ts'

export interface OcrRunner {
  run(task: OcrTask, signal?: AbortSignal): Promise<OcrResult>
}

interface Due {
  id: number
  path: string
  ext: string
  size: number
  modified_at: number
  hash: string
  page_count: number | null
  ocr_key: string | null
}

const DUE = `from documents where needs_ocr = 1 and hash is not null and ocr_key is not ? || ':' || hash`
/** Pages of a PDF read and saved at a time, so stopping loses little. */
const SLICE = 8
/** A crash or a stall may be bad luck; after this many the file is the cause. */
const TRIES = 3

export const ocrPending = (db: Db, model: string) => (db.prepare(`select count(*) n ${DUE}`).get(model) as { n: number }).n

/** Works through every document that is due, one transaction per save. Returns how many saves added text. */
export async function ocrPass(db: Db, runner: OcrRunner, model: string, o: { signal?: AbortSignal; onDocument?: (path: string) => void } = {}): Promise<number> {
  const next = db.prepare(`select id, path, ext, size, modified_at, hash, page_count, ocr_key ${DUE} and id > ? order by id limit 1`)
  const settle = db.prepare("update documents set ocr_key = ?, ocr_error = ?, error = case when status = 'skipped' then ? else error end where id = ? and hash = ?")
  const note = db.prepare('update documents set ocr_key = ? where id = ? and hash = ?')
  let added = 0
  // Whether this model has ever read anything here. Until it has, a failure may be the engine's, not the file's.
  let proven = !!db.prepare("select 1 from documents where ocr_key like ? || ':%' and ocr_error is null limit 1").get(model)
  // Failures in a row point at the engine (out of memory, a crash), not the files: they are counted against
  // a file only once another file succeeds, or the pass ends with fewer than three of them.
  const doubtful: (() => void)[] = []
  const record = () => doubtful.splice(0).forEach((f) => proven && f())
  // The id only moves forward, so a file that cannot be read now is tried again by the next pass, not in a loop.
  for (let after = 0; !o.signal?.aborted; ) {
    const d = next.get(model, after) as Due | undefined
    if (!d) break
    after = d.id
    if (!(await unchanged(d))) continue // edited or unreachable: the indexer looks at it first
    o.onDocument?.(d.path)
    const key = `${model}:${d.hash}`
    // An unfinished key carries how far a PDF got and how often it failed: 'key#24!1'.
    const resume = d.ocr_key?.startsWith(key) ? /^(?:#(\d+))?(?:!(\d+))?$/.exec(d.ocr_key.slice(key.length)) : null
    let page = Number(resume?.[1] ?? 0)
    const tries = Number(resume?.[2] ?? 0) + 1
    try {
      let last = d.ext === 'pdf' ? (d.page_count ?? Infinity) : 1
      const hasText = d.ext === 'pdf' ? pagesWithText(db, d.id) : new Set<number>()
      while (!o.signal?.aborted) {
        const pages: number[] = []
        for (let p = page + 1; p <= last && pages.length < SLICE; p++) if (!hasText.has(p)) pages.push(p)
        if (!pages.length) {
          note.run(key, d.id, d.hash)
          break
        }
        const r = await runner.run({ path: d.path, ext: d.ext, ...(d.ext === 'pdf' ? { pages } : {}) }, o.signal)
        proven = true
        record()
        if (!(await unchanged(d))) break
        const fresh = page === 0
        page = pages[pages.length - 1]
        last = r.pageCount
        const saved = save(db, d, page >= last ? key : `${key}#${page}`, r, { fresh, done: page >= last })
        if (saved === null) break
        if (saved) added++
        if (page >= last) break
      }
    } catch (e) {
      if (o.signal?.aborted) return added
      const message = (e as Error).message ?? String(e)
      if (!(await unchanged(d))) continue // the file went away: not its fault
      if (e instanceof SkipFile) settle.run(key, message, message, d.id, d.hash)
      else {
        const at = page
        doubtful.push(() => (tries >= TRIES ? settle.run(key, message, message, d.id, d.hash) : note.run(`${key}${at ? `#${at}` : ''}!${tries}`, d.id, d.hash)))
        if (doubtful.length >= 3) throw e
      }
    }
  }
  if (!o.signal?.aborted) record()
  return added
}

const pagesWithText = (db: Db, id: number) =>
  new Set((db.prepare("select distinct page from chunks where document_id = ? and source = 'text' and page is not null").all(id) as { page: number }[]).map((r) => r.page))

const unchanged = async (d: Due) => {
  const s = await stat(d.path, { bigint: true }).catch(() => null)
  return !!s && Number(s.size) === d.size && Number(s.mtimeMs) === d.modified_at
}

/** Stores what was read. Returns the passages added, or null when the document was replaced or removed meanwhile. */
function save(db: Db, d: Due, key: string, r: OcrResult, o: { fresh: boolean; done: boolean }): number | null {
  // Photos yield stray marks read as a letter or two; a page with so little is not text to search.
  const sections: Section[] = r.pages
    .filter((p) => (p.regions.map((x) => x.text).join('').match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 4)
    .map((p) => ({ text: p.regions.map((x) => x.text).join('\n'), source: 'ocr', ...(d.ext === 'pdf' ? { page: p.page } : {}) }))
  const chunks = chunkSections(sections)
  return tx(db, () => {
    if (!db.prepare('select 1 from documents where id = ? and hash = ?').get(d.id, d.hash)) return null
    if (o.fresh) {
      db.prepare("delete from chunks where document_id = ? and source = 'ocr'").run(d.id)
      db.prepare('delete from ocr_regions where document_id = ?').run(d.id)
    }
    const had = db.prepare('select coalesce(max(ordinal) + 1, 0) next, count(*) n from chunks where document_id = ?').get(d.id) as { next: number; n: number }
    const addChunk = db.prepare("insert into chunks(document_id, ordinal, content, page, heading, source) values (?, ?, ?, ?, null, 'ocr')")
    for (const c of chunks) addChunk.run(d.id, had.next + c.ordinal, c.content, c.page ?? null)
    const addRegion = db.prepare('insert into ocr_regions(document_id, page, ordinal, text, confidence, quad, page_width, page_height) values (?, ?, ?, ?, ?, ?, ?, ?)')
    for (const p of r.pages) p.regions.forEach((x, i) => addRegion.run(d.id, p.page, i, x.text, x.confidence, JSON.stringify(x.quad), p.width, p.height))
    const n = had.n + chunks.length
    db.prepare('update documents set status = ?, error = ?, chunk_count = ?, page_count = coalesce(page_count, ?), ocr_key = ?, ocr_error = null where id = ?').run(
      n ? 'indexed' : 'skipped',
      n ? null : o.done ? 'No text found' : 'Waiting for text recognition',
      n,
      d.ext === 'pdf' ? r.pageCount : null,
      key,
      d.id,
    )
    return chunks.length
  })
}

export interface RegionPage {
  page: number
  width: number
  height: number
  /** Coordinates in the source image's pixels, or page units for a PDF. `match` counts the query's words in the line. */
  regions: { text: string; confidence: number; quad: number[]; match: number }[]
}

/** Where recognised text sits in the original, so a result can point at the exact place. */
export function regionsOf(db: Db, uid: string, query: string): RegionPage[] {
  const rows = db
    .prepare('select r.page, r.text, r.confidence, r.quad, r.page_width w, r.page_height h from ocr_regions r join documents d on d.id = r.document_id where d.uid = ? order by r.page, r.ordinal limit 5000')
    .all(uid) as { page: number; text: string; confidence: number; quad: string; w: number; h: number }[]
  const ts = terms(query)
  const pages = new Map<number, RegionPage>()
  for (const r of rows) {
    const p = pages.get(r.page) ?? { page: r.page, width: r.w, height: r.h, regions: [] }
    p.regions.push({ text: r.text, confidence: r.confidence, quad: JSON.parse(r.quad), match: ts.filter((t) => findTerms(r.text, [t]).length).length })
    pages.set(r.page, p)
  }
  return [...pages.values()]
}
