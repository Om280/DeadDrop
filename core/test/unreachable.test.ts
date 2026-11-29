import type { Dir, Dirent } from 'node:fs'
import { mkdirSync, mkdtempSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, type Db } from '../src/db.ts'
import { unreadBy } from '../src/files.ts'
import { addFolder, indexAll, listFolders } from '../src/indexer.ts'
import type { ExtractPool } from '../src/pool.ts'
import type { Embedder } from '../src/types.ts'

/** Paths that fail as a disconnected drive or a permission change would: before, or partway through, being read. */
const broken = vi.hoisted(() => ({ opendir: new Set<string>(), midway: new Set<string>(), stat: new Set<string>() }))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  const fail = (code: string) => Object.assign(new Error(code), { code })
  return {
    ...fs,
    opendir: async (p: string) => {
      if (broken.opendir.has(p)) throw fail('EACCES')
      const dir = await fs.opendir(p)
      if (!broken.midway.has(p)) return dir
      return (async function* (): AsyncGenerator<Dirent> {
        for await (const ent of dir) {
          yield ent
          throw fail('EIO')
        }
      })() as unknown as Dir
    },
    stat: async (p: string, o?: object) => {
      if (broken.stat.has(p)) throw fail('EIO')
      return fs.stat(p, o)
    },
  }
})

const embedder: Embedder = {
  id: 'test',
  dims: 2,
  strongCosine: 0.5,
  floor: 0.1,
  embed: async (texts) => texts.map(() => Float32Array.of(1, 0)),
}

