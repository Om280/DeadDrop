import { type Db } from './db.ts'
import type { FileFamily } from './types.ts'

const MAX_REPS_PER_SOURCE = 16
const MAX_REPS_TOTAL = 48
const MIN_CHARS = 40 // shorter passages (headings, page numbers) match everything and distort rankings
const DUPLICATE_COS = 0.97 // a passage this close to an already chosen one adds no topic
/**
 * Passage cosines sit at a different level in every library (measured on real text with BGE: unrelated READMEs 0.69,
 * a related pair of short notes 0.62), so what is kept is judged against the best match, not a fixed floor alone.
 */
const MARGIN = 0.1
const PAGE = 500 // chunks per batch, then yield; about 20 ms of dot products at 48 representatives

export interface SimilarPair {
  cosine: number
  source: { uid: string; name: string; chunkId: number; page?: number; heading?: string; text: string }
  target: { chunkId: number; page?: number; heading?: string; text: string }
}
export interface SimilarDocument {
  uid: string
  documentId: number
  name: string
  path: string
  ext: string
  family: FileFamily
  score: number
  confidence: 'strong' | 'weak'
  matchedPassages: number
  sourcePassages: number
  pairs: SimilarPair[]
  explanation: string
}
export interface SimilarSkipped {
  uid: string
  name: string
  reason: 'no-vectors' | 'other-model' | 'missing'
}

interface Rep {
  uid: string
  name: string
  chunkId: number
  page?: number
  heading?: string
  text: string
  vec: Float32Array
}
interface Hit {
  cos: Float32Array // best cosine per representative, -1 = no match at or above the floor
  chunk: Int32Array
}

const dot = (a: Float32Array, b: Float32Array) => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

/** Max-min (farthest-point) selection starting at the most central passage, so each topic of a document keeps a representative. */
function representatives(vecs: Float32Array[], max: number): number[] {
  const n = vecs.length
  const centroid = new Float32Array(vecs[0].length)
  for (const v of vecs) for (let i = 0; i < v.length; i++) centroid[i] += v[i]
  let first = 0
  let best = -Infinity
  vecs.forEach((v, i) => {
    const s = dot(v, centroid)
    if (s > best) {
      best = s
      first = i
    }
  })
  const picked = [first]
  const nearest = vecs.map((v) => dot(v, vecs[first])) // highest cosine to any picked passage
  while (picked.length < max) {
    let next = -1
    for (let i = 0; i < n; i++) if (nearest[i] < DUPLICATE_COS && (next < 0 || nearest[i] < nearest[next])) next = i
    if (next < 0) break
    picked.push(next)
    for (let i = 0; i < n; i++) nearest[i] = Math.max(nearest[i], dot(vecs[i], vecs[next]))
  }
  return picked
}

/**
 * Document score from the best cosine per source passage (c, only those at or above floor):
 * the mean of the top three is dominated by the strongest topical match, so one strong
 * topic still surfaces; a small bonus (max 0.03) rewards covering several passages; and a
 * log-size penalty (0.06 at 1000 chunks) offsets the extra chances a long document gets to
 * contain one lucky chunk, so size alone cannot win.
 */
function scoreOf(c: number[], chunks: number): number {
  const top = c.slice().sort((a, b) => b - a)
  const top3 = top.slice(0, 3)
  const base = (top[0] + top3.reduce((s, x) => s + x, 0) / top3.length) / 2
  const bonus = (0.03 * (Math.min(top.length, 4) - 1)) / 3
  const penalty = 0.01 * Math.log2(1 + chunks / 16)
  return Math.min(1, Math.max(0, base + bonus - penalty))
}

/** Passages of a file that is not in the index: compared like a document's, never stored. */
export interface OutsideSource {
  name: string
  chunks: { text: string; page?: number; heading?: string; vec: Float32Array }[]
}

