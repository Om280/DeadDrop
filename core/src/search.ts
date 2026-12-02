import { fromBlob, type Db } from './db.ts'
import type { Embedder, FileFamily, Passage, SearchResult } from './types.ts'

const RRF_K = 60
const CANDIDATES = 100
const SNIPPET_CHARS = 280
const STOP = new Set('a an and are as at be by find for from in into is it of on or that the this to was where which with i my me file files document notes'.split(' '))

export function terms(query: string): string[] {
  return [...new Set((query.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_-]*/gu) ?? []).filter((t) => !STOP.has(t)))]
}

export const ftsQuote = (t: string) => `"${t.replace(/"/g, '""')}"`

/** Exact in-memory vector scan of one embedding space. Rebuilt lazily after indexing changes `version`. */
export class VectorIndex {
  private ids = new Int32Array(0)
  private data = new Float32Array(0)
  private dims = 0
  private builtFor = -1
  version = 0
  private sql: string

  /** `sql` selects id and vector for one model. */
  constructor(sql = 'select id, vector from chunks where vector is not null and model_id = ?') {
    this.sql = sql
  }

  private build(db: Db, modelId: string) {
    const rows = db.prepare(this.sql).all(modelId) as { id: number; vector: Uint8Array }[]
    this.dims = rows.length ? rows[0].vector.byteLength / 4 : 0
    this.ids = new Int32Array(rows.length)
    this.data = new Float32Array(rows.length * this.dims)
    rows.forEach((r, i) => {
      this.ids[i] = r.id
      this.data.set(fromBlob(r.vector), i * this.dims)
    })
    this.builtFor = this.version
  }

  /** Top-k chunk ids by cosine (vectors are unit length, so a dot product). */
  search(db: Db, modelId: string, q: Float32Array, k: number, allow?: Set<number>): { id: number; score: number }[] {
    if (this.builtFor !== this.version) this.build(db, modelId)
    const n = this.ids.length
    const top: { id: number; score: number }[] = []
    for (let i = 0; i < n; i++) {
      if (allow && !allow.has(this.ids[i])) continue
      let s = 0
      const o = i * this.dims
      for (let j = 0; j < this.dims; j++) s += this.data[o + j] * q[j]
      if (top.length < k || s > top[top.length - 1].score) {
        top.push({ id: this.ids[i], score: s })
        top.sort((a, b) => b.score - a.score)
        if (top.length > k) top.pop()
      }
    }
    return top
  }

  get size() {
    return this.ids.length
  }

  /** How many vectors the space holds, as of the last change. */
  count(db: Db, modelId: string) {
    if (this.builtFor !== this.version) this.build(db, modelId)
    return this.ids.length
  }
}

/** Highlights for every occurrence of each term at a word start, case-insensitive. */
export function findTerms(text: string, ts: string[]): [number, number][] {
  const lower = text.toLowerCase()
  const out: [number, number][] = []
  for (const t of ts) {
    if (t.length < 2) continue
    for (let i = lower.indexOf(t); i >= 0; i = lower.indexOf(t, i + t.length)) {
      if (i === 0 || !/[\p{L}\p{N}]/u.test(lower[i - 1])) out.push([i, i + t.length])
    }
  }
  return out.sort((a, b) => a[0] - b[0])
}

/** Cuts the window with the most term hits out of stored chunk text. Never rewrites the text. */
export function snippet(content: string, ts: string[], max = SNIPPET_CHARS): { text: string; highlights: [number, number][] } {
  const flat = content.replace(/\s+/g, ' ').trim()
  const hits = findTerms(flat, ts)
  let start = 0
  if (flat.length > max && hits.length) {
    let best = 0
    for (let i = 0, j = 0; i < hits.length; i++) {
      while (hits[j][0] < hits[i][0] - max * 0.7) j++
      if (i - j + 1 > best) {
        best = i - j + 1
        start = Math.max(0, hits[j][0] - 40)
      }
    }
    const sp = flat.lastIndexOf(' ', start)
    start = sp > start - 30 && sp >= 0 ? sp + 1 : start
  }
  const end = Math.min(flat.length, start + max)
  const cut = flat.slice(start, end)
  const pre = start > 0 ? '…' : ''
  const text = pre + cut + (end < flat.length ? '…' : '')
  return { text, highlights: findTerms(text, ts) }
}

