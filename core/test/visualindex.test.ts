import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, type Db } from '../src/db.ts'
import { SkipFile } from '../src/extract.ts'
import { lookalikes, picturesLike, VISUAL_CUT } from '../src/filesearch.ts'
import { addFolder, indexAll, removeFolder } from '../src/indexer.ts'
import type { OcrHost } from '../src/ocr/host.ts'
import { Core } from '../src/service.ts'
import type { FileFilter, FileResult, SimilarFilesResult } from '../src/types.ts'
import type { VisualHost } from '../src/visual/host.ts'
import { visualIndex, visualPass, visualPending, visualVector, type VisualRunner } from '../src/visualindex.ts'

const unit = (...v: number[]) => {
  const n = Math.hypot(...v)
  return Float32Array.from(v, (x) => x / n)
}
/** What each file "shows", by name. */
const SHOWS: Record<string, Float32Array> = { 'beach.png': unit(1, 0, 0), 'coast.png': unit(0.97, 0.2, 0), 'chart.png': unit(0, 1, 0), 'dark.webp': unit(0, 0, 1) }
const M = 'vis/3'
const looking = (f?: (path: string) => Float32Array | Promise<Float32Array>) => ({ embedImage: vi.fn(async (t: { path: string }) => (f ?? ((p: string) => SHOWS[p.split(/[\\/]/).pop()!]))(t.path)) }) satisfies VisualRunner

