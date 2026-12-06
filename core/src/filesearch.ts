/**
 * File Discovery: finds files by name, details and text. Synchronous and model-free; meaning-based
 * matches are a separate call (`relatedFiles`) that the fast results never wait for.
 */
import { sep } from 'node:path'
import type { Db } from './db.ts'
import { parseQuery } from './query.ts'
import { similarDocuments, type OutsideSource } from './similar.ts'
import { ftsQuote, snippet, terms, type VectorIndex } from './search.ts'
import type { Embedder, FileFilter, FileReason, FileResult, FileSearchOk, FileSearchParams, SimilarFilesResult, SimilarPassage } from './types.ts'

const LIMIT = 100
/** What a list asks for with `limit`: the Library's "show more". */
const MAX_LIMIT = 1000
/** Most matches read per retriever. Very common words stop here instead of visiting the whole index. */
const CANDIDATES = 1000
/** Joining words in a request; ignored when matching unless the query is nothing else. */
const JOINING = new Set('a an the and or of in on for to with about containing contains that which some called named file files my'.split(' '))

interface Row {
  id: number
  uid: string
  path: string
  name: string
  ext: string
  family: FileResult['family']
  size: number
  modified_at: number
  created_at: number | null
  status: FileResult['content']
  error: string | null
}
interface Hit {
  row: Row
  score: number
  reasons: Set<FileReason>
  resembles?: string
  chunk?: { content: string; page: number | null; source?: string }
}
const COLS = 'd.id, d.uid, d.path, d.name, d.ext, d.family, d.size, d.modified_at, d.created_at, d.status, d.error'
const SCORE: Record<FileReason, number> = { 'name-exact': 100, 'name-prefix': 80, name: 60, phrase: 55, path: 45, content: 40, 'name-fuzzy': 25, 'content-some': 15, semantic: 10, visual: 10 }
/** At or above this a match is strong: every word was found, not just some or something similar. */
const STRONG = SCORE.content

const escapeLike = (s: string) => s.replace(/[!%_]/g, '!$&')
const folderPattern = (name: string) => `%${sep}${escapeLike(name.replace(/[\\/]+/g, sep))}${sep}%`

function where(filters: FileFilter[]): { sql: string; args: (string | number)[] } {
  const sql: string[] = []
  const args: (string | number)[] = []
  const add = (s: string, ...a: (string | number)[]) => {
    sql.push(`and ${s}`)
    args.push(...a)
  }
  const types = filters.flatMap((f) => (f.kind === 'type' ? [f.value] : [])) // several types: any of them
  if (types.length) add(`d.family in (${types.map(() => '?').join(',')})`, ...types)
  for (const f of filters) {
    if (f.kind === 'type') continue
    if (f.kind === 'ext') add('d.ext = ?', f.value.toLowerCase())
    else if (f.kind === 'date') {
      const col = f.field === 'created' ? 'd.created_at' : 'd.modified_at'
      if (f.after !== undefined) add(`${col} >= ?`, f.after)
      if (f.before !== undefined) add(`${col} < ?`, f.before)
    } else if (/^([a-z]:|[\\/])/i.test(f.value)) {
      const dir = f.value.replace(/[\\/]+$/, '')
      add('d.path > ? and d.path < ?', dir + sep, dir + String.fromCharCode(sep.charCodeAt(0) + 1))
    } else {
      add("d.path like ? escape '!'", folderPattern(f.value))
    }
  }
  return { sql: sql.join(' '), args }
}

/** Query wording, with the user's own filters replacing parsed ones of the same kind. */
function resolve(db: Db, p: FileSearchParams) {
  const parsed = parseQuery(p.query, {
    literal: p.literal,
    // shortcut: scans paths for a folder of that name, only when the wording asks for one; index folders if 1M+ files make it slow.
    folderExists: (name) => !!db.prepare("select 1 from documents where path like ? escape '!' limit 1").get(folderPattern(name)),
  })
  const group = (f: FileFilter) => (f.kind === 'ext' ? 'type' : f.kind)
  const manual = p.filters ?? []
  const filters = [...manual, ...parsed.filters.filter((f) => !manual.some((m) => group(m) === group(f)))]
  return { ...parsed, filters }
}