interface DocInfo {
  id: number
  path: string
  name: string
  ext: string
  family: FileFamily
  size: number
  modified_at: number
  indexed_at: number
  page_count: number | null
  chunk_count: number
}

export interface SearchOptions {
  embedder?: Embedder | null
  vectors?: VectorIndex
  /** Cosine at or above which a semantic-only hit counts as strong; below `floor` it is dropped. */
  strongCosine?: number
  floor?: number
  limit?: number
  /** Write the query to search_history (default true). Internal callers pass false. */
  record?: boolean
}

/**
 * Hybrid retrieval. Three retrievers rank candidates independently (BM25 over chunk text,
 * trigram over file names, cosine over chunk vectors); Reciprocal Rank Fusion combines the
 * document-level ranks because their raw scores are not comparable. An exact file-name match
 * is pinned first. Results carry which retrievers found them and a strong/weak confidence.
 */
/** A retrieved chunk ranked for synthesis: chunk-level RRF over keyword and semantic ranks. */
export interface EvidenceChunk {
  chunkId: number
  documentId: number
  score: number
  keyword: boolean
  cosine?: number
}

export async function search(
  db: Db,
  query: string,
  o: SearchOptions = {},
): Promise<{ results: SearchResult[]; tookMs: number; evidence: EvidenceChunk[] }> {
  const t0 = performance.now()
  const q = query.trim()
  const ts = terms(q)
  if (!q) return { results: [], tookMs: 0, evidence: [] }

  // chunk id -> document id lookups are batched below
  const keywordChunks = ts.length
    ? (db
        .prepare(`select rowid id, bm25(chunks_fts, 1.0, 0.5) s from chunks_fts where chunks_fts match ? order by s limit ${CANDIDATES}`)
        .all(ts.map(ftsQuote).join(' OR ')) as { id: number }[])
    : []

  const nameDocs: number[] = []
  // '.' to '/' spans exactly the names that continue with an extension, so both lookups stay in the name index.
  const exact = db
    .prepare(
      `select id from documents where status in ('indexed', 'skipped') and name = ? collate nocase
       union select id from documents where status in ('indexed', 'skipped') and name >= ? || '.' collate nocase and name < ? || '/' collate nocase and length(name) = length(?) + length(ext) + 1`,
    )
    .all(q, q, q, q) as { id: number }[]
  nameDocs.push(...exact.map((r) => r.id))
  const nameTerms = [q, ...ts].filter((t) => t.length >= 3)
  if (nameTerms.length) {
    const rows = db.prepare(`select f.rowid id from names_fts f join documents d on d.id = f.rowid where names_fts match ? and d.status not in ('pending', 'listed') order by bm25(names_fts) limit ${CANDIDATES}`).all(nameTerms.map(ftsQuote).join(' OR ')) as { id: number }[]
    for (const r of rows) if (!nameDocs.includes(r.id)) nameDocs.push(r.id)
  }

  let semanticChunks: { id: number; score: number }[] = []
  if (o.embedder && o.vectors) {
    const [qv] = await o.embedder.embed([q], 'query')
    semanticChunks = o.vectors.search(db, o.embedder.id, qv, CANDIDATES)
  }

  const chunkDoc = new Map<number, number>()
  const allChunkIds = [...keywordChunks.map((c) => c.id), ...semanticChunks.map((c) => c.id)]
  for (let i = 0; i < allChunkIds.length; i += 500) {
    const ids = allChunkIds.slice(i, i + 500)
    for (const r of db.prepare(`select id, document_id d from chunks where id in (${ids.map(() => '?').join(',')})`).all(...ids) as { id: number; d: number }[]) chunkDoc.set(r.id, r.d)
  }
  const docRanks = (chunkIds: number[]) => [...new Set(chunkIds.map((id) => chunkDoc.get(id)!).filter((d) => d !== undefined))]

  const kwDocs = docRanks(keywordChunks.map((c) => c.id))
  const floor = o.floor ?? 0
  const semKept = semanticChunks.filter((c) => c.score >= floor)
  const semDocs = docRanks(semKept.map((c) => c.id))
  const bestCos = new Map<number, number>()
  for (const c of semKept) {
    const d = chunkDoc.get(c.id)!
    if (!bestCos.has(d)) bestCos.set(d, c.score)
  }

  const fused = new Map<number, number>()
  for (const list of [kwDocs, nameDocs, semDocs]) list.forEach((d, rank) => fused.set(d, (fused.get(d) ?? 0) + 1 / (RRF_K + rank + 1)))
  const exactIds = new Set(exact.map((r) => r.id))
  const ranked = [...fused.entries()]
    .sort((a, b) => Number(exactIds.has(b[0])) - Number(exactIds.has(a[0])) || b[1] - a[1])
    .slice(0, o.limit ?? 30)
    .map(([d]) => d)

  const kwSet = new Set(kwDocs)
  const nameSet = new Set(nameDocs)
  const semSet = new Set(semDocs)
  const getDoc = db.prepare('select id, path, name, ext, family, size, modified_at, indexed_at, page_count, chunk_count from documents where id = ?')
  const chunkRank = new Map<number, number>()
  ;[...keywordChunks.map((c) => c.id), ...semKept.map((c) => c.id)].forEach((id, i) => !chunkRank.has(id) && chunkRank.set(id, i))
  const docChunks = db.prepare('select id, content, page, heading, source from chunks where document_id = ? order by ordinal')

  const results: SearchResult[] = ranked.map((id) => {
    const d = getDoc.get(id) as unknown as DocInfo
    const chunks = docChunks.all(id) as { id: number; content: string; page: number | null; heading: string | null; source: 'text' | 'ocr' }[]
    const best = chunks
      .filter((c) => chunkRank.has(c.id))
      .sort((a, b) => chunkRank.get(a.id)! - chunkRank.get(b.id)!)
      .slice(0, 3)
    const passages: Passage[] = (best.length ? best : chunks.slice(0, 1)).map((c) => ({
      ...snippet(c.content, ts),
      ...(c.page != null ? { page: c.page } : {}),
      ...(c.heading ? { heading: c.heading } : {}),
      source: c.source,
    }))
    const strong = kwSet.has(id) || nameSet.has(id) || (bestCos.get(id) ?? 0) >= (o.strongCosine ?? Infinity)
    return {
      documentId: String(d.id),
      path: d.path,
      name: d.name,
      ext: d.ext,
      family: d.family,
      sizeBytes: d.size,
      modifiedAt: d.modified_at,
      indexedAt: d.indexed_at,
      ...(d.page_count != null ? { pageCount: d.page_count } : {}),
      chunkCount: d.chunk_count,
      retrievers: { semantic: semSet.has(id), keyword: kwSet.has(id), filename: nameSet.has(id) },
      confidence: strong ? 'strong' : 'weak',
      passages,
    }
  })

  if (o.record !== false) db.prepare('insert into search_history(query, searched_at, result_count) values (?, ?, ?)').run(q, Date.now(), results.length)
  // Chunk-level evidence for answers: fuse each chunk's keyword and semantic ranks, keep chunks of ranked documents.
  const inRanked = new Set(ranked)
  const ev = new Map<number, EvidenceChunk>()
  keywordChunks.forEach((c, i) => {
    const d = chunkDoc.get(c.id)
    if (d !== undefined && inRanked.has(d)) ev.set(c.id, { chunkId: c.id, documentId: d, score: 1 / (RRF_K + i + 1), keyword: true })
  })
  semKept.forEach((c, i) => {
    const d = chunkDoc.get(c.id)
    if (d === undefined || !inRanked.has(d)) return
    const e = ev.get(c.id) ?? { chunkId: c.id, documentId: d, score: 0, keyword: false }
    e.score += 1 / (RRF_K + i + 1)
    e.cosine = c.score
    ev.set(c.id, e)
  })
  const evidence = [...ev.values()].sort((a, b) => b.score - a.score)
  return { results, tookMs: Math.round(performance.now() - t0), evidence }
}