export async function similarDocuments(
  db: Db,
  o: { uids: string[]; modelId: string; floor: number; strongCosine: number; limit?: number; signal?: AbortSignal; outside?: OutsideSource[]; exclude?: Set<number> },
): Promise<{ results: SimilarDocument[]; skipped: SimilarSkipped[]; tookMs: number }> {
  const uids = new Set(o.uids)
  if (uids.size + (o.outside?.length ?? 0) > MAX_REPS_TOTAL) throw new Error(`Choose at most ${MAX_REPS_TOTAL} documents`) // each needs a representative
  const t0 = performance.now()
  const skipped: SimilarSkipped[] = []
  const limit = o.limit ?? 20
  const done = (results: SimilarDocument[]) => ({ results, skipped, tookMs: Math.round(performance.now() - t0) })

  const sources: { id: number; uid: string; name: string }[] = []
  for (const uid of uids) {
    const d = db.prepare('select id, uid, name from documents where uid = ?').get(uid) as { id: number; uid: string; name: string } | undefined
    if (d) sources.push(d)
    else skipped.push({ uid, name: '', reason: 'missing' })
  }

  // Per source: usable vectors of the requested model, all of one byte length.
  let bytes = 0
  const perSource: { src: (typeof sources)[number]; chunks: { id: number; page?: number; heading?: string; text: string; vec: Float32Array }[] }[] = []
  for (const src of sources) {
    o.signal?.throwIfAborted()
    const rows = db
      .prepare('select id, content, page, heading, vector, model_id from chunks where document_id = ? and vector is not null order by ordinal, id')
      .all(src.id) as { id: number; content: string; page: number | null; heading: string | null; vector: Uint8Array; model_id: string | null }[]
    const mine = rows.filter((r) => r.model_id === o.modelId && r.vector.byteLength > 0 && r.vector.byteLength % 4 === 0)
    if (!bytes && mine.length) bytes = mine[0].vector.byteLength
    const chunks = []
    for (const r of mine) {
      if (r.vector.byteLength !== bytes || r.content.length < MIN_CHARS) continue
      const vec = new Float32Array(r.vector.buffer.slice(r.vector.byteOffset, r.vector.byteOffset + bytes))
      if (!Number.isFinite(dot(vec, vec))) continue
      chunks.push({ id: r.id, page: r.page ?? undefined, heading: r.heading ?? undefined, text: r.content, vec })
    }
    if (chunks.length) perSource.push({ src, chunks })
    else skipped.push({ uid: src.uid, name: src.name, reason: rows.length && !mine.length ? 'other-model' : 'no-vectors' })
  }
  // Outside files join as sources with no row of their own (a negative id excludes nothing).
  o.outside?.forEach((f, i) => {
    const chunks = f.chunks.filter((c) => c.text.length >= MIN_CHARS && (!bytes || c.vec.length * 4 === bytes))
    if (!chunks.length) return
    bytes ||= chunks[0].vec.length * 4
    perSource.push({ src: { id: -1 - i, uid: '', name: f.name }, chunks: chunks.map((c) => ({ id: -1, ...c })) })
  })
  if (!perSource.length) return done([])

  const perCap = Math.min(MAX_REPS_PER_SOURCE, Math.max(1, Math.floor(MAX_REPS_TOTAL / perSource.length)))
  const reps: Rep[] = perSource.flatMap(({ src, chunks }) =>
    representatives(chunks.map((c) => c.vec), perCap).map((i) => ({ uid: src.uid, name: src.name, chunkId: chunks[i].id, page: chunks[i].page, heading: chunks[i].heading, text: chunks[i].text, vec: chunks[i].vec })),
  )
  const R = reps.length
  const dims = bytes / 4
  const excluded = new Set([...sources.map((s) => s.id), ...(o.exclude ?? [])])

  // One pass over every other chunk: keep the best chunk per (document, representative).
  const hits = new Map<number, Hit>()
  const seen = new Map<number, number>() // valid chunks per document, for the size penalty
  const page = db.prepare(
    'select id, document_id, vector from chunks where id > ? and model_id = ? and vector is not null and length(vector) = ? and length(content) >= ? order by id limit ?',
  )
  const scratch = new Float32Array(dims)
  const raw = new Uint8Array(scratch.buffer)
  for (let after = 0; ; ) {
    o.signal?.throwIfAborted()
    const rows = page.all(after, o.modelId, bytes, MIN_CHARS, PAGE) as { id: number; document_id: number; vector: Uint8Array }[]
    for (const r of rows) {
      if (excluded.has(r.document_id)) continue
      raw.set(r.vector)
      seen.set(r.document_id, (seen.get(r.document_id) ?? 0) + 1)
      let h = hits.get(r.document_id)
      for (let k = 0; k < R; k++) {
        const s = dot(scratch, reps[k].vec)
        if (!(s >= o.floor)) continue // also rejects NaN from a corrupt blob
        if (!h) {
          h = { cos: new Float32Array(R).fill(-1), chunk: new Int32Array(R) }
          hits.set(r.document_id, h)
        }
        if (s > h.cos[k]) {
          h.cos[k] = s
          h.chunk[k] = r.id
        }
      }
    }
    if (rows.length < PAGE) break
    after = rows[rows.length - 1].id
    await new Promise<void>((r) => setImmediate(r))
  }
  o.signal?.throwIfAborted()

  const scored = [...hits].map(([documentId, h]) => {
    const matched = [...h.cos].filter((c) => c >= 0)
    return { documentId, h, matched: matched.length, best: Math.max(...matched), score: scoreOf(matched, seen.get(documentId) ?? 0) }
  })
  const closest = Math.max(...scored.map((s) => s.best)) - MARGIN
  const info = db.prepare('select uid, name, path, ext, family from documents where id = ?')
  // Indexing can remove or re-read a document between batches: what is gone simply drops out.
  const named = scored.flatMap((s) => {
    if (s.best < closest) return []
    const d = info.get(s.documentId) as { uid: string; name: string; path: string; ext: string; family: FileFamily } | undefined
    return d ? [{ ...s, d }] : []
  })
  named.sort((a, b) => b.score - a.score || (a.d.name < b.d.name ? -1 : a.d.name > b.d.name ? 1 : 0) || (a.d.uid < b.d.uid ? -1 : 1))

  const chunk = db.prepare('select content, page, heading from chunks where id = ?')
  const results: SimilarDocument[] = named.slice(0, limit).flatMap(({ documentId, h, matched, score, d }) => {
    const order = [...h.cos.keys()].filter((k) => h.cos[k] >= 0).sort((a, b) => h.cos[b] - h.cos[a] || a - b)
    const pairs: SimilarPair[] = order.slice(0, 3).flatMap((k) => {
      const t = chunk.get(h.chunk[k]) as { content: string; page: number | null; heading: string | null } | undefined
      if (!t) return []
      const s = reps[k]
      return [{
        cosine: h.cos[k],
        source: { uid: s.uid, name: s.name, chunkId: s.chunkId, page: s.page, heading: s.heading, text: s.text },
        target: { chunkId: h.chunk[k], page: t.page ?? undefined, heading: t.heading ?? undefined, text: t.content },
      }]
    })
    const top = pairs[0]
    if (!top) return []
    const where = top.target.page != null ? `, closest on page ${top.target.page}` : top.target.heading ? `, closest under "${top.target.heading}"` : ''
    return [{
      uid: d.uid,
      documentId,
      name: d.name,
      path: d.path,
      ext: d.ext,
      family: d.family,
      score,
      confidence: h.cos[order[0]] >= o.strongCosine ? 'strong' : 'weak',
      matchedPassages: matched,
      sourcePassages: R,
      pairs,
      explanation: `Similar in meaning to ${matched} of ${R} ${R === 1 ? 'passage' : 'passages'}${where}.`,
    }]
  })
  return done(results)
}