describe('unavailable files are not deleted files', () => {
  let dir: string
  let root: string
  let away: string
  let db: Db
  const write = (rel: string, text = `Notes about ${rel} and paging.`) => writeFileSync(join(root, rel), text)
  const index = () => indexAll(db, { embedder })
  const names = () => (db.prepare('select name from documents order by name').all() as { name: string }[]).map((r) => r.name)
  /** Every row the index holds: ids, document metadata, text and vectors. */
  const snapshot = (where = '1') => ({
    documents: db.prepare(`select * from documents d where ${where} order by id`).all(),
    chunks: db.prepare(`select c.* from chunks c join documents d on d.id = c.document_id where ${where} order by c.id`).all(),
  })
  const scannedAt = (path = root) => listFolders(db).find((f) => f.path === path)!.lastScanAt
  /** A known past timestamp, so "updated" and "not updated" cannot tie within one millisecond. */
  const backdate = () => db.prepare('update folders set last_scan_at = 1').run()

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'deaddrop-unreachable-'))
    root = join(dir, 'files')
    away = join(dir, 'disconnected')
    mkdirSync(join(root, 'locked/deep'), { recursive: true })
    mkdirSync(join(root, 'locked-sibling'))
    write('top.txt')
    write('top2.txt')
    write('locked/a.txt')
    write('locked/deep/b.txt')
    write('locked-sibling/c.txt')
    db = openDb(join(dir, 'index.db'))
    await addFolder(db, root)
    await index()
    backdate()
    expect(names()).toEqual(['a.txt', 'b.txt', 'c.txt', 'top.txt', 'top2.txt'])
    expect(db.prepare('select count(*) n from chunks where vector is null').get()).toEqual({ n: 0 })
    expect(snapshot().chunks).toHaveLength(5)
  })
  afterEach(() => {
    for (const s of Object.values(broken)) s.clear()
    db.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })

  it('an unreachable root keeps every document, chunk, vector and id', async () => {
    const before = snapshot()
    renameSync(root, away)
    const p = await index()
    expect(p.issues).toEqual([{ path: root, error: 'ENOENT' }])
    expect(snapshot()).toEqual(before)
    expect(db.prepare('select count(*) n from chunks_fts where chunks_fts match ?').get('paging')).toEqual({ n: 5 })
  })

  it('an unreachable root keeps its last successful scan time', async () => {
    renameSync(root, away)
    await index()
    expect(scannedAt()).toBe(1)
  })

  it('reconnecting an unchanged folder re-creates and re-indexes nothing', async () => {
    const before = snapshot()
    renameSync(root, away)
    await index()
    renameSync(away, root)
    const p = await index()
    expect(p.issues).toEqual([])
    expect(p.total).toBe(0)
    expect(snapshot()).toEqual(before)
    expect(scannedAt()).toBeGreaterThan(1)
  })

  it('a file really deleted while its root was away is removed after reconnection', async () => {
    renameSync(root, away)
    unlinkSync(join(away, 'top.txt'))
    await index()
    expect(names()).toContain('top.txt')
    renameSync(away, root)
    await index()
    expect(names()).toEqual(['a.txt', 'b.txt', 'c.txt', 'top2.txt'])
  })

  it('another root is still scanned, and its deletions applied, while one is unreachable', async () => {
    const other = join(dir, 'other')
    mkdirSync(other)
    for (const n of ['x.txt', 'y.txt']) writeFileSync(join(other, n), `Second root ${n}`)
    await addFolder(db, other)
    await index()
    backdate()
    renameSync(root, away)
    unlinkSync(join(other, 'x.txt'))
    await index()
    expect(names()).toEqual(['a.txt', 'b.txt', 'c.txt', 'top.txt', 'top2.txt', 'y.txt'])
    expect(scannedAt()).toBe(1)
    expect(scannedAt(other)).toBeGreaterThan(1)
  })

  it('an unreadable subfolder keeps its subtree while siblings gain, change and lose files', async () => {
    const inLocked = "d.name in ('a.txt', 'b.txt')"
    const before = snapshot(inLocked)
    broken.opendir.add(join(root, 'locked'))
    unlinkSync(join(root, 'locked-sibling/c.txt')) // 'locked' is a prefix of this folder's name but not its parent
    unlinkSync(join(root, 'top.txt'))
    write('top2.txt', 'Rewritten, longer text about segmentation instead.')
    write('locked-sibling/new.txt')
    const p = await index()
    expect(p.issues).toEqual([{ path: join(root, 'locked'), error: 'EACCES' }])
    expect(snapshot(inLocked)).toEqual(before)
    expect(names()).toEqual(['a.txt', 'b.txt', 'new.txt', 'top2.txt'])
    expect(snapshot("d.name = 'top2.txt'").chunks[0].content).toContain('segmentation')
    expect(scannedAt()).toBeGreaterThan(1) // the root itself was read
    broken.opendir.clear()
    expect((await index()).total).toBe(0)
    expect(snapshot(inLocked)).toEqual(before)
  })

  it('a listing that fails partway is incomplete: nothing under it is removed, siblings still are', async () => {
    write('locked/a2.txt')
    await index()
    const inLocked = "d.name in ('a.txt', 'a2.txt', 'b.txt')"
    const before = snapshot(inLocked)
    broken.midway.add(join(root, 'locked'))
    unlinkSync(join(root, 'top.txt'))
    const p = await index()
    expect(p.issues).toEqual([{ path: join(root, 'locked'), error: 'EIO' }])
    expect(snapshot(inLocked)).toEqual(before)
    expect(names()).not.toContain('top.txt')
  })

  it('a root that drops out partway through its listing is not a completed scan', async () => {
    const before = snapshot()
    broken.midway.add(root)
    await index()
    expect(snapshot()).toEqual(before)
    expect(scannedAt()).toBe(1)
  })

  it('a failed stat keeps that file only, and it is not re-indexed afterwards', async () => {
    const before = snapshot("d.name = 'top.txt'")
    broken.stat.add(join(root, 'top.txt'))
    unlinkSync(join(root, 'top2.txt'))
    const p = await index()
    expect(p.issues).toEqual([{ path: join(root, 'top.txt'), error: 'EIO' }])
    expect(snapshot("d.name = 'top.txt'")).toEqual(before)
    expect(names()).not.toContain('top2.txt')
    broken.stat.clear()
    expect((await index()).total).toBe(0)
    expect(snapshot("d.name = 'top.txt'")).toEqual(before)
  })

  it('an unavailable file is never mistaken for the source of a move', async () => {
    const before = snapshot("d.name = 'a.txt'")
    broken.opendir.add(join(root, 'locked'))
    write('copy.txt', 'Notes about locked/a.txt and paging.') // same bytes as the unreadable file
    await index()
    expect(snapshot("d.name = 'a.txt'")).toEqual(before)
    expect(names()).toContain('copy.txt')
  })

  it('a drive that drops while a changed file is being read keeps the old text, and the file is read again later', async () => {
    const before = snapshot()
    write('top.txt', 'Rewritten, longer text about segmentation instead.')
    const pool = {
      size: 1,
      run: async () => {
        renameSync(root, away)
        throw new Error('ENOENT')
      },
    } as unknown as ExtractPool
    const p = await indexAll(db, { embedder, pool })
    expect(p.issues).toEqual([{ path: join(root, 'top.txt'), error: 'ENOENT' }])
    expect(snapshot()).toEqual(before)
    renameSync(away, root)
    expect((await index()).total).toBe(1)
    expect(snapshot("d.name = 'top.txt'").chunks[0].content).toContain('segmentation')
  })

  it('a file that is readable but cannot be understood is still recorded as an error, once', async () => {
    write('top.txt', 'Rewritten, longer text about segmentation instead.')
    const pool = { size: 1, run: async () => Promise.reject(new Error('bad contents')) } as unknown as ExtractPool
    await indexAll(db, { embedder, pool })
    expect(snapshot("d.name = 'top.txt'").documents[0]).toMatchObject({ status: 'error', error: 'bad contents' })
    expect((await index()).total).toBe(0)
  })

  it('genuine deletions, of a file and of a whole folder, are removed with their chunks', async () => {
    unlinkSync(join(root, 'top.txt'))
    rmSync(join(root, 'locked'), { recursive: true })
    const p = await index()
    expect(p.issues).toEqual([])
    expect(names()).toEqual(['c.txt', 'top2.txt'])
    expect(db.prepare('select count(*) n from chunks').get()).toEqual({ n: 2 })
  })

  it('a drive-root issue covers everything on that drive', () => {
    const drive = parse(dir).root
    expect(unreadBy([{ path: drive, error: 'EIO' }])(join(drive, 'a', 'b.txt'))).toBe(true)
  })
})
