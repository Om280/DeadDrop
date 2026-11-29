/**
 * Document-similarity benchmark on synthetic clustered 384-d unit vectors (seeded). Usage:
 *   node --disable-warning=ExperimentalWarning core/scripts/bench-similar.ts [2000 20000 100000]
 * Numbers are warm, in-process; the temp database is removed at the end.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { cpus, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { openDb, toBlob } from '../src/db.ts'
import { similarDocuments } from '../src/similar.ts'

const sizes = process.argv.slice(2).map(Number).filter((n) => n > 0)
if (!sizes.length) sizes.push(2000, 20_000, 100_000)
const DIM = 384
const RUNS = 15
const CLUSTERS = 200
const PER_DOC = 20
const dir = mkdtempSync(join(tmpdir(), 'deaddrop-simbench-'))

let a = 12345
const rnd = () => {
  a = (a + 0x6d2b79f5) >>> 0
  let t = a
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296 * 2 - 1
}
const norm = (v: Float32Array) => {
  let n = 0
  for (const x of v) n += x * x
  n = Math.sqrt(n)
  return v.map((x) => x / n)
}
const centers = Array.from({ length: CLUSTERS }, () => norm(Float32Array.from({ length: DIM }, rnd)))
const chunkVec = (c: number) => norm(centers[c].map((x) => x + 0.04 * rnd()))
const pct = (xs: number[], p: number) => xs.slice().sort((x, y) => x - y)[Math.min(xs.length - 1, Math.floor(xs.length * p))]
const MB = (n: number) => `${Math.round(n / 1048576)} MB`

console.log(`machine: ${cpus()[0].model.trim()} x${cpus().length}, ${MB(totalmem())} RAM, node ${process.version}; synthetic 384-d, ${CLUSTERS} clusters, ${PER_DOC} chunks/doc, ${RUNS} runs`)
console.log('chunks   case            P50 ms   P95 ms   max block ms   rss')

try {
  for (const n of sizes) {
    const db = openDb(join(dir, `lib${n}.db`))
    db.exec("insert into folders(id, path, added_at) values (1, 'C:\\', 0)")
    const doc = db.prepare("insert into documents(folder_id, path, name, ext, family, mime, size, modified_at, status, uid) values (1, ?, ?, 'txt', 'text', 'text/plain', 1, 0, 'indexed', ?)")
    const chunk = db.prepare("insert into chunks(document_id, ordinal, content, source, vector, model_id) values (?, ?, ?, 'text', ?, 'bench')")
    const text = 'Synthetic passage text that is long enough to be compared by the similarity search.'
    db.exec('begin')
    const docs = Math.ceil(n / PER_DOC)
    for (let d = 0; d < docs; d++) {
      const id = Number(doc.run(`C:\\d${d}.txt`, `d${d}.txt`, `u${d}`).lastInsertRowid)
      const c = d % CLUSTERS
      for (let i = 0; i < PER_DOC; i++) chunk.run(id, i, text, toBlob(chunkVec(i % 4 === 0 ? (c + 1) % CLUSTERS : c)))
    }
    // One 1000-chunk source spanning many topics.
    const big = Number(doc.run('C:\\big.txt', 'big.txt', 'big').lastInsertRowid)
    for (let i = 0; i < 1000; i++) chunk.run(big, i, text, toBlob(chunkVec(i % CLUSTERS)))
    db.exec('commit')
    const total = docs * PER_DOC + 1000

    for (const [label, uids] of [['1 source', ['u0']], ['5 sources', ['u0', 'u1', 'u2', 'u3', 'u4']], ['1000-chunk src', ['big']]] as const) {
      const o = { uids: [...uids], modelId: 'bench', floor: 0.5, strongCosine: 0.8 }
      await similarDocuments(db, o)
      const h = monitorEventLoopDelay({ resolution: 1 })
      h.enable()
      const ms: number[] = []
      for (let i = 0; i < RUNS; i++) {
        const t = performance.now()
        await similarDocuments(db, o)
        ms.push(performance.now() - t)
      }
      h.disable()
      console.log(`${String(total).padEnd(8)} ${label.padEnd(15)} ${pct(ms, 0.5).toFixed(0).padStart(6)}   ${pct(ms, 0.95).toFixed(0).padStart(6)}   ${(h.max / 1e6).toFixed(0).padStart(12)}   ${MB(process.memoryUsage().rss)}`)
    }
    db.close()
  }
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