describe('pictures in their own vector space', () => {
  let dir: string
  let root: string
  let db: Db
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'deaddrop-visual-'))
    root = join(dir, 'files')
    mkdirSync(join(root, 'trip'), { recursive: true })
    for (const n of Object.keys(SHOWS)) writeFileSync(join(root, n), n)
    writeFileSync(join(root, 'notes.txt'), 'about a beach')
    db = openDb(join(dir, 'x.db'))
    await addFolder(db, root)
    await indexAll(db)
  })
  afterEach(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const id = (name: string) => (db.prepare('select id from documents where name = ?').get(name) as { id: number }).id
  const uid = (name: string) => (db.prepare('select uid from documents where name = ?').get(name) as { uid: string }).uid
  const pass = (r: VisualRunner, model = M, signal?: AbortSignal) => visualPass(db, r, model, { signal })
  const find = (query: string, v: Float32Array, filters?: FileFilter[]) => picturesLike(db, { query, filters }, async () => v, visualIndex(), M)
  const names = (r: FileResult[]) => r.map((x) => x.name)

  it('looks at pictures only, once per content and model, and leaves text vectors alone', async () => {
    expect(visualPending(db, M)).toBe(4)
    const r = looking()
    expect(await pass(r)).toBe(4)
    expect(await pass(r)).toBe(0)
    expect(r.embedImage).toHaveBeenCalledTimes(4)
    expect(db.prepare('select distinct model_id, dims from visual_vectors').all()).toEqual([{ model_id: M, dims: 3 }])
    expect(db.prepare('select count(*) n from chunks where model_id is not null').get()).toEqual({ n: 0 })
    expect(await pass(looking(), 'other/3')).toBe(4) // another model starts over
    expect(visualVector(db, M, id('beach.png'))).toBeNull() // and is never compared with the first
  })

  it('finds pictures by description, best first, inside the filters', async () => {
    await pass(looking())
    const r = await find('a sandy beach', unit(1, 0.1, 0))
    expect(names(r).slice(0, 2)).toEqual(['beach.png', 'coast.png'])
    expect(r[0]).toMatchObject({ reasons: ['visual'], uid: uid('beach.png') })
    expect(names(await find('beach', unit(1, 0.1, 0), [{ kind: 'ext', value: 'webp' }]))).toEqual(expect.not.arrayContaining(['beach.png']))
    expect(await find('"beach"', unit(1, 0, 0))).toEqual([]) // quoted words ask for words
    expect(await find('', unit(1, 0, 0))).toEqual([])
  })

  it('finds look-alikes, never the picture itself, and says when it has not been looked at', async () => {
    const look = (name: string) => lookalikes(db, uid(name), visualIndex(), M, (d) => visualVector(db, M, d)) as SimilarFilesResult
    expect(look('beach.png')).toEqual({ results: [], reason: 'no-text' })
    await pass(looking())
    const r = look('beach.png')
    expect(r.results[0]).toMatchObject({ file: { name: 'coast.png', reasons: ['visual'] }, pairs: [] })
    expect(r.results.map((x) => x.file.name)).not.toContain('beach.png')
    expect(look('notes.txt')).toEqual({ results: [], reason: 'no-text' })
  })

  it('an edited picture stops counting at once, until it is looked at again; a rename keeps it', async () => {
    await pass(looking())
    renameSync(join(root, 'beach.png'), join(root, 'trip/sea.png'))
    await indexAll(db)
    expect(visualVector(db, M, id('sea.png'))).not.toBeNull()
    appendFileSync(join(root, 'chart.png'), 'x')
    await indexAll(db)
    expect(visualVector(db, M, id('chart.png'))).toBeNull()
    expect(names(await find('chart', unit(0, 1, 0)))).not.toContain('chart.png')
    expect(visualPending(db, M)).toBe(1)
    await pass(looking(() => unit(0, 1, 0)))
    expect(visualVector(db, M, id('chart.png'))).not.toBeNull()
  })

  it('settles a damaged picture once, a crash after three tries, and nothing while the engine never worked', async () => {
    const broken = looking(() => Promise.reject(new Error('model missing')))
    await expect(pass(broken)).rejects.toThrow('model missing')
    expect(broken.embedImage).toHaveBeenCalledTimes(3)
    expect(visualPending(db, M)).toBe(4)
    const mixed = looking((p) => (p.endsWith('dark.webp') ? Promise.reject(new SkipFile('damaged')) : p.endsWith('chart.png') ? Promise.reject(new Error('crashed')) : SHOWS['beach.png']))
    await pass(mixed)
    expect(visualPending(db, M)).toBe(1)
    await pass(mixed)
    await pass(mixed)
    expect(visualPending(db, M)).toBe(0)
    expect(db.prepare('select error from visual_vectors where error is not null order by error').all()).toEqual([{ error: 'crashed' }, { error: 'damaged' }])
  })

  it('three failures in a row are the engine, even after it has worked: no file is held to account', async () => {
    await pass(looking(), M) // proven
    db.exec('delete from visual_vectors where document_id != (select min(document_id) from visual_vectors)')
    const out = looking(() => Promise.reject(new Error('out of memory')))
    for (let i = 0; i < 4; i++) await expect(pass(out)).rejects.toThrow('out of memory')
    expect(db.prepare('select count(*) n from visual_vectors where error is not null or tries > 0').get()).toEqual({ n: 0 })
    expect(visualPending(db, M)).toBe(3)
  })

  it('a filter is applied before the best sets the margin', async () => {
    await pass(looking())
    expect(names(await find('beach', unit(1, 0.9, 0), [{ kind: 'ext', value: 'webp' }]))).toEqual([]) // dark scores 0
    const only = await find('beach', unit(0.2, 0.2, 1), [{ kind: 'folder', value: 'trip' }])
    expect(only).toEqual([]) // nothing in that folder
    expect(names(await find('chart', unit(1, 0.9, 0), [{ kind: 'type', value: 'image' }])).length).toBeGreaterThan(0)
  })

  it('leaves a file that is away or edited meanwhile for the next pass, and stops when asked', async () => {
    const away = join(dir, 'away')
    const gone = looking(() => (renameSync(root, away), Promise.reject(new Error('ENOENT'))))
    await pass(gone)
    renameSync(away, root)
    expect(db.prepare('select count(*) n from visual_vectors').get()).toEqual({ n: 0 })
    const ac = new AbortController()
    await pass(looking(() => (ac.abort(), Promise.reject(new Error('aborted')))), M, ac.signal)
    expect(visualPending(db, M)).toBe(4)
  })

  it('removing the folder removes the vectors', async () => {
    await pass(looking())
    removeFolder(db, root)
    expect(db.prepare('select count(*) n from visual_vectors').get()).toEqual({ n: 0 })
  })

  it('shows only what is close: far behind the best is cut, and nothing is shown below the floor', async () => {
    await pass(looking())
    expect(names(await find('beach', unit(1, 0, 0)))).toEqual(['beach.png', 'coast.png']) // chart and dark score 0
    expect(await find('chicken curry recipe', unit(-1, -1, -1))).toEqual([]) // no picture is close enough
    expect(VISUAL_CUT.text.floor).toBeGreaterThan(0.6)
  })
})