function toResult(h: Hit, ts: string[]): FileResult {
  const r = h.row
  return {
    documentId: String(r.id),
    uid: r.uid,
    path: r.path,
    name: r.name,
    ext: r.ext,
    family: r.family,
    sizeBytes: r.size,
    modifiedAt: r.modified_at,
    createdAt: r.created_at,
    content: r.status,
    ...(r.error ? { note: r.error } : {}),
    // "Starts with" already says "contains", and "all words" already says "some".
    reasons: [...h.reasons].filter((x) => x !== 'content-some' || h.reasons.size === 1).filter((x) => x !== 'name' || !(h.reasons.has('name-exact') || h.reasons.has('name-prefix'))).sort((a, b) => SCORE[b] - SCORE[a]),
    confidence: h.score >= STRONG || !h.reasons.size ? 'strong' : 'weak',
    ...(h.resembles ? { resembles: h.resembles } : {}),
    ...(h.chunk ? { snippet: { ...snippet(h.chunk.content, ts, 200), ...(h.chunk.page != null ? { page: h.chunk.page } : {}), ...(h.chunk.source === 'ocr' ? { source: 'ocr' as const } : {}) } } : {}),
  }
}

export function searchFiles(db: Db, params: FileSearchParams): FileSearchOk {
  const t0 = performance.now()
  const limit = params.limit ?? LIMIT
  const { text, phrases, filters } = resolve(db, params)
  const w = where(filters)
  const hits = new Map<number, Hit>()
  const add = (row: Row, reason: FileReason, bonus = 0) => {
    const h = hits.get(row.id) ?? { row, score: 0, reasons: new Set<FileReason>() }
    // Found more than one way ranks a little above found one way; the best way decides the level.
    h.score = Math.max(h.score, SCORE[reason] + bonus) + (h.reasons.size && !h.reasons.has(reason) ? 2 : 0)
    h.reasons.add(reason)
    hits.set(row.id, h)
    return h
  }
  const done = (): FileSearchOk => {
    const ranked = [...hits.values()].sort((a, b) => b.score - a.score || b.row.modified_at - a.row.modified_at)
    const ts = [...terms(text), ...phrases.map((p) => p.toLowerCase())]
    return { filters, text, results: ranked.slice(0, limit).map((h) => toResult(h, ts)), truncated: ranked.length > limit, tookMs: Math.round((performance.now() - t0) * 10) / 10 }
  }

  if (!text && !phrases.length) {
    const col = filters.some((f) => f.kind === 'date' && f.field === 'created') ? 'created_at' : 'modified_at'
    const rows = db.prepare(`select ${COLS} from documents d where 1 ${w.sql} order by d.${col} desc limit ${limit + 1}`).all(...w.args) as unknown as Row[]
    for (const row of rows) hits.set(row.id, { row, score: 0, reasons: new Set() })
    return done()
  }

  const all = text.toLowerCase().split(/\s+/).filter(Boolean)
  const meaningful = all.map((x) => x.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter((x) => x && !JOINING.has(x))
  const words = [...new Set(meaningful.length || phrases.length ? meaningful : all)]
  const needed = [...words, ...phrases.map((p) => p.toLowerCase())]

  // 1. The name, or the name without its extension, is or starts with the text.
  if (text && !phrases.length) {
    const rows = db
      .prepare(`select ${COLS} from documents d indexed by documents_name where d.name >= ? collate nocase and d.name < ? collate nocase ${w.sql} limit ${CANDIDATES}`)
      .all(text, `${text}\u{10ffff}`, ...w.args) as unknown as Row[]
    const t = text.toLowerCase()
    for (const row of rows) {
      const name = row.name.toLowerCase()
      const exact = name === t || (row.ext && name === `${t}.${row.ext}`)
      add(row, exact ? 'name-exact' : 'name-prefix', exact ? 0 : t.length / name.length)
    }
  }

  // 2. Every word somewhere in the name; failing that, some in the name and the rest in the folders above it.
  const long = needed.filter((x) => [...x].length >= 3) // a trigram index cannot look up less
  const byName = (match: string[]): Row[] =>
    db
      .prepare(`select ${COLS} from names_fts f cross join documents d on d.id = f.rowid where names_fts match ? ${w.sql} order by f.rowid desc limit ${CANDIDATES}`)
      .all(match.join(''), ...w.args) as unknown as Row[]
  const nameHits = (rows: Row[]) => {
    for (const row of rows) {
      const name = row.name.toLowerCase()
      const inName = needed.filter((x) => name.includes(x))
      if (inName.length === needed.length) add(row, 'name', needed.filter((x) => startsWord(name, x)).length / needed.length)
      else if (inName.length && needed.every((x) => inName.includes(x) || row.path.toLowerCase().includes(x))) add(row, 'path')
      else if (inName.length && !phrases.length) add(row, 'content-some', inName.length / needed.length)
    }
  }
  if (long.length) nameHits(byName([long.map(ftsQuote).join(' AND ')]))
  else if (needed.length) {
    const like = needed.map(() => "and d.name like ? escape '!'").join(' ')
    nameHits(
      db.prepare(`select ${COLS} from documents d where 1 ${like} ${w.sql} limit ${CANDIDATES}`).all(...needed.map((x) => `%${escapeLike(x)}%`), ...w.args) as unknown as Row[],
    )
  }

  // 3. Text inside.
  const ts = terms(words.join(' '))
  const quoted = phrases.map(ftsQuote)
  const byContent = (match: string, reason: FileReason) => {
    // Ranking every passage that holds a common word costs far more than it helps, so only the first ones are ranked.
    const rows = db
      .prepare(
        `select ${COLS}, c.content, c.page, c.source, bm25(chunks_fts, 1.0, 0.5) s from chunks_fts cross join chunks c on c.id = chunks_fts.rowid cross join documents d on d.id = c.document_id
         where chunks_fts match ? ${w.sql} limit ${CANDIDATES}`,
      )
      .all(match, ...w.args) as unknown as (Row & { content: string; page: number | null; source: string; s: number })[]
    const kept = rows.filter((r) => phrases.every((p) => hasPhrase(r.content, p))).sort((a, b) => a.s - b.s)
    const best = kept[0]?.s || -1
    for (const r of kept) {
      const h = add(r, reason, 4 * Math.min(1, r.s / best))
      h.chunk ??= { content: r.content, page: r.page, source: r.source }
    }
  }
  const must = [...quoted, ...ts.map(ftsQuote)]
  if (must.length) byContent(must.join(' AND '), phrases.length ? 'phrase' : 'content')

  // 4. Weaker matches, only when the above found little: some of the words, or similar spelling.
  if (hits.size < 10 && words.length) {
    if (words.length > 1 && long.length) nameHits(byName([[...phrases.filter((p) => p.length >= 3).map(ftsQuote), `(${long.filter((x) => words.includes(x)).map(ftsQuote).join(' OR ') || '""'})`].join(' AND ')]))
    if (quoted.length ? ts.length : ts.length > 1) byContent(quoted.length ? quoted.join(' AND ') : ts.map(ftsQuote).join(' OR '), 'content-some')
    if (!phrases.length && ![...hits.values()].some((h) => h.reasons.has('name') || h.reasons.has('name-prefix') || h.reasons.has('name-exact'))) fuzzy()
  }
  return done()

  function fuzzy() {
    const close = new Map<string, string>()
    const groups = words.map((x) => {
      const near = /^\p{L}{4,}$/u.test(x) ? nearWords(db, x) : []
      near.forEach((n) => close.set(n, x))
      return `(${[`${ftsQuote(x)}*`, ...near.map(ftsQuote)].join(' OR ')})`
    })
    if (!close.size) return
    const rows = db
      .prepare(`select ${COLS} from name_words f cross join documents d on d.id = f.rowid where name_words match ? ${w.sql} order by f.rowid desc limit ${CANDIDATES}`)
      .all(groups.join(' AND '), ...w.args) as unknown as Row[]
    for (const row of rows) {
      const h = add(row, 'name-fuzzy')
      h.resembles = (row.name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).find((x) => close.has(x)) ?? [...close.keys()][0]
    }
  }
}

const startsWord = (name: string, x: string) => {
  const i = name.indexOf(x)
  return i === 0 || !/[\p{L}\p{N}]/u.test(name[i - 1])
}
const flat = (s: string) => s.toLowerCase().replace(/\s+/g, ' ')
/** The index matches word stems; a quoted phrase means the words as written. */
const hasPhrase = (content: string, phrase: string) => flat(content).includes(flat(phrase))

/** File-name words within one edit of `word` (two for long words), nearest and most common first. */
function nearWords(db: Db, word: string): string[] {
  const max = word.length >= 8 ? 2 : 1
  const rows = db.prepare('select term, doc from name_vocab where length(term) between ? and ?').all(word.length - max, word.length + max) as { term: string; doc: number }[]
  return rows
    .map((r) => ({ ...r, d: editDistance(word, r.term, max) }))
    .filter((r) => r.d > 0 && r.d <= max)
    .sort((a, b) => a.d - b.d || b.doc - a.doc)
    .slice(0, 5)
    .map((r) => r.term)
}

/** Edits (insert, delete, replace, swap neighbours) from a to b; anything above max returns max + 1. */
export function editDistance(a: string, b: string, max: number): number {
  let prev2: number[] = []
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1)
      cur.push(v)
      if (v < best) best = v
    }
    if (best > max) return max + 1
    prev2 = prev
    prev = cur
  }
  return Math.min(prev[b.length], max + 1)
}

