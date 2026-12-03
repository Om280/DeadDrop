import { describe, expect, it } from 'vitest'
import { openDb, toBlob, type Db } from '../src/db.ts'
import { similarDocuments } from '../src/similar.ts'

const DIM = 32
const MODEL = 'm1'
const opts = { modelId: MODEL, floor: 0.5, strongCosine: 0.8 }

let seed = 1
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1
const norm = (v: Float32Array) => {
  const n = Math.hypot(...v)
  return v.map((x) => x / n)
}
const unit = () => norm(Float32Array.from({ length: DIM }, rnd))
/** A unit vector whose cosine to `base` is about 1 / sqrt(1 + noise^2 * DIM / 3). */
const near = (base: Float32Array, noise: number) => norm(base.map((x) => x + noise * rnd()))
const cos = (a: Float32Array, b: Float32Array) => a.reduce((s, x, i) => s + x * b[i], 0)

let nextDoc = 0
interface C { v?: Float32Array | Uint8Array | null; page?: number; heading?: string; model?: string; text?: string }
function add(db: Db, uid: string, chunks: C[], name = `${uid}.txt`): number {
  const id = ++nextDoc
  db.prepare("insert into documents(id, folder_id, path, name, ext, family, mime, size, modified_at, status, uid) values (?, 1, ?, ?, 'txt', 'text', 'text/plain', 1, 0, 'indexed', ?)").run(id, `C:\\${name}`, name, uid)
  chunks.forEach((c, i) => {
    const blob = c.v === undefined || c.v === null ? null : c.v instanceof Uint8Array ? c.v : toBlob(c.v)
    db.prepare('insert into chunks(document_id, ordinal, content, page, heading, source, vector, model_id) values (?, ?, ?, ?, ?, ?, ?, ?)').run(
      id, i, c.text ?? `Passage ${i} of ${uid}, long enough to count as a real passage.`, c.page ?? null, c.heading ?? null, 'text', blob, c.v == null ? null : (c.model ?? MODEL),
    )
  })
  return id
}
function lib() {
  const db = openDb(':memory:')
  db.prepare("insert into folders(id, path, added_at) values (1, 'C:\\', 0)").run()
  return db
}
const run = (db: Db, uids: string[], extra = {}) => similarDocuments(db, { ...opts, uids, ...extra })

