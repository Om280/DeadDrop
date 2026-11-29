/**
 * File-search benchmark on synthetic libraries (seeded, so repeatable). Usage:
 *   node --disable-warning=ExperimentalWarning core/scripts/bench-files.ts [10000 100000 500000]
 * Everything is generated in a temp directory and removed at the end. Numbers are warm, in-process.
 */
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { cpus, tmpdir, totalmem } from 'node:os'
import { join, sep } from 'node:path'
import { openDb, toBlob, tx, type Db } from '../src/db.ts'
import { searchFiles } from '../src/filesearch.ts'
import { addFolder, indexAll } from '../src/indexer.ts'
import { fileKind } from '../src/files.ts'
import { search, VectorIndex } from '../src/search.ts'
import type { Embedder, FileFilter, FileSearchParams } from '../src/types.ts'

const sizes = process.argv.slice(2).map(Number).filter((n) => n > 0)
if (!sizes.length) sizes.push(10_000, 100_000, 500_000)
const RUNS = 60
const root = mkdtempSync(join(tmpdir(), 'deaddrop-bench-'))
const MB = (n: number) => `${Math.round(n / 1048576)} MB`

// ---------- seeded data ----------
function prng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
type Rng = () => number
const pick = <T>(r: Rng, a: readonly T[]) => a[Math.floor(r() * a.length)]

const VOCAB = (() => {
  const r = prng(7)
  const C = 'bcdfghjklmnprstvwz'
  const V = 'aeiou'
  const set = new Set<string>()
  while (set.size < 5000) {
    let w = ''
    for (let s = 2 + Math.floor(r() * 3); s > 0; s--) w += C[Math.floor(r() * C.length)] + V[Math.floor(r() * V.length)]
    if (r() < 0.3) w += C[Math.floor(r() * C.length)]
    set.add(w)
  }
  return [...set]
})()
const zipf = (s: number) => {
  const cum = new Float64Array(VOCAB.length)
  let t = 0
  for (let i = 0; i < cum.length; i++) cum[i] = t += 1 / (i + 1) ** s
  return (r: Rng) => {
    const x = r() * t
    let lo = 0
    let hi = cum.length - 1
    while (lo < hi) {
      const m = (lo + hi) >> 1
      if (cum[m] < x) lo = m + 1
      else hi = m
    }
    return VOCAB[lo]
  }
}
const nameWord = zipf(0.8)
const textWord = zipf(1)

const TOPS = ['Projects', 'Invoices', 'Taxes', 'Travel', 'Backups', 'Reports', 'Clients', 'Receipts', 'Contracts', 'Drafts', 'Household', 'Research']
const SUPPORTED = ['pdf', 'pdf', 'docx', 'docx', 'txt', 'md', 'csv', 'png', 'jpg', 'jpeg', 'py', 'js', 'ts', 'tsx', 'java', 'cpp']
const LISTED = 'doc rtf xlsx xls pptx ppt json xml zip rar 7z mp3 wav flac mp4 mkv mov gif webp svg heic psd html css go rs log tex sqlite iso dat bak tmp'.split(' ')
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

interface Sample { name: string; indexed: boolean }
interface Built { db: Db; path: string; files: number; chunks: number; samples: Sample[]; chunkTexts: string[]; docs: number }

