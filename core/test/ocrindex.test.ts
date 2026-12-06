import { appendFileSync, mkdirSync, mkdtempSync, renameSync as rename, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, type Db } from '../src/db.ts'
import { SkipFile } from '../src/extract.ts'
import { searchFiles } from '../src/filesearch.ts'
import { addFolder, indexAll, removeFolder } from '../src/indexer.ts'
import type { OcrHost } from '../src/ocr/host.ts'
import type { OcrResult, OcrTask, Quad } from '../src/ocr/types.ts'
import { ocrPass, ocrPending, regionsOf, type OcrRunner } from '../src/ocrindex.ts'
import { Core } from '../src/service.ts'
import type { Embedder, FileSearchOk } from '../src/types.ts'

const quad: Quad = [10, 20, 110, 20, 110, 40, 10, 40]
const page = (lines: string[], n = 1): OcrResult['pages'][number] => ({ page: n, width: 800, height: 600, regions: lines.map((text) => ({ text, confidence: 0.9, quad })) })
const result = (...lines: string[]): OcrResult => ({ pages: [page(lines)], pageCount: 1 })
const M = 'model-1'

// Windows refuses to rename a folder while anything (a scanner, the indexer's last read) still holds a file in it; it lets go within moments.
const move = (from: string, to: string) => {
  for (let i = 0; ; i++) {
    try {
      return rename(from, to)
    } catch (e) {
      if (i >= 30 || !['EPERM', 'EBUSY', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
    }
  }
}

describe('recognised text in the index', () => {
  let dir: string
  let root: string
  let db: Db
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'deaddrop-ocrindex-'))
    root = join(dir, 'files')
    mkdirSync(root)
    writeFileSync(join(root, 'shot.png'), 'image bytes')
    writeFileSync(join(root, 'notes.txt'), 'Plain notes about semiconductors.')
    db = openDb(join(dir, 'x.db'))
    await addFolder(db, root)
    await indexAll(db)
  })
  afterEach(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const row = (name = 'shot.png') => db.prepare('select * from documents where name = ?').get(name) as Record<string, unknown>
  const chunks = (name = 'shot.png') => db.prepare('select c.content, c.source, c.page, c.ordinal from chunks c join documents d on d.id = c.document_id where d.name = ? order by c.ordinal').all(name)
  const reading = (r: OcrResult | ((t: OcrTask) => Promise<OcrResult>)) => ({ run: vi.fn(typeof r === 'function' ? r : async () => r) }) satisfies OcrRunner
  const pass = (r: OcrRunner, model = M, signal?: AbortSignal) => ocrPass(db, r, model, { signal })

  it('an image waits for recognition, then its text is found, marked as recognised, and located', async () => {
    expect(row()).toMatchObject({ status: 'skipped', error: 'Waiting for text recognition', needs_ocr: 1 })
    expect(ocrPending(db, M)).toBe(1)
    expect(searchFiles(db, { query: 'shot' }).results[0].note).toBe('Waiting for text recognition')
    const r = reading(result('Error 0x80070005', 'Access is denied'))
    expect(await pass(r)).toBe(1)
    expect(r.run).toHaveBeenCalledTimes(1) // the text file was never sent
    expect(row()).toMatchObject({ status: 'indexed', error: null, chunk_count: 1 })
    expect(chunks()).toEqual([{ content: 'Error 0x80070005\nAccess is denied', source: 'ocr', page: null, ordinal: 0 }])
    const found = searchFiles(db, { query: 'access denied' }).results[0]
    expect(found).toMatchObject({ name: 'shot.png', reasons: ['content'], snippet: { source: 'ocr' } })
    expect(searchFiles(db, { query: 'notes' }).results[0]).not.toHaveProperty('note')
    expect(searchFiles(db, { query: 'semiconductors' }).results[0].snippet).not.toHaveProperty('source')
    const [p] = regionsOf(db, found.uid, 'denied')
    expect(p).toMatchObject({ page: 1, width: 800, height: 600 })
    expect(p.regions.map((x) => [x.text, x.match, x.quad])).toEqual([['Error 0x80070005', 0, quad], ['Access is denied', 1, quad]])
    expect(regionsOf(db, found.uid, 'access denied now')[0].regions[1].match).toBe(2)
    expect(regionsOf(db, '0'.repeat(32), 'x')).toEqual([])
  })

  it('runs once per content and model, again for another model or changed content', async () => {
    const r = reading(result('first'))
    await pass(r)
    await pass(r)
    await indexAll(db)
    await pass(r)
    expect(r.run).toHaveBeenCalledTimes(1)
    await pass(r, 'model-2')
    expect(r.run).toHaveBeenCalledTimes(2)
    expect(chunks()).toHaveLength(1) // replaced, not added to
    appendFileSync(join(root, 'shot.png'), ' more')
    await indexAll(db)
    expect(chunks()).toEqual([]) // the old picture's words are gone at once
    expect(regionsOf(db, row().uid as string, '')).toEqual([])
    expect(await pass(reading(result('second')), 'model-2')).toBe(1)
    expect(chunks()).toMatchObject([{ content: 'second' }])
  })

  it('keeps identity and text through a rename without reading again', async () => {
    await pass(reading(result('words')))
    const { uid } = row()
    move(join(root, 'shot.png'), join(root, 'renamed.png'))
    await indexAll(db)
    expect(row('renamed.png')).toMatchObject({ uid, status: 'indexed' })
    expect(ocrPending(db, M)).toBe(0)
  })

  it('does not index the stray letters a photo yields, though their places are kept', async () => {
    await pass(reading(result('C ', '0')))
    expect(row()).toMatchObject({ status: 'skipped', error: 'No text found' })
    expect(chunks()).toEqual([])
    expect(db.prepare('select count(*) n from ocr_regions').get()).toEqual({ n: 2 })
  })

  it('an image without text, and one that cannot be read, are settled once and stay findable by name', async () => {
    await pass(reading({ pages: [page([])], pageCount: 1 }))
    expect(row()).toMatchObject({ status: 'skipped', error: 'No text found', ocr_error: null })
    expect(ocrPending(db, M)).toBe(0)
    const broken = reading(async () => Promise.reject(new SkipFile('Image is too large')))
    await pass(broken, 'model-2')
    await pass(broken, 'model-2')
    expect(broken.run).toHaveBeenCalledTimes(1)
    expect(row()).toMatchObject({ status: 'skipped', error: 'Image is too large', ocr_error: 'Image is too large' })
    expect(searchFiles(db, { query: 'shot' }).results[0].name).toBe('shot.png')
  })

  it('a crash is settled for that file once the engine has worked; an engine that never works settles nothing', async () => {
    for (const n of ['b', 'c', 'd', 'e']) writeFileSync(join(root, `${n}.png`), n)
    await indexAll(db)
    const broken = reading(async () => Promise.reject(new Error('model file missing')))
    await expect(pass(broken)).rejects.toThrow('model file missing')
    expect(broken.run).toHaveBeenCalledTimes(3) // stops early instead of failing every file
    expect(ocrPending(db, M)).toBe(5)
    const mixed = reading(async (t) => (t.path.endsWith('d.png') ? Promise.reject(new Error('OCR worker crashed')) : result('fine')))
    await pass(mixed)
    expect(row('d.png')).toMatchObject({ ocr_error: null, status: 'skipped' }) // once may be bad luck
    expect(ocrPending(db, M)).toBe(1)
    await pass(mixed)
    await pass(mixed)
    expect(row('d.png')).toMatchObject({ ocr_error: 'OCR worker crashed' })
    expect(ocrPending(db, M)).toBe(0)
  })

  it('three failures in a row are the engine, even after it has worked: no file is held to account', async () => {
    for (const n of ['b', 'c', 'd']) writeFileSync(join(root, `${n}.png`), n)
    await pass(reading(result('proven words here')))
    await indexAll(db)
    for (const n of ['b', 'c', 'd']) appendFileSync(join(root, `${n}.png`), ' again')
    await indexAll(db)
    const out = reading(async () => Promise.reject(new Error('out of memory')))
    for (let i = 0; i < 4; i++) await expect(pass(out)).rejects.toThrow('out of memory')
    expect(db.prepare('select count(*) n from documents where ocr_error is not null or ocr_key like \'%!%\'').get()).toEqual({ n: 0 })
    expect(ocrPending(db, M)).toBe(3)
  })

  it('a file that is away, or edited while being read, is left for the next pass; its record is untouched', async () => {
    const away = join(dir, 'away')
    move(root, away)
    const before = row()
    const r = reading(result('x'))
    await pass(r)
    expect(r.run).not.toHaveBeenCalled()
    move(away, root)
    await pass(reading(async () => (appendFileSync(join(root, 'shot.png'), '!'), result('stale words'))))
    expect(row()).toEqual(before)
    expect(chunks()).toEqual([])
    const gone = reading(async () => (move(root, away), Promise.reject(new Error('ENOENT'))))
    move(root, away)
    move(away, root)
    await indexAll(db)
    await pass(gone)
    expect(row()).toMatchObject({ ocr_key: null, ocr_error: null }) // a lost drive is not a bad image
  })

  it('drops the result when the document was removed or re-read meanwhile', async () => {
    expect(await pass(reading(async () => (removeFolder(db, root), result('x'))))).toBe(0)
    expect(db.prepare('select count(*) n from ocr_regions').get()).toEqual({ n: 0 })
  })

  it('stops at once when asked, without recording a failure', async () => {
    const ac = new AbortController()
    await pass(reading(async () => (ac.abort(), Promise.reject(new Error('aborted')))), M, ac.signal)
    expect(row()).toMatchObject({ ocr_key: null, ocr_error: null })
    expect(ocrPending(db, M)).toBe(1)
  })

  it('adds recognised pages to a PDF that has some text, keeping page numbers and the original passages', async () => {
    const id = row('notes.txt').id as number
    db.prepare("update documents set ext = 'pdf', needs_ocr = 1, page_count = 3 where id = ?").run(id)
    db.prepare('update chunks set page = 1 where document_id = ?').run(id)
    const r = reading(async (t) => (t.ext === 'pdf' ? { pages: [page(['scanned two'], 2), page(['scanned three'], 3)], pageCount: 3 } : result()))
    await pass(r)
    expect(r.run.mock.calls.map(([t]) => t.pages)).toContainEqual([2, 3]) // page 1 has text already
    expect(chunks('notes.txt')).toMatchObject([
      { source: 'text', page: 1, ordinal: 0 },
      { content: 'scanned two', source: 'ocr', page: 2, ordinal: 1 },
      { content: 'scanned three', source: 'ocr', page: 3, ordinal: 2 },
    ])
    expect(searchFiles(db, { query: 'scanned three' }).results[0].snippet).toMatchObject({ page: 3, source: 'ocr' })
  })

  it('reads a long scan in slices, and goes on from the last one saved', async () => {
    const id = row('notes.txt').id as number
    db.prepare("update documents set ext = 'pdf', needs_ocr = 1, page_count = null where id = ?").run(id)
    db.prepare('delete from chunks where document_id = ?').run(id)
    const read = (p: number[]) => ({ pages: p.filter((n) => n <= 20).map((n) => page([`scan ${n} end`], n)), pageCount: 20 })
    const ac = new AbortController()
    let slices = 0
    await pass(reading(async (t) => (t.ext !== 'pdf' ? result() : ++slices === 2 ? (ac.abort(), Promise.reject(new Error('stopped'))) : read(t.pages!))), M, ac.signal)
    expect(row('notes.txt')).toMatchObject({ status: 'indexed', page_count: 20, ocr_key: `${M}:${row('notes.txt').hash}#8` })
    const crash = reading(async (t) => (t.ext === 'pdf' ? Promise.reject(new Error('OCR timed out')) : result()))
    await pass(crash)
    expect(row('notes.txt').ocr_key).toMatch(/#8!1$/) // the failure is counted, the pages are kept
    const rest = reading(async (t) => (t.ext === 'pdf' ? read(t.pages!) : result()))
    await pass(rest)
    expect(rest.run.mock.calls.map(([t]) => t.pages)).toEqual([[9, 10, 11, 12, 13, 14, 15, 16], [17, 18, 19, 20]])
    expect(chunks('notes.txt')).toHaveLength(20)
    expect(chunks('notes.txt').map((c) => (c as { ordinal: number }).ordinal)).toEqual([...Array(20).keys()])
    expect(db.prepare('select count(*) n from ocr_regions where document_id = ?').get(id)).toEqual({ n: 20 })
    expect(ocrPending(db, M)).toBe(0)
  })

  it('removing the folder removes the recognised text', async () => {
    await pass(reading(result('secret words')))
    removeFolder(db, root)
    expect(db.prepare('select count(*) n from ocr_regions').get()).toEqual({ n: 0 })
    expect(db.prepare('select count(*) n from chunks_fts where chunks_fts match ?').get('secret')).toEqual({ n: 0 })
  })

  it('upgrades an index made before recognition existed', () => {
    const file = join(dir, 'v3.db')
    db.exec(`vacuum into '${file.replace(/'/g, "''")}'`)
    const raw = new DatabaseSync(file)
    raw.exec(`drop table visual_vectors; drop index documents_ocr; drop table ocr_regions; alter table documents drop column needs_ocr; alter table documents drop column ocr_key; alter table documents drop column ocr_error;
      delete from schema_migrations where version >= 4; update documents set error = 'OCR is not implemented yet' where name = 'shot.png'`)
    raw.prepare("update documents set ext = 'pdf', page_count = 5, meta_json = '{\"textPages\":2}' where name = 'notes.txt'").run()
    const ids = raw.prepare('select id, uid from documents order by id').all()
    raw.close()
    const up = openDb(file)
    try {
      expect(up.prepare('select id, uid from documents order by id').all()).toEqual(ids)
      expect(up.prepare('select name, needs_ocr, status, error from documents order by name').all()).toEqual([
        { name: 'notes.txt', needs_ocr: 1, status: 'indexed', error: null },
        { name: 'shot.png', needs_ocr: 1, status: 'skipped', error: 'Waiting for text recognition' },
      ])
    } finally {
      up.close()
    }
  })
})

