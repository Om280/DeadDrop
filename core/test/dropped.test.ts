import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openDb, type Db } from '../src/db.ts'
import { checkPaths, similarToDropped, type DroppedDeps } from '../src/dropped.ts'
import { addFolder, indexAll } from '../src/indexer.ts'
import { terms } from '../src/search.ts'
import { Core } from '../src/service.ts'
import type { Embedder } from '../src/types.ts'
import { visualIndex, visualPass, visualVector } from '../src/visualindex.ts'

/** Hashed bag of words: files sharing words are close. */
const embedder: Embedder = {
  id: 'bag',
  dims: 64,
  strongCosine: 0.5,
  floor: 0.2,
  embed: async (texts) =>
    texts.map((t) => {
      const v = new Float32Array(64)
      for (const w of terms(t)) v[[...w].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 64] += 1
      const n = Math.hypot(...v) || 1
      return v.map((x) => x / n)
    }),
}
const unit = (x: number, y: number) => Float32Array.of(x / Math.hypot(x, y), y / Math.hypot(x, y))
const SHOWS: Record<string, Float32Array> = { 'beach.png': unit(1, 0), 'chart.png': unit(0, 1), 'outside.png': unit(1, 0.05), 'copy.png': unit(1, 0) }
const looking = { embedImage: vi.fn(async (t: { path: string }) => SHOWS[t.path.split(/[\\/]/).pop()!]) }
const PADDING = ' These notes are long enough to count as a passage worth comparing.'
const KITTENS = 'Kittens purr and chase wool; a kitten sleeps most of the day.' + PADDING
const ENGINES = 'Diesel engines compress air until fuel ignites without any spark plug.' + PADDING