function buildLibrary(file: string, files: number, chunks: number, vectors = false): Built {
  const db = openDb(file)
  const r = prng(files)
  const folderId = Number(db.prepare('insert into folders(path, added_at) values (?, ?)').run(`C:${sep}Library`, Date.now()).lastInsertRowid)
  const add = db.prepare('insert or ignore into documents(uid, folder_id, path, name, ext, family, mime, size, created_at, modified_at, file_id, status, indexed_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?)')
  const leaves = Math.max(12, Math.ceil(files / 50))
  const now = Date.now()
  const FIVE_Y = 5 * 365 * 86400_000
  const samples: Sample[] = []
  const every = Math.max(1, Math.floor(files / 400))
  const indexedIds: number[] = []
  let docs = 0
  const t0 = performance.now()
  for (let b = 0; b < files; b += 10_000) {
    tx(db, () => {
      for (let i = b; i < Math.min(files, b + 10_000); i++) {
        const listed = r() < 0.6
        const ext = listed ? pick(r, LISTED) : pick(r, SUPPORTED)
        const k = fileKind(`x.${ext}`)
        const sep2 = pick(r, [' ', '_', '-'])
        const parts: string[] = []
        for (let n = 2 + Math.floor(r() * 3) - (r() < 0.3 ? 1 : 0); n > 0; n--) parts.push(nameWord(r))
        if (r() < 0.5) parts[0] = cap(parts[0])
        if (r() < 0.25) parts.push(new Date(now - r() * FIVE_Y).toISOString().slice(0, 10))
        if (r() < 0.3) parts.push(String(Math.floor(r() * 1000)))
        const name = `${parts.join(sep2)}.${ext}`
        const leaf = Math.floor(r() * leaves)
        const path = `C:${sep}Library${sep}${TOPS[leaf % 12]}${sep}${2019 + (Math.floor(leaf / 12) % 7)}${sep}sub-${leaf}${sep}${name}`
        const mod = now - r() * FIVE_Y
        const status = listed ? 'listed' : 'indexed'
        const res = add.run(i.toString(16).padStart(32, '0'), folderId, path, name, ext, k.family, k.mime, Math.floor(10 ** (2 + r() * 6)), mod - r() * 86400_000 * 30, mod, String(i), status, listed ? null : mod)
        if (res.changes) {
          docs++
          if (!listed) indexedIds.push(Number(res.lastInsertRowid))
          if (i % every === 0) samples.push({ name, indexed: !listed })
        }
      }
    })
  }
  const chunkTexts: string[] = []
  const addChunk = db.prepare('insert into chunks(document_id, ordinal, content, page, heading, source, vector, model_id) values (?,?,?,?,?,?,?,?)')
  const cEvery = Math.max(1, Math.floor(chunks / 300))
  const gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r())
  for (let b = 0; b < chunks; b += 10_000) {
    tx(db, () => {
      for (let i = b; i < Math.min(chunks, b + 10_000); i++) {
        const w: string[] = []
        for (let n = 0; n < 80; n++) w.push(textWord(r))
        const text = w.join(' ')
        if (i % cEvery === 0) chunkTexts.push(text)
        let blob: Uint8Array | null = null
        if (vectors) blob = toBlob(unit(384, gauss))
        addChunk.run(indexedIds[Math.floor(r() * indexedIds.length)], i, text, null, null, 'text', blob, vectors ? 'stub' : null)
      }
    })
  }
  const secs = (performance.now() - t0) / 1000
  console.log(`  built ${docs.toLocaleString()} documents + ${chunks.toLocaleString()} chunks in ${secs.toFixed(1)} s (${Math.round((docs + chunks) / secs).toLocaleString()} rows/s, ${Math.round(docs / secs).toLocaleString()} docs/s incl. 3 FTS triggers each)`)
  return { db, path: file, files, chunks, samples, chunkTexts, docs }
}
function unit(n: number, g: () => number) {
  const v = new Float32Array(n)
  let s = 0
  for (let i = 0; i < n; i++) s += (v[i] = g()) ** 2
  s = Math.sqrt(s)
  for (let i = 0; i < n; i++) v[i] /= s
  return v
}