/** How far below the best passage a related file may score. */
const RELATED_MARGIN = 0.08

/** Files whose text means something similar. A lead to look at, not a match for the words. */
export async function relatedFiles(db: Db, params: FileSearchParams, embedder: Embedder | null, vectors: VectorIndex): Promise<FileResult[]> {
  const { text, phrases, filters } = resolve(db, params)
  if (!embedder || !text || phrases.length) return [] // a quoted phrase asks for those words, not for similar ones
  const [qv] = await embedder.embed([text], 'query')
  const w = where(filters)
  const get = db.prepare(`select ${COLS}, c.content, c.page, c.source from chunks c join documents d on d.id = c.document_id where c.id = ? ${w.sql}`)
  const out = new Map<number, FileResult>()
  const hits = vectors.search(db, embedder.id, qv, 100)
  for (const c of hits) {
    // A level that is close for one query is noise for another, so the rest are held to the best.
    if (c.score < Math.max(embedder.floor, hits[0].score - RELATED_MARGIN)) break
    const row = get.get(c.id, ...w.args) as unknown as (Row & { content: string; page: number | null; source: string }) | undefined
    if (!row || out.has(row.id)) continue
    const r = toResult({ row, score: SCORE.semantic, reasons: new Set(['semantic']), chunk: row }, terms(text))
    out.set(row.id, { ...r, confidence: c.score >= embedder.strongCosine ? 'strong' : 'weak' })
    if (out.size === 10) break
  }
  return [...out.values()]
}