describe('visual search through the service', () => {
  it('runs after recognition, answers by description and by picture, and stops with indexing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deaddrop-visualsvc-'))
    const root = join(dir, 'files')
    mkdirSync(root)
    for (const n of Object.keys(SHOWS)) writeFileSync(join(root, n), n)
    const order: string[] = []
    const ocr = { run: vi.fn(async () => (order.push('ocr'), { pages: [{ page: 1, width: 1, height: 1, regions: [] }], pageCount: 1 })), render: vi.fn(async () => ({ data: 'x', width: 1, height: 1, scale: 1 })), close: vi.fn(async () => {}) }
    const visual = {
      embedImage: vi.fn(async (t: { path: string }) => (order.push('look'), SHOWS[t.path.split(/[\\/]/).pop()!])),
      embedText: vi.fn(async (_text: string, _signal?: AbortSignal) => unit(1, 0.1, 0)),
      close: vi.fn(async () => {}),
    }
    const core = new Core(join(dir, 'data'), undefined, { pool: null, ocrHost: ocr as unknown as OcrHost, visualHost: visual as unknown as VisualHost })
    try {
      expect(await core.handle('files.pictures', { query: 'beach' })).toEqual([])
      expect(visual.embedText).not.toHaveBeenCalled() // nothing to compare: the model is not even started
      await core.handle('folders.add', { path: root })
      await vi.waitFor(() => expect(core.db.prepare('select count(*) n from visual_vectors where vector is not null').get()).toEqual({ n: 4 }))
      await vi.waitFor(() => expect(core.status().visual).toMatchObject({ pending: 0, current: '' }))
      expect(order.indexOf('look')).toBe(4) // all four recognised before the first picture is looked at
      expect(order.slice(0, 4)).toEqual(['ocr', 'ocr', 'ocr', 'ocr'])
      const r = (await core.handle('files.pictures', { query: 'beach' })) as FileResult[]
      expect(r[0].name).toBe('beach.png')
      const first = visual.embedText.mock.calls[0][1]!
      await core.handle('files.pictures', { query: 'beaches' })
      expect(first.aborted).toBe(true)
      const like = (await core.handle('files.lookalikes', { uid: r[0].uid })) as SimilarFilesResult
      expect(like.results[0].file.name).toBe('coast.png')
      for (let i = 0; i < 3; i++) expect(await core.handle('files.thumb', { uid: r[0].uid })).toMatchObject({ data: 'x' })
      expect(ocr.render).toHaveBeenCalledTimes(1) // kept, not drawn again
      await expect(core.handle('files.thumb', { uid: '0'.repeat(32) })).rejects.toThrow(/No picture/)
      await core.handle('folders.remove', { path: root })
      expect(await core.handle('files.pictures', { query: 'beach' })).toEqual([]) // removed vectors left memory
      await expect(core.handle('files.lookalikes', { uid: 'x' })).rejects.toThrow(/Invalid parameter/)
      await expect(core.handle('files.pictures', { query: 5 })).rejects.toThrow(/Invalid parameter/)
    } finally {
      await core.close()
      expect(visual.close).toHaveBeenCalled()
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  })
})