// ---------- measuring ----------
const pct = (a: number[], p: number) => a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))]
function time(fn: (i: number) => unknown, runs = RUNS) {
  for (let i = 0; i < 5; i++) fn(i)
  const t: number[] = []
  for (let i = 0; i < runs; i++) {
    const s = performance.now()
    fn(i)
    t.push(performance.now() - s)
  }
  t.sort((a, b) => a - b)
  return { p50: pct(t, 50), p95: pct(t, 95), max: t[t.length - 1] }
}
const f = (x: number) => (x < 10 ? x.toFixed(2) : x.toFixed(1)).padStart(8)
function row(label: string, t: { p50: number; p95: number; max: number }, extra = '') {
  console.log(`  ${label.padEnd(34)}${f(t.p50)}${f(t.p95)}${f(t.max)}  ${extra}${t.p95 > 50 ? '  <-- P95 > 50 ms' : ''}`)
}
const header = () => console.log(`  ${'case'.padEnd(34)}${'P50 ms'.padStart(8)}${'P95 ms'.padStart(8)}${'max ms'.padStart(8)}  avg results / correct`)
function phase<T>(name: string, fn: () => T): T {
  const c0 = process.cpuUsage()
  const w0 = performance.now()
  const out = fn()
  report(name, c0, w0)
  return out
}
function report(name: string, c0: NodeJS.CpuUsage, w0: number) {
  const c = process.cpuUsage(c0)
  const w = performance.now() - w0
  console.log(`  [${name}] wall ${(w / 1000).toFixed(1)} s, cpu ${((c.user + c.system) / 1e6).toFixed(1)} s (${Math.round(((c.user + c.system) / 1000 / w) * 100)}%), rss ${MB(process.memoryUsage().rss)}, heap ${MB(process.memoryUsage().heapUsed)}`)
}

// ---------- file search cases ----------
type Case = { label: string; make: (i: number) => FileSearchParams; ok?: (p: FileSearchParams, res: ReturnType<typeof searchFiles>) => boolean }
const alpha = (name: string) => name.replace(/\.[^.]+$/, '').split(/[ _-]/).filter((w) => /^[a-z]+$/i.test(w))

function cases(s: Built): Case[] {
  const names = s.samples.map((x) => x.name)
  const wordsOf = names.flatMap(alpha)
  const long = wordsOf.filter((w) => w.length >= 6)
  const at = <T>(a: T[], i: number) => a[i % a.length]
  const txt = s.chunkTexts.map((t) => t.split(' '))
  const topNames = TOPS
  const dateWin = (i: number) => {
    const a = Date.now() - (1 + (i % 4)) * 365 * 86400_000
    return { kind: 'date', field: 'modified', after: a, before: a + 365 * 86400_000 } as FileFilter
  }
  const rare = VOCAB.slice(3000)
  const common = VOCAB.slice(0, 20)
  const typo = (w: string, i: number) => (i % 2 ? w.slice(0, 2) + w.slice(3) : w.slice(0, 2) + w[3] + w[2] + w.slice(4))
  return [
    { label: 'exact name', make: (i) => ({ query: at(names, i * 7) }), ok: (p, res) => res.results[0]?.name.toLowerCase() === p.query.toLowerCase() },
    ...[2, 4, 8].map((n): Case => ({ label: `prefix ${n} letters`, make: (i) => ({ query: at(names, i * 5 + 1).slice(0, n) }), ok: (p, res) => res.results[0]?.name.toLowerCase().startsWith(p.query.trim().toLowerCase()) })),
    { label: 'substring (5 letters mid-word)', make: (i) => ({ query: at(long, i * 3).slice(1, 6) }), ok: (p, res) => !!res.results[0]?.name.toLowerCase().includes(p.query.toLowerCase()) },
    { label: 'two-word name', make: (i) => { const w = alpha(at(names.filter((n) => alpha(n).length > 1), i * 3)); return { query: `${w[0]} ${w[1]}` } }, ok: (p, res) => { const [a, b] = p.query.toLowerCase().split(' '); const n = res.results[0]?.name.toLowerCase() ?? ''; return n.includes(a) && n.includes(b) } },
    { label: 'very common word (name+content)', make: (i) => ({ query: common[i % 4] }), ok: (_p, res) => res.results.length > 0 },
    { label: '2-letter substring', make: (i) => ({ query: at(long, i * 11).slice(2, 4) }), ok: (_p, res) => res.results.length > 0 },
    { label: 'fuzzy typo', make: (i) => ({ query: typo(at(long, i * 13), i) }), ok: (_p, res) => res.results.length > 0 },
    { label: 'content word, rare', make: (i) => ({ query: rare[(i * 37) % rare.length] }), ok: (_p, res) => res.results.length > 0 },
    { label: 'content word, common', make: (i) => ({ query: common[4 + (i % 12)] }), ok: (_p, res) => res.results.length > 0 },
    { label: 'quoted phrase (3 words)', make: (i) => { const t = at(txt, i); const k = (i * 7) % 70; return { query: `"${t.slice(k, k + 3).join(' ')}"` } }, ok: (_p, res) => res.results.length > 0 },
    { label: 'type filter only (pdf)', make: () => ({ query: '', filters: [{ kind: 'type', value: 'pdf' }] }), ok: (_p, res) => res.results.length > 0 && res.results.every((x) => x.family === 'pdf') && res.results.every((x, i, a) => !i || a[i - 1].modifiedAt >= x.modifiedAt) },
    { label: 'type + date + text', make: (i) => ({ query: at(long, i * 5), filters: [{ kind: 'type', value: 'document' }, dateWin(i)] }), ok: (_p, res) => res.results.every((x) => x.family === 'document') },
    { label: 'folder (absolute path) + text', make: (i) => ({ query: at(long, i * 9), filters: [{ kind: 'folder', value: `C:${sep}Library${sep}${topNames[i % 12]}` }] }), ok: (p, res) => res.results.every((x) => x.path.startsWith((p.filters![0] as { value: string }).value + sep)) },
    { label: '"in X folder" wording + text', make: (i) => ({ query: `${at(long, i * 9)} in ${topNames[i % 12]} folder` }), ok: (_p, res) => res.filters.some((x) => x.kind === 'folder') && res.results.every((x) => x.path.includes(`${sep}${res.filters.find((y) => y.kind === 'folder')!.value}${sep}`)) },
    { label: 'empty query', make: () => ({ query: '' }), ok: (_p, res) => res.results.length === 100 && res.results.every((x, i, a) => !i || a[i - 1].modifiedAt >= x.modifiedAt) },
  ] as Case[]
}