/** Strong passage-to-passage cosine for BGE small: above 99% of unrelated document pairs measured (0.82). */
const SIMILAR_STRONG = 0.83

/** Indexed files whose passages are closest in meaning to these files'. */
export async function similarFiles(db: Db, uids: string[], embedder: Embedder | null, signal?: AbortSignal, outside?: OutsideSource[], exclude?: Set<number>): Promise<SimilarFilesResult> {
  if (!embedder) return { results: [], reason: 'no-model' }
  const found = await similarDocuments(db, { uids, modelId: embedder.id, floor: embedder.floor, strongCosine: SIMILAR_STRONG, limit: 10, signal, outside, exclude })
  const get = db.prepare(`select ${COLS} from documents d where d.id = ?`)
  const passage = (p: SimilarPassage): SimilarPassage => ({ text: snippet(p.text, [], 200).text, ...(p.page != null ? { page: p.page } : {}), ...(p.heading ? { heading: p.heading } : {}) })
  const results = found.results.map((r) => ({
    file: { ...toResult({ row: get.get(r.documentId) as unknown as Row, score: SCORE.semantic, reasons: new Set(['semantic']) }, []), confidence: r.confidence },
    explanation: r.explanation,
    pairs: r.pairs.map((p) => ({ source: passage(p.source), target: passage(p.target) })),
  }))
  return !outside?.length && found.skipped.length >= new Set(uids).size ? { results, reason: 'no-text' } : { results }
}

/** Document uids from the other process. */
export function checkUids(v: unknown): string[] {
  if (!Array.isArray(v) || !v.length || v.length > 48 || !v.every((u) => typeof u === 'string' && /^[0-9a-f]{32}$/.test(u))) throw new Error('Invalid parameter: uids')
  return v
}

/** How far below the best picture another may score, and the least any may score. Measured: see core/scripts/bench-visual.ts. */
// Text to picture: the floor leaves 19 of 21 queries with no right picture empty and loses 1 answered query in 70.
// Picture to picture: 85% of those shown are of the same subject, keeping 76% of them.
export const VISUAL_CUT = { text: { floor: 0.674, margin: 0.05, strong: 0.74 }, image: { floor: 0.85, margin: 0.05, strong: 0.93 } }