let dir: string
let root: string
let away: string
let db: Db
const counts = () => ({
  documents: db.prepare('select count(*) n from documents').get(),
  chunks: db.prepare('select count(*) n from chunks').get(),
  history: db.prepare('select count(*) n from search_history').get(),
  vectors: db.prepare('select count(*) n from visual_vectors').get(),
})

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'deaddrop-dropped-'))
  root = join(dir, 'library')
  away = join(dir, 'elsewhere')
  mkdirSync(root)
  mkdirSync(away)
  writeFileSync(join(root, 'cats.md'), '# Cats\n' + KITTENS)
  writeFileSync(join(root, 'motors.txt'), ENGINES)
  writeFileSync(join(root, 'beach.png'), 'b')
  writeFileSync(join(root, 'chart.png'), 'c')
  db = openDb(join(dir, 'x.db'))
  await addFolder(db, root)
  await indexAll(db, { embedder })
  await visualPass(db, looking, 'm')
  writeFileSync(join(away, 'my-pet.txt'), KITTENS)
  writeFileSync(join(away, 'outside.png'), 'o')
  writeFileSync(join(away, 'tiny.txt'), 'hi')
  writeFileSync(join(away, 'song.mp3'), 'x')
})
afterAll(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const visual = () => ({ ...looking, index: visualIndex(), model: 'm', vector: (id: number) => visualVector(db, 'm', id) })
const drop = (paths: string[], extra: Partial<DroppedDeps> = {}) => similarToDropped(db, paths, { embedder, visual: visual(), ...extra })

describe('search with a file from outside the library', () => {
  it('finds what is close, with passages, and writes nothing down', async () => {
    const before = counts()
    const r = await drop([join(away, 'my-pet.txt')])
    expect(r.sources).toEqual([{ name: 'my-pet.txt' }])
    expect(r.files[0].file.name).toBe('cats.md')
    expect(r.files[0].pairs[0].source.text).toContain('Kittens')
    expect(r.files.map((x) => x.file.name)).not.toContain('my-pet.txt')
    expect(r.pictures).toEqual([])
    expect(counts()).toEqual(before)
  })

  it('a file already in the library, or a copy of it, never tops its own results', async () => {
    copyFileSync(join(root, 'cats.md'), join(away, 'cats-copy.md'))
    for (const path of [join(root, 'cats.md'), join(away, 'cats-copy.md')]) {
      const r = await drop([path])
      expect(r.sources[0].indexedAs).toBe('cats.md')
      expect(r.files.map((x) => x.file.name)).not.toContain('cats.md')
    }
  })

  it('reads again a library file changed since it was indexed, and leaves out every copy', async () => {
    writeFileSync(join(root, 'twin.md'), '# Cats\n' + KITTENS)
    await indexAll(db, { embedder })
    const both = await drop([join(away, 'cats-copy.md')])
    expect(both.files.map((x) => x.file.name)).not.toEqual(expect.arrayContaining(['cats.md']))
    expect(both.files.map((x) => x.file.name)).not.toContain('twin.md')
    writeFileSync(join(root, 'twin.md'), ENGINES + ENGINES)
    const embed = vi.fn(embedder.embed)
    const r = await drop([join(root, 'twin.md')], { embedder: { ...embedder, embed } })
    expect(r.sources[0].indexedAs).toBeUndefined()
    expect(embed).toHaveBeenCalled() // its present contents, not the stored vectors
    expect(r.files.map((x) => x.file.name)).not.toContain('twin.md')
    expect(r.files[0].file.name).toBe('motors.txt')
    rmSync(join(root, 'twin.md'))
    await indexAll(db, { embedder })
  })

  it('compares pictures by what they show, excluding the same picture', async () => {
    const r = await drop([join(away, 'outside.png')])
    expect(r.pictures.map((p) => p.name)).toEqual(['beach.png'])
    copyFileSync(join(root, 'beach.png'), join(away, 'copy.png'))
    const same = await drop([join(away, 'copy.png')])
    expect(same.sources[0].indexedAs).toBe('beach.png')
    expect(same.pictures.map((p) => p.name)).not.toContain('beach.png')
  })

  it('several files at once, each saying why it could not be used', async () => {
    const r = await drop([join(away, 'my-pet.txt'), join(away, 'outside.png'), away, join(away, 'gone.txt'), join(away, 'song.mp3'), join(away, 'tiny.txt')])
    expect(r.sources.map((s) => s.problem)).toEqual([undefined, undefined, 'Drop files, not folders', 'Could not be read', 'This kind of file cannot be read', 'No text to compare'])
    expect(r.files.length).toBeGreaterThan(0)
    expect(r.pictures.length).toBeGreaterThan(0)
  })

  it('says which model is missing', async () => {
    const r = await drop([join(away, 'my-pet.txt'), join(away, 'outside.png')], { embedder: null, visual: null })
    expect(r.sources[0].problem).toMatch(/search model/)
    expect(r.sources[1].problem).toMatch(/visual search/)
    expect(r).toMatchObject({ files: [], pictures: [] })
  })

  it('samples a long file across its whole length and stops when told', async () => {
    const long = Array.from({ length: 400 }, (_, i) => `# Part ${i}\nEntry number ${i} about topic${i} and nothing else whatsoever here.`).join('\n\n')
    writeFileSync(join(away, 'long.md'), long)
    const embed = vi.fn(embedder.embed)
    await drop([join(away, 'long.md')], { embedder: { ...embedder, embed } })
    const sent = embed.mock.calls.flatMap((c) => c[0])
    expect(sent.length).toBeLessThanOrEqual(96)
    expect(sent.some((t) => t.includes('topic3') )).toBe(true)
    expect(sent.some((t) => /topic3[89]\d/.test(t))).toBe(true)
    expect(sent[0].startsWith('long.md — Part')).toBe(true) // as indexing writes passages
    const ac = new AbortController()
    const stopping = { ...embedder, embed: async (t: string[], k: 'query' | 'passage') => (ac.abort(), embedder.embed(t, k)) }
    await expect(drop([join(away, 'long.md')], { embedder: stopping, signal: ac.signal })).rejects.toThrow()
  })

  it('skips a file on a network share without touching it, and still compares the rest', async () => {
    const r = await drop(['\\\\no-such-host\\share\\a.pdf', '//no-such-host/share/b.pdf', join(away, 'my-pet.txt')])
    expect(r.sources.map((s) => s.problem)).toEqual(['Files on network shares are not compared', 'Files on network shares are not compared', undefined])
    expect(r.files.length).toBeGreaterThan(0)
  })

  it('accepts only plain local file paths', () => {
    expect(checkPaths(['C:\\a\\b.txt'])).toEqual(['C:\\a\\b.txt'])
    for (const bad of [undefined, [], 'C:\\a.txt', ['a.txt'], ['C:\\a.txt:stream.js'], ['\\\\.\\PhysicalDrive0'], ['\\\\?\\C:\\a.txt'], ['C:\\a\0.txt'], [5], Array(11).fill('C:\\a.txt')])
      expect(() => checkPaths(bad), JSON.stringify(bad)).toThrow(/Invalid parameter/)
  })

  it('runs through the service, and a newer request or a cancel stops the one before', async () => {
    const core = new Core(join(dir, 'core'), embedder, { pool: null })
    try {
      await core.handle('folders.add', { path: root })
      await vi.waitFor(() => expect(core.indexState().kind).toBe('ready'), 20000)
      const first = core.handle('files.dropped', { paths: [join(away, 'my-pet.txt')] }).then(() => 'done', () => 'cancelled')
      const second = (await core.handle('files.dropped', { paths: [join(away, 'my-pet.txt')] })) as { files: unknown[] }
      expect(await first).toBe('cancelled')
      expect(second.files.length).toBeGreaterThan(0)
      const third = core.handle('files.dropped', { paths: [join(away, 'my-pet.txt')] }).then(() => 'done', () => 'cancelled')
      await core.handle('files.dropped.cancel')
      expect(await third).toBe('cancelled')
      await expect(core.handle('files.dropped', { paths: ['relative.txt'] })).rejects.toThrow(/Invalid parameter/)
    } finally {
      await core.close()
    }
  }, 40000)
})