function runFileSearch(s: Built) {
  header()
  for (const c of cases(s)) {
    let n = 0
    let good = 0
    const t = time((i) => {
      const p = c.make(i)
      const res = searchFiles(s.db, p)
      n += res.results.length
      if (!c.ok || c.ok(p, res)) good++
    })
    const total = RUNS + 5
    row(c.label, t, `${(n / total).toFixed(0).padStart(4)} results, correct ${good}/${total}`)
  }
}

// search() is async; time it with awaits.
async function timeAsync(fn: (i: number) => Promise<unknown>, runs = RUNS) {
  for (let i = 0; i < 5; i++) await fn(i)
  const t: number[] = []
  for (let i = 0; i < runs; i++) {
    const s = performance.now()
    await fn(i)
    t.push(performance.now() - s)
  }
  t.sort((a, b) => a - b)
  return { p50: pct(t, 50), p95: pct(t, 95), max: t[t.length - 1] }
}

const stubEmbedder = (seed: number): Embedder => {
  const r = prng(seed)
  const g = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r())
  return { id: 'stub', dims: 384, strongCosine: 0.5, floor: 0, embed: async (t) => t.map(() => unit(384, g)) }
}

async function researchCases(s: Built, label: string, embedder?: Embedder, vectors?: VectorIndex) {
  const names = s.samples.filter((x) => x.indexed).map((x) => x.name)
  const o = { record: false, embedder, vectors }
  let top = 0
  const a = await timeAsync(async (i) => {
    const q = names[(i * 7) % names.length]
    const res = await search(s.db, q, o)
    if (res.results[0]?.name.toLowerCase() === q.toLowerCase()) top++
  })
  row(`${label} exact name`, a, `exact ranked first ${top}/${RUNS + 5}`)
  const b = await timeAsync((i) => search(s.db, VOCAB[i % 4], o))
  row(`${label} common word`, b)
  const c = await timeAsync((i) => search(s.db, VOCAB[3000 + ((i * 37) % 2000)], o))
  row(`${label} rare content word`, c)
}