/** Pictures that look like a description. Their own embedding space: ranked among themselves, never against text scores. */
export async function picturesLike(db: Db, params: FileSearchParams, embedText: (text: string) => Promise<Float32Array>, index: VectorIndex, model: string): Promise<FileResult[]> {
  const { text, phrases, filters } = resolve(db, params)
  if (!text || phrases.length) return [] // a quoted phrase asks for those words
  const v = await embedText(text)
  // Ranked among the pictures the filters allow, so a selective filter never loses its only matches.
  const w = where(filters)
  const allow = filters.length ? new Set((db.prepare(`select d.id from documents d where d.family = 'image' ${w.sql}`).all(...w.args) as { id: number }[]).map((r) => r.id)) : undefined
  return pictures(db, index.search(db, model, v, 100, allow), VISUAL_CUT.text, filters, 24)
}

/** Pictures that look like this one. */
export function lookalikes(db: Db, uid: string, index: VectorIndex, model: string, vector: (documentId: number) => Float32Array | null): SimilarFilesResult {
  const d = db.prepare('select id from documents where uid = ?').get(uid) as { id: number } | undefined
  const v = d && vector(d.id)
  if (!v) return { results: [], reason: 'no-text' }
  return { results: picturesLikeVector(db, v, index, model, new Set([d.id])).map((file) => ({ file, explanation: 'Looks similar.', pairs: [] })) }
}

/** The pictures closest to one picture's vector, leaving out `exclude`. */
export function picturesLikeVector(db: Db, v: Float32Array, index: VectorIndex, model: string, exclude: Set<number>): FileResult[] {
  return pictures(db, index.search(db, model, v, 100).filter((h) => !exclude.has(h.id)), VISUAL_CUT.image, [], 10)
}

function pictures(db: Db, hits: { id: number; score: number }[], cut: { floor: number; margin: number; strong: number }, filters: FileFilter[], limit: number): FileResult[] {
  const w = where(filters)
  const get = db.prepare(`select ${COLS} from documents d where d.id = ? ${w.sql}`)
  const out: FileResult[] = []
  let best: number | undefined // the best that passes the filters sets the margin
  for (const h of hits) {
    if (h.score < Math.max(cut.floor, (best ?? h.score) - cut.margin) || out.length === limit) break
    const row = get.get(h.id, ...w.args) as unknown as Row | undefined
    if (row) best ??= h.score
    if (row) out.push({ ...toResult({ row, score: SCORE.visual, reasons: new Set(['visual']) }, []), confidence: h.score >= cut.strong ? 'strong' : 'weak' })
  }
  return out
}

const FAMILIES = new Set(['pdf', 'document', 'image', 'code', 'data', 'text', 'presentation', 'audio', 'video', 'archive', 'other'])

/** Parameters from the other process, checked field by field. */
export function checkFileSearch(p: Record<string, unknown>): FileSearchParams {
  const bad = (k: string) => new Error(`Invalid parameter: ${k}`)
  const str = (v: unknown, k: string) => {
    if (typeof v !== 'string' || v.length > 4096 || v.includes('\0')) throw bad(k)
    return v
  }
  const list = (v: unknown, k: string) => {
    if (v === undefined) return []
    if (!Array.isArray(v) || v.length > 20) throw bad(k)
    return v as unknown[]
  }
  const num = (v: unknown) => {
    if (v !== undefined && (typeof v !== 'number' || !Number.isFinite(v))) throw bad('filters')
    return v as number | undefined
  }
  return {
    query: str(p.query, 'query').slice(0, 500),
    literal: list(p.literal, 'literal').map((l) => str(l, 'literal')),
    limit: p.limit === undefined ? undefined : Math.min(MAX_LIMIT, Math.max(1, Math.round(num(p.limit) ?? LIMIT))),
    filters: list(p.filters, 'filters').map((raw): FileFilter => {
      if (!raw || typeof raw !== 'object') throw bad('filters')
      const f = raw as Record<string, unknown>
      if (f.kind === 'date') return { kind: 'date', after: num(f.after), before: num(f.before), field: f.field === 'created' ? 'created' : 'modified' }
      if (f.kind === 'type' && FAMILIES.has(str(f.value, 'filters'))) return { kind: 'type', value: f.value as FileResult['family'] }
      if (f.kind === 'ext' || f.kind === 'folder') return { kind: f.kind, value: str(f.value, 'filters') }
      throw bad('filters')
    }),
  }
}