describe('similarDocuments', () => {
  it('finds a related document with its locations and a cautious explanation', async () => {
    const db = lib()
    const a = unit()
    add(db, 'src', [{ v: a, page: 1 }, { v: unit(), page: 2 }])
    add(db, 'rel', [{ v: unit() }, { v: near(a, 0.1), page: 4, heading: 'Methods' }])
    add(db, 'other', [{ v: unit() }])
    const r = await run(db, ['src'])
    expect(r.results.map((x) => x.uid)).toEqual(['rel'])
    const x = r.results[0]
    expect(x.pairs[0].target).toMatchObject({ page: 4, heading: 'Methods' })
    expect(x.pairs[0].source).toMatchObject({ uid: 'src', page: 1 })
    expect(x.pairs[0].target.chunkId).toBeGreaterThan(0)
    expect(x.confidence).toBe('strong')
    expect(x.explanation).toBe('Similar in meaning to 1 of 2 passages, closest on page 4.')
    expect(x.explanation).not.toMatch(/proof|prove|agree|cite|confirm|fact/i)
  })

  it('ranks two related documents by closeness and leaves unrelated ones out', async () => {
    const db = lib()
    const a = unit()
    add(db, 'src', [{ v: a }])
    add(db, 'far', [{ v: near(a, 0.1) }])
    add(db, 'close', [{ v: near(a, 0.05) }])
    add(db, 'none', [{ v: unit() }, { v: unit() }])
    const r = await run(db, ['src'])
    expect(r.results.map((x) => x.uid)).toEqual(['close', 'far'])
  })

  it('keeps every topic of a multi-topic source', async () => {
    const db = lib()
    const t = [unit(), unit(), unit()]
    add(db, 'src', t.flatMap((v) => [{ v }, { v: near(v, 0.05) }, { v: near(v, 0.05) }]))
    t.forEach((v, i) => add(db, `topic${i}`, [{ v: near(v, 0.1) }]))
    const r = await run(db, ['src'])
    expect(r.results.map((x) => x.uid).sort()).toEqual(['topic0', 'topic1', 'topic2'])
    expect(r.results[0].sourcePassages).toBeLessThanOrEqual(16)
  })

  it('excludes the source and every source when several are given, and combines them', async () => {
    const db = lib()
    const a = unit(), b = unit()
    add(db, 's1', [{ v: a }])
    add(db, 's2', [{ v: near(a, 0.05) }])
    add(db, 's3', [{ v: b }])
    add(db, 'ta', [{ v: near(a, 0.1) }])
    add(db, 'tb', [{ v: near(b, 0.1) }])
    const r = await run(db, ['s1', 's2', 's3'])
    expect(r.results.map((x) => x.uid).sort()).toEqual(['ta', 'tb'])
    expect(r.results.every((x) => x.sourcePassages === 3)).toBe(true)
    const one = await run(db, ['s1'])
    expect(one.results.map((x) => x.uid).sort()).toEqual(['s2', 'ta'])
  })

  it('caps representatives across many sources', async () => {
    const db = lib()
    for (let i = 0; i < 6; i++) add(db, `s${i}`, Array.from({ length: 20 }, () => ({ v: unit() })))
    add(db, 't', [{ v: unit() }])
    const r = await run(db, Array.from({ length: 6 }, (_, i) => `s${i}`), { floor: -1 })
    expect(r.results[0].sourcePassages).toBeLessThanOrEqual(48)
    expect(r.results[0].sourcePassages).toBeGreaterThanOrEqual(6)
  })

  it('never compares different model ids', async () => {
    const db = lib()
    const a = unit()
    add(db, 'src', [{ v: a }])
    add(db, 'same-vec-other-model', [{ v: a, model: 'm2' }])
    add(db, 'ok', [{ v: near(a, 0.05) }])
    const r = await run(db, ['src'])
    expect(r.results.map((x) => x.uid)).toEqual(['ok'])
    const o = await run(db, ['same-vec-other-model'])
    expect(o.skipped).toEqual([{ uid: 'same-vec-other-model', name: 'same-vec-other-model.txt', reason: 'other-model' }])
    expect(o.results).toEqual([])
  })

  it('reports sources without vectors or unknown, and ignores such targets', async () => {
    const db = lib()
    const a = unit()
    add(db, 'src', [{ v: a }])
    add(db, 'novec', [{}, {}])
    add(db, 'ok', [{ v: near(a, 0.05) }])
    const r = await run(db, ['src', 'novec', 'ghost'])
    expect(r.results.map((x) => x.uid)).toEqual(['ok'])
    expect(r.skipped).toEqual([
      { uid: 'ghost', name: '', reason: 'missing' },
      { uid: 'novec', name: 'novec.txt', reason: 'no-vectors' },
    ])
  })

  it('handles an empty library, a single document, unknown and duplicate uids', async () => {
    const db = lib()
    expect(await run(db, [])).toMatchObject({ results: [], skipped: [] })
    expect((await run(db, ['x'])).skipped[0].reason).toBe('missing')
    add(db, 'only', [{ v: unit() }])
    expect((await run(db, ['only'])).results).toEqual([])
    const a = unit()
    add(db, 'src', [{ v: a }])
    add(db, 'rel', [{ v: near(a, 0.05) }])
    const r = await run(db, ['src', 'src', 'src'])
    expect(r.results.map((x) => x.uid)).toEqual(['rel'])
    expect(r.results[0].sourcePassages).toBe(1)
  })

  it('does not let a long document win by size', async () => {
    const db = lib()
    const a = unit()
    add(db, 'src', [{ v: a }])
    // Same quality of match: short has one chunk at cosine c, long has 1000 chunks with a best slightly higher.
    const short = near(a, 0.2)
    add(db, 'short', [{ v: short }])
    const c = cos(a, short)
    const longChunks = Array.from({ length: 1000 }, () => ({ v: unit() }))
    longChunks[500] = { v: near(a, 0.19) }
    add(db, 'long', longChunks)
    expect(cos(a, longChunks[500].v as Float32Array)).toBeGreaterThan(c - 0.01)
    const r = await run(db, ['src'])
    expect(r.results.map((x) => x.uid)).toEqual(['short', 'long'])
  })

  it('ignores wrong-length and corrupt blobs', async () => {
    const db = lib()
    const a = unit()
    add(db, 'src', [{ v: a }])
    add(db, 'bad', [{ v: new Uint8Array(7) }, { v: toBlob(Float32Array.from({ length: DIM }, () => NaN)) }, { v: toBlob(new Float32Array(DIM + 1)) }])
    add(db, 'ok', [{ v: near(a, 0.05) }])
    const r = await run(db, ['src'])
    expect(r.results.map((x) => x.uid)).toEqual(['ok'])
  })

  it('ignores very short passages', async () => {
    const db = lib()
    const a = unit()
    add(db, 'src', [{ v: a }])
    add(db, 'tiny', [{ v: a, text: 'p. 4' }])
    expect((await run(db, ['src'])).results).toEqual([])
  })

  it('stops when aborted', async () => {
    const db = lib()
    add(db, 'src', [{ v: unit() }])
    const ac = new AbortController()
    ac.abort()
    await expect(run(db, ['src'], { signal: ac.signal })).rejects.toThrow()
    const ac2 = new AbortController()
    for (let i = 0; i < 2500; i++) add(db, `t${i}`, [{ v: unit() }])
    const p = run(db, ['src'], { signal: ac2.signal })
    setImmediate(() => ac2.abort())
    await expect(p).rejects.toThrow()
  }, 30_000)

  it('drops documents removed or re-read while it scans', async () => {
    const db = lib()
    const a = unit()
    add(db, 'src', [{ v: a }])
    const gone = add(db, 'gone', [{ v: near(a, 0.05) }])
    const reread = add(db, 'reread', [{ v: near(a, 0.05) }])
    add(db, 'ok', [{ v: near(a, 0.05) }])
    db.exec('begin')
    for (let i = 0; i < 1500; i++) add(db, `t${i}`, [{ v: unit() }])
    db.exec('commit')
    const p = run(db, ['src'])
    db.prepare('delete from documents where id = ?').run(gone) // the first batch has already been read
    db.prepare('delete from chunks where document_id = ?').run(reread)
    const uids = (await p).results.map((x) => x.uid)
    expect(uids).toContain('ok')
    expect(uids).not.toContain('gone')
    expect(uids).not.toContain('reread')
  })

  it('refuses more sources than it can represent', async () => {
    await expect(run(lib(), Array.from({ length: 49 }, (_, i) => `u${i}`))).rejects.toThrow(/at most 48/)
  })

  it('yields to the event loop while scanning', async () => {
    const db = lib()
    add(db, 'src', [{ v: unit() }])
    db.exec('begin')
    for (let i = 0; i < 5000; i++) add(db, `t${i}`, [{ v: unit() }])
    db.exec('commit')
    let ticks = 0
    const timer = setInterval(() => ticks++, 0)
    await run(db, ['src'])
    clearInterval(timer)
    expect(ticks).toBeGreaterThanOrEqual(3)
  }, 20_000) // inserting 5,000 documents is slow on a busy machine

  it('is deterministic, with ties broken by name', async () => {
    const db = lib()
    const a = unit()
    add(db, 'src', [{ v: a }])
    const t = near(a, 0.1)
    for (const n of ['c', 'a', 'b']) add(db, `u-${n}`, [{ v: t }], `${n}.txt`)
    const r1 = await run(db, ['src'])
    const r2 = await run(db, ['src'])
    expect(r1.results.map((x) => x.name)).toEqual(['a.txt', 'b.txt', 'c.txt'])
    expect(r2.results).toEqual(r1.results)
  })

  it('marks matches below the strong cosine as weak and respects the limit', async () => {
    const db = lib()
    const a = unit()
    add(db, 'src', [{ v: a }])
    for (let i = 0; i < 5; i++) add(db, `w${i}`, [{ v: near(a, 0.2) }])
    const r = await run(db, ['src'], { limit: 3, strongCosine: 0.999 })
    expect(r.results).toHaveLength(3)
    expect(r.results[0].confidence).toBe('weak')
  })
})