// ---------- explain ----------
function explain(s: Built) {
  const r = s.samples.find((x) => x.indexed)!.name
  const w = alpha(r)[0] ?? 'foo'
  const COLS = 'd.id, d.uid, d.path, d.name, d.ext, d.family, d.size, d.modified_at, d.created_at, d.status'
  const dir = `C:${sep}Library${sep}Taxes`
  const like = `%${sep}Taxes${sep}%`
  const stmts: [string, string, unknown[]][] = [
    ['1 name prefix (+type filter)', `select ${COLS} from documents d indexed by documents_name where d.name >= ? collate nocase and d.name < ? collate nocase and d.family = ? limit 1000`, [r, `${r}\u{10ffff}`, 'pdf']],
    ['2 name trigram (+folder range)', `select ${COLS} from names_fts f cross join documents d on d.id = f.rowid where names_fts match ? and d.path > ? and d.path < ? order by f.rowid desc limit 1000`, [`"${w}"`, dir + sep, dir + '\\' .replace('\\', ']')]],
    ['2b name trigram (+folder LIKE)', `select ${COLS} from names_fts f cross join documents d on d.id = f.rowid where names_fts match ? and d.path like ? escape '!' order by f.rowid desc limit 1000`, [`"${w}"`, like]],
    ['2c name LIKE (words under 3 letters)', `select ${COLS} from documents d where 1 and d.name like ? escape '!' limit 1000`, ['%ab%']],
    ['3 content', `select ${COLS}, c.content, c.page, bm25(chunks_fts, 1.0, 0.5) s from chunks_fts cross join chunks c on c.id = chunks_fts.rowid cross join documents d on d.id = c.document_id where chunks_fts match ? limit 1000`, [`"${w}"`]],
    ['4 empty query, type filter', `select ${COLS} from documents d where 1 and d.family = ? order by d.modified_at desc limit 101`, ['pdf']],
    ['4b empty query, no filter', `select ${COLS} from documents d where 1 order by d.modified_at desc limit 101`, []],
    ['4c empty, type + date', `select ${COLS} from documents d where 1 and d.family = ? and d.modified_at >= ? and d.modified_at < ? order by d.modified_at desc limit 101`, ['pdf', 0, Date.now()]],
    ['4d empty, folder range', `select ${COLS} from documents d where 1 and d.path > ? and d.path < ? order by d.modified_at desc limit 101`, [dir + sep, dir + ']']],
    ['5 folderExists', "select 1 from documents where path like ? escape '!' limit 1", [like]],
    ['6 fuzzy vocab', 'select term, doc from name_vocab where length(term) between ? and ?', [5, 7]],
    ['7 fuzzy name_words', `select ${COLS} from name_words f cross join documents d on d.id = f.rowid where name_words match ? order by f.rowid desc limit 1000`, [`("${w}"* OR "${w}")`]],
    ['R1 research exact name', "select id from documents where status in ('indexed', 'skipped') and name = ? collate nocase union select id from documents where status in ('indexed', 'skipped') and name >= ? || '.' collate nocase and name < ? || '/' collate nocase and length(name) = length(?) + length(ext) + 1", [w, w, w, w]],
    ['R2 research name trigram', "select f.rowid id from names_fts f join documents d on d.id = f.rowid where names_fts match ? and d.status not in ('pending', 'listed') order by bm25(names_fts) limit 100", [`"${w}"`]],
    ['R3 research keyword bm25', 'select rowid id, bm25(chunks_fts, 1.0, 0.5) s from chunks_fts where chunks_fts match ? order by s limit 100', [`"${w}"`]],
  ]
  for (const [label, sql, args] of stmts) {
    console.log(`  ${label}`)
    try {
      for (const p of s.db.prepare(`explain query plan ${sql}`).all(...(args as never[])) as { detail: string }[]) console.log(`      ${p.detail}`)
    } catch (e) {
      console.log(`      (explain failed: ${(e as Error).message})`)
    }
  }
}

