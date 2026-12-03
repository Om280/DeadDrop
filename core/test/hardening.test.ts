import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { checkBridgeRequest } from '../src/bridge.ts'
import { countStats, openDb, readStats } from '../src/db.ts'
import { addFolder, indexAll, removeFolder } from '../src/indexer.ts'
import { BGE_SMALL, installModel, modelDir, verifyModel, type ModelManifest } from '../src/model.ts'
import { ExtractPool } from '../src/pool.ts'
import { Core } from '../src/service.ts'
import { makePdf, writeCorpus } from './corpus.ts'

const dir = mkdtempSync(join(tmpdir(), 'deaddrop-hard-'))
const closers: (() => unknown)[] = []
afterAll(async () => {
  for (const c of closers) await c()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

describe('dev bridge request gate', () => {
  const ok = { method: 'POST', url: '/rpc', host: '127.0.0.1:1421', origin: 'http://localhost:1420', contentType: 'application/json' }
  it('allows the Vite dev server origin on a loopback host', () => {
    expect(checkBridgeRequest(ok, 1421)).toBeNull()
    expect(checkBridgeRequest({ ...ok, host: 'localhost:1421', origin: 'http://127.0.0.1:1420', contentType: 'application/json; charset=utf-8' }, 1421)).toBeNull()
  })
  it.each([
    ['missing origin', { origin: undefined }],
    ['foreign origin', { origin: 'https://evil.example' }],
    ['null origin (sandboxed iframe, file://)', { origin: 'null' }],
    ['look-alike origin', { origin: 'http://localhost:1420.evil.example' }],
    ['DNS-rebinding host', { host: 'evil.example:1421' }],
    ['wrong port in host', { host: '127.0.0.1:9999' }],
    ['missing host', { host: undefined }],
    ['form content type', { contentType: 'application/x-www-form-urlencoded' }],
    ['missing content type', { contentType: undefined }],
    ['GET', { method: 'GET' }],
    ['other path', { url: '/rpc/../admin' }],
  ])('rejects %s', (_, patch) => {
    expect(checkBridgeRequest({ ...ok, ...patch }, 1421)).not.toBeNull()
  })
})

describe('extraction worker pool', () => {
  const testWorker = new URL('./fixtures/test-worker.ts', import.meta.url)
  it('a crashing worker fails only its file and is replaced', async () => {
    const pool = new ExtractPool(1, testWorker, 5_000)
    closers.push(() => pool.close())
    await expect(pool.run({ path: 'a-crash.txt', ext: 'txt', family: 'text' })).rejects.toThrow(/crashed/)
    await expect(pool.run({ path: 'fine.txt', ext: 'txt', family: 'text' })).resolves.toMatchObject({ sections: [{ text: 'echo fine.txt' }] })
  })
  it('a hanging file times out and the next file still runs', async () => {
    const pool = new ExtractPool(1, testWorker, 3_000) // the replacement worker's cold start has to fit too
    closers.push(() => pool.close())
    await expect(pool.run({ path: 'hang.pdf', ext: 'pdf', family: 'pdf' })).rejects.toThrow(/timed out/)
    await expect(pool.run({ path: 'next.txt', ext: 'txt', family: 'text' })).resolves.toBeTruthy()
  }, 20_000)
  it('close() terminates workers and rejects queued work', async () => {
    const pool = new ExtractPool(1, testWorker, 5_000)
    const hung = pool.run({ path: 'hang', ext: 'txt', family: 'text' }).catch((e: Error) => e)
    const queued = pool.run({ path: 'q', ext: 'txt', family: 'text' }).catch((e: Error) => e)
    await new Promise((r) => setTimeout(r, 50))
    await pool.close()
    expect(pool.workers).toBe(0)
    expect(String(await queued)).toMatch(/closed/)
    expect(await hung).toBeInstanceOf(Error)
  })
  it('real extraction runs in a worker (PDF with page numbers)', async () => {
    const pool = new ExtractPool(1)
    closers.push(() => pool.close())
    const pdf = join(dir, 'w.pdf')
    writeFileSync(pdf, makePdf(['first page', 'second page']))
    const r = await pool.run({ path: pdf, ext: 'pdf', family: 'pdf' })
    expect(r.sections.map((s) => s.page)).toEqual([1, 2])
  })
})

describe('responsiveness and cached statistics', () => {
  it('status and search stay responsive while a large PDF is being indexed', async () => {
    const root = join(dir, 'big')
    mkdirSync(root, { recursive: true })
    writeFileSync(join(root, 'big.pdf'), makePdf(Array.from({ length: 1500 }, (_, i) => `Page ${i} discusses thermodynamics entropy and heat engines in detail`)))
    writeFileSync(join(root, 'small.txt'), 'Carnot cycle efficiency')
    const core = new Core(join(dir, 'resp-data'))
    closers.push(() => core.close())
    await core.handle('folders.add', { path: root })
    let maxGap = 0
    let calls = 0
    let last = performance.now()
    while (core.indexState().kind !== 'ready') {
      await core.handle('status')
      await core.handle('search', { query: 'Carnot' })
      calls++
      const now = performance.now()
      maxGap = Math.max(maxGap, now - last)
      last = now
      await new Promise((r) => setTimeout(r, 5))
    }
    expect(calls).toBeGreaterThan(3) // we really were calling during indexing
    expect(maxGap).toBeLessThan(250)
    expect(readStats(core.db).indexed).toBe(2)
  }, 60_000)

  it('cached counters always equal real counts through add, modify, delete and restart', async () => {
    const root = join(dir, 'stats')
    await writeCorpus(root)
    const dbPath = join(dir, 'stats.db')
    let db = openDb(dbPath)
    await addFolder(db, root)
    await indexAll(db)
    expect(readStats(db)).toEqual(countStats(db))
    expect(readStats(db)).toMatchObject({ indexed: 7, skipped: 1, errors: 0 })
    writeFileSync(join(root, 'Semester 3/BACSE103/lab-manual.txt'), 'changed text '.repeat(400))
    rmSync(join(root, 'data/grades.csv'))
    await indexAll(db)
    expect(readStats(db)).toEqual(countStats(db))
    db.prepare("update chunks set vector = x'00000000' where id = (select min(id) from chunks)").run()
    expect(readStats(db).embedded).toBe(1)
    db.close()
    db = openDb(dbPath) // restart: counters come back from the file
    expect(readStats(db)).toEqual(countStats(db))
    db.prepare("update stats set n = 999 where key = 'chunks'").run() // simulate drift
    db.close()
    db = openDb(dbPath)
    expect(readStats(db)).toEqual(countStats(db)) // self-check repaired it
    removeFolder(db, root)
    expect(readStats(db)).toEqual({ documents: 0, indexed: 0, skipped: 0, errors: 0, chunks: 0, embedded: 0 })
    db.close()
  })
})

describe('deletion and history privacy', () => {
  const needle = 'ZqxwvMarkerSecretPhrase'
  const fileHas = (p: string) => [p, p + '-wal'].some((f) => existsSync(f) && readFileSync(f).includes(needle))

  it('removing a folder leaves no trace of its text in the database files', async () => {
    const root = join(dir, 'secret')
    mkdirSync(root, { recursive: true })
    writeFileSync(join(root, 'diary.txt'), `My private note: ${needle} and more words`)
    const dbPath = join(dir, 'secret.db')
    const db = openDb(dbPath)
    await addFolder(db, root)
    await indexAll(db)
    expect(fileHas(dbPath)).toBe(true)
    removeFolder(db, root)
    expect(fileHas(dbPath)).toBe(false)
    db.close()
  })

  it('clearing history deletes rows and purges the query text', async () => {
    const root = join(dir, 'hist')
    await writeCorpus(root)
    const core = new Core(join(dir, 'hist-data'))
    closers.push(() => core.close())
    await core.handle('folders.add', { path: root })
    while (core.indexState().kind !== 'ready') await new Promise((r) => setTimeout(r, 20))
    await core.handle('search', { query: needle })
    await core.handle('search', { query: 'BACSE103' })
    expect(await core.handle('history.remove', { query: 'BACSE103' })).toBe(1)
    expect(await core.handle('history.clear')).toBe(1)
    expect(core.db.prepare('select count(*) n from search_history').get()).toEqual({ n: 0 })
    expect(fileHas(join(dir, 'hist-data', 'deaddrop.db'))).toBe(false)
  })
})

describe('model integrity', () => {
  const files = { 'config.json': Buffer.from('{"a":1}'), 'onnx/model.onnx': Buffer.from('weights'.repeat(100)) }
  const manifest: ModelManifest = {
    repo: 'test/tiny',
    revision: 'deadbeef',
    files: Object.entries(files).map(([path, b]) => ({ path, size: b.length, sha256: createHash('sha256').update(b).digest('hex') })),
  }
  const serve =
    (override: Record<string, Buffer> = {}) =>
    async (url: string) => {
      expect(url).toContain('/resolve/deadbeef/') // pinned commit, never a branch
      const path = url.split('/resolve/deadbeef/')[1] as keyof typeof files
      return new Response(new Uint8Array(override[path] ?? files[path]))
    }

  it('installs only after every file matches, then verifies offline', async () => {
    const root = join(dir, 'm1')
    await installModel(root, { manifest, fetchImpl: serve() })
    expect(await verifyModel(root, manifest)).toEqual([])
    expect(readdirSync(root).filter((n) => n.startsWith('.download'))).toEqual([]) // temp cleaned
  })
  it('rejects a corrupted file and keeps the previous install intact', async () => {
    const root = join(dir, 'm2')
    await installModel(root, { manifest, fetchImpl: serve() })
    await expect(installModel(root, { manifest, fetchImpl: serve({ 'onnx/model.onnx': Buffer.alloc(700, 1) }) })).rejects.toThrow(/Checksum mismatch/)
    expect(await verifyModel(root, manifest)).toEqual([])
  })
  it('rejects an oversized download before writing it all', async () => {
    const root = join(dir, 'm3')
    await expect(installModel(root, { manifest, fetchImpl: serve({ 'config.json': Buffer.alloc(10_000) }) })).rejects.toThrow(/Unexpected size/)
    expect(existsSync(modelDir(root, manifest))).toBe(false)
  })
  it('verify flags tampering and unexpected files', async () => {
    const root = join(dir, 'm4')
    await installModel(root, { manifest, fetchImpl: serve() })
    writeFileSync(join(modelDir(root, manifest), 'config.json'), '{"a":2}')
    writeFileSync(join(modelDir(root, manifest), 'extra.onnx'), 'x')
    const problems = await verifyModel(root, manifest)
    expect(problems).toContain('Checksum mismatch: config.json')
    expect(problems).toContain('Unexpected file: extra.onnx')
  })
  it('the shipped manifest is pinned to a full commit and SHA-256 digests', () => {
    expect(BGE_SMALL.revision).toMatch(/^[0-9a-f]{40}$/)
    for (const f of BGE_SMALL.files) expect(f.sha256).toMatch(/^[0-9a-f]{64}$/)
  })
})