describe('recognition through the service', () => {
  it('runs beside indexing, embeds what it finds, and stops and resumes with indexing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deaddrop-ocrsvc-'))
    const root = join(dir, 'files')
    mkdirSync(root)
    for (const n of ['a.png', 'b.png']) writeFileSync(join(root, n), n)
    let release = () => {}
    const run = vi.fn(async (t: OcrTask, signal?: AbortSignal) => {
      await new Promise<void>((ok, no) => {
        release = ok
        signal?.addEventListener('abort', () => no(new Error('aborted')))
      })
      return result(`words of ${t.path.slice(-5)}`)
    })
    const embedder: Embedder = { id: 'e', dims: 2, strongCosine: 0.9, floor: 0.1, embed: async (t) => t.map(() => Float32Array.of(1, 0)) }
    const host = { run, render: vi.fn(async () => ({ data: 'x', width: 1, height: 1, scale: 1 })), close: vi.fn(async () => {}) }
    const core = new Core(join(dir, 'data'), embedder, { pool: null, ocrHost: host as unknown as OcrHost })
    try {
      await core.handle('folders.add', { path: root })
      await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1))
      // Recognition is busy: names are searchable and indexing is free to run again.
      expect(((await core.handle('files.search', { query: 'b.png' })) as FileSearchOk).results[0].name).toBe('b.png')
      expect(core.indexState().kind).toBe('ready')
      expect(core.status().ocr).toMatchObject({ state: 'ready', pending: 2 })

      core.cancelIndex()
      await vi.waitFor(() => expect(core.status().ocr.current).toBe(''))
      expect(run).toHaveBeenCalledTimes(1)
      core.startIndex()
      await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2))
      release()
      await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(3))
      release()
      await vi.waitFor(() => expect(core.db.prepare('select count(*) n from chunks where vector is not null').get()).toEqual({ n: 2 }))
      expect(core.status().ocr.pending).toBe(0)

      const r = (await core.handle('files.search', { query: 'words' })) as FileSearchOk
      expect(r.results).toHaveLength(2)
      const uid = r.results[0].uid
      expect(await core.handle('files.regions', { uid, query: 'words' })).toMatchObject([{ regions: [{ match: 1 }] }])
      expect(await core.handle('files.preview', { uid, maxSide: 300 })).toMatchObject({ data: 'x' })
      expect(host.render).toHaveBeenCalledWith({ path: r.results[0].path, ext: 'png', page: 1, maxSide: 300 }, expect.any(AbortSignal))
      const signal = (host.render.mock.calls as unknown[][])[0][1] as AbortSignal
      await core.handle('files.preview', { uid })
      expect(signal.aborted).toBe(true) // a newer preview replaces the one before
      for (const p of [{}, { uid: 'x' }, { uid, page: 0 }, { uid, page: 1.5 }]) await expect(core.handle('files.preview', p)).rejects.toThrow(/Invalid parameter/)
      await expect(core.handle('files.preview', { uid: '0'.repeat(32) })).rejects.toThrow(/no longer indexed/)
    } finally {
      await core.close()
      expect(host.close).toHaveBeenCalled()
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  })
})