// ---------- main ----------
const dbs: string[] = []
console.log(`Machine: ${cpus()[0].model.trim()} x${cpus().length}, ${(totalmem() / 2 ** 30).toFixed(1)} GB RAM, ${process.platform} ${process.arch}, node ${process.version}`)
console.log(`Synthetic data (seeded). Warm, in-process, ${RUNS} timed runs per case after 5 warm-ups. Temp dir: ${root}\n`)
try {
  for (const n of sizes) {
    console.log(`=== ${n.toLocaleString()} files ===`)
    const file = join(root, `lib-${n}.db`)
    dbs.push(file)
    const chunks = Math.min(100_000, Math.floor(n / 5))
    const s = phase('build', () => buildLibrary(file, n, chunks))
    s.db.exec('pragma wal_checkpoint(TRUNCATE)')
    console.log(`  db file ${MB(statSync(file).size)}\n`)
    s.db.exec('analyze')
    console.log('File discovery (searchFiles):')
    phase('searches', () => runFileSearch(s))
    console.log('\nResearch search(), no embedder:')
    header()
    await researchCases(s, 'no embedder,', undefined, undefined)
    if (n === sizes[sizes.length - 1]) {
      console.log('\nexplain query plan (statements copied from filesearch.ts / search.ts):')
      explain(s)
    }
    s.db.close()
    console.log()
  }

  console.log('=== Semantic scoring: 50,000 chunks, 384-d random unit vectors ===')
  const vfile = join(root, 'vec.db')
  const v = phase('build', () => buildLibrary(vfile, 50_000, 50_000, true))
  const vi = new VectorIndex()
  const q = (() => { const r = prng(5); const g = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()); return unit(384, g) })()
  const b0 = performance.now()
  vi.search(v.db, 'stub', q, 100)
  console.log(`  VectorIndex first build + search (reads 50k blobs from SQLite): ${(performance.now() - b0).toFixed(0)} ms, ${vi.size.toLocaleString()} vectors`)
  const r = prng(6)
  const g = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r())
  const qs = Array.from({ length: 70 }, () => unit(384, g))
  header()
  row('VectorIndex.search top-100 (warm)', time((i) => vi.search(v.db, 'stub', qs[i % qs.length], 100)), 'query embedding NOT included')
  await researchCases(v, 'hybrid (stub embedder),', stubEmbedder(3), vi)
  v.db.close()

  console.log('\n=== Catalogue throughput: 20,000 tiny real files (unsupported ext, no content read) ===')
  const lib = join(root, 'files')
  const c0 = performance.now()
  for (let d = 0; d < 100; d++) {
    const dir = join(lib, `d${String(d).padStart(3, '0')}`)
    mkdirSync(dir, { recursive: true })
    for (let i = 0; i < 200; i++) writeFileSync(join(dir, `file ${d}-${i}.zip`), 'x')
  }
  console.log(`  created 20,000 files in ${((performance.now() - c0) / 1000).toFixed(1)} s (not part of the measurement)`)
  const cdb = openDb(join(root, 'cat.db'))
  await addFolder(cdb, lib)
  for (const label of ['first run', 'second run, unchanged']) {
    const cu = process.cpuUsage()
    const w = performance.now()
    await indexAll(cdb)
    report(`indexAll ${label}`, cu, w)
    console.log(`      ${Math.round(20_000 / ((performance.now() - w) / 1000)).toLocaleString()} files/s; documents in db: ${(cdb.prepare('select count(*) n from documents').get() as { n: number }).n}`)
  }
  cdb.close()
} finally {
  rmSync(root, { recursive: true, force: true })
  console.log(`\nTemp dir removed: ${root}`)
}
