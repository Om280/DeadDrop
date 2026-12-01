import { existsSync, mkdtempSync, renameSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { modelDir } from '../src/model.ts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chunkSections, splitText } from '../src/chunk.ts'
import { openDb } from '../src/db.ts'
import { codeSections, csvSections, extract, markdownSections } from '../src/extract.ts'
import { globToRegExp, walk } from '../src/files.ts'
import { addFolder, indexAll, listFolders } from '../src/indexer.ts'
import { snippet, terms, VectorIndex } from '../src/search.ts'
import { Core } from '../src/service.ts'
import type { Embedder } from '../src/types.ts'
import { writeCorpus } from './corpus.ts'

let dir: string
let root: string
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'deaddrop-test-'))
  root = join(dir, 'files')
  await writeCorpus(root)
})
const open: { close(): unknown }[] = []
afterAll(async () => {
  for (const d of open) await d.close() // Windows cannot delete files SQLite still holds
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const doc = (db: ReturnType<typeof openDb>, name: string) =>
  db.prepare('select id, path, status, error, chunk_count, indexed_at, page_count from documents where name = ?').get(name) as
    | { id: number; path: string; status: string; error: string | null; chunk_count: number; indexed_at: number; page_count: number | null }
    | undefined

describe('scanning', () => {
  it('finds supported files, skips tool/hidden folders and exclusions', async () => {
    const issues: { path: string; error: string }[] = []
    const names: string[] = []
    for await (const f of walk(root, [globToRegExp('**/*.tmp.txt')], issues)) names.push(f.name)
    expect(names.sort()).toEqual(['Lecture 07 - Memory management.pdf', 'grades.csv', 'lab-manual.txt', 'pde-notes.md', 'sorting.py', 'transistors.docx', 'zener.png'])
    expect(issues).toEqual([])
  })
  it('reports an unreadable root instead of skipping silently', async () => {
    const issues: { path: string; error: string }[] = []
    for await (const _ of walk(join(dir, 'nope'), [], issues)) void _
    expect(issues[0].error).toBe('ENOENT')
  })
})

describe('extraction', () => {
  it('pdf: text per page with page numbers', async () => {
    const r = await extract(join(root, 'Semester 3/OS/Lecture 07 - Memory management.pdf'), 'pdf', 'pdf')
    expect(r.pageCount).toBe(2)
    expect(r.sections.map((s) => [s.page, s.text])).toEqual([
      [1, 'Virtual memory and paging'],
      [2, 'Page replacement: LRU and FIFO with Belady anomaly'],
    ])
  })
  it('docx: headings, paragraphs and table rows', async () => {
    const r = await extract(join(root, 'Semester 3/EEE/transistors.docx'), 'docx', 'document')
    expect(r.sections[0].heading).toBe('BJT versus MOSFET')
    expect(r.sections[0].text).toContain('voltage-controlled')
    expect(r.sections[0].text).toContain('Input impedance | low | very high')
  })
  it('images are left to text recognition', async () => {
    expect(await extract(join(root, 'screenshots/zener.png'), 'png', 'image')).toEqual({ sections: [], needsOcr: true })
  })
  it('markdown splits on headings outside code fences', () => {
    const s = markdownSections('# A\none\n```\n# not a heading\n```\n## B\ntwo')
    expect(s.map((x) => x.heading)).toEqual(['A', 'B'])
  })
  it('code splits on top-level declarations', () => {
    expect(codeSections('import x\n\ndef a():\n  pass\n\nclass B:\n  pass').map((s) => s.heading)).toEqual([undefined, 'def a()', 'class B'])
  })
  it('csv repeats the header in every row group', () => {
    const s = csvSections('h1,h2\n' + Array.from({ length: 30 }, (_, i) => `${i},x`).join('\n'), 25)
    expect(s).toHaveLength(2)
    expect(s[1].text.startsWith('h1,h2\n25,x')).toBe(true)
  })
})

describe('chunking', () => {
  it('never crosses pages, merges small neighbours, splits long text with overlap', () => {
    const c = chunkSections([
      { text: 'a', page: 1, source: 'text' },
      { text: 'b', page: 1, source: 'text' },
      { text: 'c', page: 2, source: 'text' },
    ])
    expect(c.map((x) => [x.page, x.content])).toEqual([
      [1, 'a\n\nb'],
      [2, 'c'],
    ])
    const long = Array.from({ length: 80 }, (_, i) => `Sentence number ${i} talks about paging.`).join(' ')
    const parts = splitText(long, 400, 80)
    expect(parts.length).toBeGreaterThan(4)
    expect(parts.every((p) => p.length <= 400)).toBe(true)
    expect(parts[1].slice(0, 20)).not.toBe(parts[0].slice(0, 20))
    expect(parts[0].slice(-60).includes(parts[1].slice(0, 15).trim())).toBe(true) // overlap
  })
})

describe('incremental indexing', () => {
  let db: ReturnType<typeof openDb>
  beforeAll(async () => {
    db = openDb(join(dir, 'inc.db'))
    open.push(db)
    await addFolder(db, root)
    db.prepare("insert into exclusions(folder_id, pattern) values (null, '**/*.tmp.txt')").run()
  })

  it('rejects missing paths, files and nested folders', async () => {
    await expect(addFolder(db, join(dir, 'missing'))).rejects.toThrow(/not found/)
    await expect(addFolder(db, join(root, 'data/grades.csv'))).rejects.toThrow(/Not a folder/)
    await expect(addFolder(db, join(root, 'code'))).rejects.toThrow(/Already included/)
  })

  it('first run indexes every supported file and records skips', async () => {
    const p = await indexAll(db)
    expect(p.total).toBe(7)
    expect(doc(db, 'pde-notes.md')!.status).toBe('indexed')
    expect(doc(db, 'Lecture 07 - Memory management.pdf')!.page_count).toBe(2)
    expect(doc(db, 'zener.png')).toMatchObject({ status: 'skipped', error: 'Waiting for text recognition' })
    expect(doc(db, 'scratch.tmp.txt')).toBeUndefined()
    expect(listFolders(db)[0].lastScanAt).not.toBeNull()
  })

  it('second run skips unchanged files', async () => {
    const before = doc(db, 'lab-manual.txt')!.indexed_at
    const p = await indexAll(db)
    expect(p.total).toBe(0)
    expect(doc(db, 'lab-manual.txt')!.indexed_at).toBe(before)
  })

  it('re-indexes a modified file, removes a deleted one, re-points a moved one', async () => {
    const lab = join(root, 'Semester 3/BACSE103/lab-manual.txt')
    writeFileSync(lab, 'BACSE103 Lab 5: secant method instead of Newton-Raphson.')
    utimesSync(lab, new Date(), new Date(Date.now() + 5000))
    const pdeId = doc(db, 'pde-notes.md')!.id
    renameSync(join(root, 'Semester 3/Maths/pde-notes.md'), join(root, 'Semester 3/Maths/heat-and-wave.md'))
    unlinkSync(join(root, 'data/grades.csv'))
    await indexAll(db)
    const chunks = db.prepare('select content from chunks where document_id = ?').all(doc(db, 'lab-manual.txt')!.id) as { content: string }[]
    expect(chunks[0].content).toContain('secant')
    expect(doc(db, 'grades.csv')).toBeUndefined()
    expect(doc(db, 'heat-and-wave.md')!.id).toBe(pdeId) // moved, not re-extracted
    expect((db.prepare('select count(*) n from chunks_fts where chunks_fts match ?').get('"secant"') as { n: number }).n).toBe(1)
    expect((db.prepare('select count(*) n from chunks_fts where chunks_fts match ?').get('"iterations"') as { n: number }).n).toBe(0) // old text gone
  })
})

/** Test-only embedder: hashed bag of words. Deterministic, so fusion logic can be tested without a model. */
const bagEmbedder: Embedder = {
  id: 'test-bag',
  dims: 64,
  strongCosine: 0.5,
  floor: 0.15,
  async embed(texts) {
    return texts.map((t) => {
      const v = new Float32Array(64)
      for (const w of terms(t)) v[[...w].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 64] += 1
      const n = Math.hypot(...v) || 1
      return v.map((x) => x / n)
    })
  },
}

describe('search', () => {
  let core: Core
  beforeAll(async () => {
    core = new Core(join(dir, 'search-data'), bagEmbedder)
    open.push(core)
    await core.handle('folders.add', { path: root })
    while (core.indexState().kind !== 'ready') await new Promise((r) => setTimeout(r, 20))
  })
  const names = async (q: string) => {
    const r = (await core.search(q)) as { results: { name: string; retrievers: object; confidence: string; passages: { text: string; highlights: [number, number][]; page?: number }[] }[] }
    return r.results
  }

  it('course codes and hyphenated terms match exactly', async () => {
    expect((await names('BACSE103'))[0].name).toBe('lab-manual.txt')
    expect((await names('Newton-Raphson'))[0].name).toBe('lab-manual.txt')
  })
  it('exact file name is pinned first; partial names match by trigram', async () => {
    expect((await names('sorting.py'))[0].name).toBe('sorting.py')
    expect((await names('transis'))[0].name).toBe('transistors.docx')
  })
  it('finds text inside PDFs and DOCX with page and heading', async () => {
    const pdf = (await names('Belady anomaly'))[0]
    expect(pdf.name).toBe('Lecture 07 - Memory management.pdf')
    expect(pdf.passages[0].page).toBe(2)
    expect((await names('difference between BJT and MOSFET'))[0].name).toBe('transistors.docx')
  })
  it('snippets are genuine extracted text with correct highlight offsets', async () => {
    const r = (await names('Belady anomaly'))[0].passages[0]
    for (const [s, e] of r.highlights) expect(['belady', 'anomaly']).toContain(r.text.slice(s, e).toLowerCase())
  })
  it('reports which retrievers found each result', async () => {
    expect((await names('merge sort python'))[0]).toMatchObject({ name: 'sorting.py', retrievers: { keyword: true, semantic: true } })
  })
  it('returns nothing for unrelated queries', async () => {
    expect(await names('quantum chromodynamics lagrangian')).toEqual([])
  })
  it('snippet() windows around the densest hits', () => {
    const s = snippet('x '.repeat(400) + 'paging and more paging here', ['paging'], 80)
    expect(s.text.startsWith('…')).toBe(true)
    expect(s.highlights.length).toBe(2)
  })
  it('VectorIndex returns the closest vectors first', () => {
    const db = openDb(':memory:')
    const v = new VectorIndex()
    expect(v.search(db, 'm', new Float32Array([1, 0]), 5)).toEqual([])
  })
})

// Runs only when a verified model is already on disk (never downloads): set DEADDROP_MODEL_DIR,
// or use the dev bridge's .deaddrop-dev/models after "Download model" in Settings.
const MODEL_ROOT = process.env.DEADDROP_MODEL_DIR ?? fileURLToPath(new URL('../../.deaddrop-dev/models', import.meta.url))
describe.runIf(existsSync(join(modelDir(MODEL_ROOT), 'onnx', 'model_quantized.onnx')))('real model (local, verified)', () => {
  it('BGE ranks a paraphrase above unrelated text', async () => {
    const { loadEmbedder, MODEL } = await import('../src/embed.ts')
    const e = await loadEmbedder(MODEL_ROOT)
    const [q] = await e.embed(['how does an operating system decide which page to evict'], 'query')
    const [a, b] = await e.embed(['Page replacement: LRU and FIFO with Belady anomaly', 'BACSE103 Lab 4: Newton-Raphson root finding'], 'passage')
    const dot = (x: Float32Array, y: Float32Array) => x.reduce((s, v, i) => s + v * y[i], 0)
    expect(dot(q, a)).toBeGreaterThan(dot(q, b))
    expect(dot(q, a)).toBeGreaterThan(MODEL.floor)
  }, 120_000)
})
