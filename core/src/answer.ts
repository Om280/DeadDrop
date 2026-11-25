/**
 * Answers a question from indexed files, with every claim traceable to a chunk.
 *
 *   retrieval (search.ts) → evidence set → extractive synthesis (always)
 *                                        → generative synthesis (optional) → grounding check
 *
 * Extractive statements are verbatim sentences from cited chunks ("stated"). Generated
 * statements are checked sentence by sentence and labelled stated, inferred or unsupported.
 * With no evidence the answer says so, and the generator is never called.
 */
import type { Db } from './db.ts'
import { search, terms, type EvidenceChunk, type VectorIndex } from './search.ts'
import type { Embedder, FileFamily } from './types.ts'

export interface Citation {
  n: number
  documentId: string
  chunkId: number
  name: string
  path: string
  ext: string
  family: FileFamily
  page?: number
  heading?: string
  source: 'text' | 'ocr'
}

export type StatementKind = 'stated' | 'inferred' | 'unsupported'

export interface Statement {
  text: string
  kind: StatementKind
  /** Citation numbers, 1-based, into Answer.citations. */
  cites: number[]
  /** For verbatim text: where it sits in the cited chunk. */
  span?: { n: number; start: number; end: number }
}

export interface Concept {
  label: string
  weight: number
  cites: number[]
}

export interface Answer {
  query: string
  /** Query-level: does the relevant evidence address the question? Independent of document count and of claim support. */
  coverage: 'sufficient' | 'partial' | 'insufficient'
  coverageDetail: CoverageDetail
  /** Verbatim sentences from the evidence: what the documents explicitly say. */
  extract: Statement[]
  /** Generated synthesis, grounded per sentence. Absent without a generative model. */
  synthesis?: { model: string; statements: Statement[] }
  concepts: Concept[]
  citations: Citation[]
  note?: string
  tookMs: number
}

export interface CoverageDetail {
  reason: 'covered' | 'unmatched-terms' | 'loose-matches' | 'no-evidence'
  /** Question terms that occur in none of the relevant evidence passages (as written in the question). */
  unmatched: string[]
}

/** A local text generator (e.g. llama.cpp). Only ever sees the numbered evidence. */
export interface Generator {
  readonly id: string
  generate(prompt: string, opts?: { maxTokens?: number; signal?: AbortSignal }): Promise<string>
}

export interface AnswerOptions {
  embedder?: Embedder | null
  vectors?: VectorIndex
  generator?: Generator | null
  maxEvidence?: number
  perDocument?: number
  sentences?: number
  signal?: AbortSignal
}

const STOP = new Set(
  ('a an and are as at be been being but by can could did do does for from had has have how i if in into is it its ' +
    'may might more most my no not of on or our should so such than that the their them then there these they this ' +
    'those to too was we were what when where which while who why will with would you your also each other only ' +
    'same some any all both either used use using one two three first second new well very just about over under ' +
    'between through during before after above below up down out off again further once here therefore thus hence ' +
    'however although though because since whereas whether within without per via etc e.g i.e eg ie figure fig table ' +
    'versus vs property properties example examples')
    .split(/\s+/),
)

const norm = (s: string) => s.replace(/\s+/g, ' ').trim()
const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_-]*/gu) ?? []
const contentWords = (s: string) => words(s).filter((w) => w.length > 2 && !STOP.has(w))
// Words that say what to do with the answer, not what it is about; they are never coverage gaps.
// shortcut: a fixed list, so an unusual task verb can show up as an unmatched term; revisit if users report it.
const TASK = new Set(
  ('compare comparison contrast explain explanation describe description summarise summarize summary overview define definition ' +
    'meaning mean means difference differences differ tell give show list brief briefly simple simply detail details detailed ' +
    'happen happens happened work works working way ways thing things kind role purpose important importance notes note file files ' +
    'document documents say says said about know learn learned studied')
    .split(/\s+/),
)
/** Light stemming so "sorting" meets "sort" when scoring; not used for display. */
const stem = (w: string) => w.replace(/(ings?|ed|es|s|ly)$/, '').replace(/e$/, '').slice(0, 8) // diode and diodes meet

/** Sentence spans within a chunk. Splits on terminal punctuation and on line breaks (lists, slides). */
export function sentenceSpans(text: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = []
  const re = /[^.!?\n]+(?:[.!?]+(?=\s|$)|$|(?=\n))/g
  for (const m of text.matchAll(re)) {
    let start = m.index!
    let end = start + m[0].length
    while (start < end && /\s/.test(text[start])) start++
    while (end > start && /\s/.test(text[end - 1])) end--
    const len = end - start
    if (len >= 25 && len <= 420 && text[start] !== '#' && /\p{L}{3}/u.test(text.slice(start, end))) out.push({ start, end })
  }
  return out
}

/** Fraction of a sentence's content words that also occur in a passage (stemmed). */
export function overlap(sentence: string, passage: string): number {
  const sw = contentWords(sentence).map(stem)
  if (!sw.length) return 0
  const pw = new Set(contentWords(passage).map(stem))
  return sw.filter((w) => pw.has(w)).length / sw.length
}

const jaccard = (a: string, b: string) => {
  const A = new Set(contentWords(a).map(stem))
  const B = new Set(contentWords(b).map(stem))
  const inter = [...A].filter((x) => B.has(x)).length
  return inter / (A.size + B.size - inter || 1)
}

const cosine = (a: Float32Array, b: Float32Array) => a.reduce((s, v, i) => s + v * b[i], 0)

/** Corpus document frequency of a phrase, via FTS (porter-stemmed like the index). */
function docFreq(db: Db, phrase: string): number {
  try {
    return (db.prepare('select count(*) n from chunks_fts where chunks_fts match ?').get(`"${phrase.replace(/"/g, '""')}"`) as { n: number }).n
  } catch {
    return 0
  }
}

/**
 * Candidate concepts in a set of passages: acronyms (BJT), technical tokens (Newton-Raphson,
 * BACSE103) and 1–3 word content phrases. Weighted by how often they occur in the evidence and
 * how rare they are in the whole index; each keeps the passages it occurs in.
 */
export function extractConcepts(db: Db, passages: string[], exclude: string[] = [], max = 8): Concept[] {
  const found = new Map<string, { label: string; count: number; in: Set<number> }>()
  const add = (label: string, i: number) => {
    const key = label.toLowerCase()
    const f = found.get(key) ?? { label, count: 0, in: new Set<number>() }
    f.count++
    f.in.add(i)
    found.set(key, f)
  }
  passages.forEach((p, i) => {
    for (const m of p.matchAll(/\b[A-Z][A-Z0-9]{1,7}s?\b/g)) if (!/^(I|A|AN|OR|AND|THE|OK|PDF|DOCX?)$/.test(m[0])) add(m[0].replace(/s$/, ''), i)
    for (const m of p.matchAll(/\b[\p{L}]+(?:-[\p{L}]+)+\b|\b[A-Z]{2,}[0-9]{2,}\b/gu)) add(m[0], i)
    for (const line of p.split(/[.!?;:,()\n]/)) {
      const toks = line.match(/[\p{L}][\p{L}'-]*/gu) ?? []
      for (let n = 3; n >= 1; n--) {
        for (let s = 0; s + n <= toks.length; s++) {
          const g = toks.slice(s, s + n)
          if (g.some((w) => STOP.has(w.toLowerCase()) || (w.length < 3 && !/^[A-Z]{2}$/.test(w)))) continue
          if (n === 1 && (g[0].length < 6 || /^[a-z]+(ly|ing|ed)$/.test(g[0]))) continue
          add(g.join(' ').toLowerCase() === g.join(' ') ? g.join(' ') : g.map((w) => (/^[A-Z]{2,}/.test(w) ? w : w.toLowerCase())).join(' '), i)
        }
      }
    }
  })
  const ex = new Set(exclude.map((e) => e.toLowerCase()))
  const total = (db.prepare('select count(*) n from chunks').get() as { n: number }).n || 1
  const candidates = [...found.values()]
    .filter((f) => !ex.has(f.label.toLowerCase()) && (f.in.size >= 2 || f.count >= 2 || (!f.label.includes(' ') && /[A-Z]{2,}|-/.test(f.label))))
    .sort((a, b) => b.count - a.count)
    .slice(0, 40)
  const scored = candidates.map((f) => ({ f, w: f.count * Math.log(1 + total / (1 + docFreq(db, f.label))) * (f.label.includes(' ') ? 1.3 : 1) }))
  // A word gives way to a phrase that contains it and occurs at least half as often ("PN", "junction" → "PN junction").
  const has = (phrase: string, part: string) => ` ${phrase.toLowerCase()} `.includes(` ${part.toLowerCase()} `)
  const kept: typeof scored = []
  for (const x of [...scored].sort((a, b) => b.f.label.split(' ').length - a.f.label.split(' ').length || b.w - a.w)) {
    if (!kept.some((y) => has(y.f.label, x.f.label) && y.f.count * 2 >= x.f.count)) kept.push(x)
  }
  kept.sort((a, b) => b.w - a.w)
  const top = kept.slice(0, max)
  const maxW = top[0]?.w || 1
  return top.map(({ f, w }) => ({ label: f.label, weight: +(w / maxW).toFixed(3), cites: [...f.in].sort((a, b) => a - b).map((i) => i + 1) }))
}

/** The only text the generator sees: the question and numbered passages, with strict citation rules. */
export function buildPrompt(query: string, evidence: { n: number; label: string; text: string }[]): string {
  return [
    'You answer questions using ONLY the numbered passages from the user\'s own files.',
    'Rules:',
    '- After every sentence, cite the passages that support it, like [1] or [2][3].',
    '- Do not use outside knowledge. If the passages do not answer the question, say "The files do not cover this."',
    '- Quote exact wording with double quotes only when copying text verbatim from a passage.',
    '- Write 3 to 6 short sentences. No headings, no lists.',
    '',
    `Question: ${query}`,
    '',
    ...evidence.map((e) => `[${e.n}] (${e.label})\n${e.text}`),
    '',
    'Answer:',
  ].join('\n')
}

/**
 * Checks generated text against the evidence, sentence by sentence.
 *  stated:      cites exactly one existing passage and its content words largely come from it (or it quotes it exactly)
 *  inferred:    cites existing passages but combines several, or paraphrases loosely
 *  unsupported: no citation, a citation to a passage that does not exist, or a quotation not found verbatim
 */
export function groundStatements(text: string, evidence: Map<number, string>): Statement[] {
  const out: Statement[] = []
  const flat = norm(text.replace(/\r?\n+/g, ' '))
  const parts = flat.match(/[^.!?]+[.!?]+(?:\s*(?:\[\d+\])+)*|[^.!?]+$/g) ?? []
  for (const raw of parts) {
    const cites = [...new Set([...raw.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])))]
    const sentence = norm(raw.replace(/\s*\[\d+\]/g, ''))
    if (sentence.length < 3) continue
    const valid = cites.length > 0 && cites.every((c) => evidence.has(c))
    const quotes = [...sentence.matchAll(/["“]([^"”]{8,})["”]/g)].map((m) => norm(m[1]).toLowerCase())
    const quotesOk = quotes.every((q) => cites.some((c) => norm(evidence.get(c) ?? '').toLowerCase().includes(q)))
    let kind: StatementKind
    if (!valid || !quotesOk) kind = 'unsupported'
    else if (/files do not cover/i.test(sentence)) kind = 'stated'
    else if (cites.length === 1 && (quotes.length > 0 || overlap(sentence, evidence.get(cites[0])!) >= 0.6)) kind = 'stated'
    else kind = 'inferred'
    out.push({ text: sentence, kind, cites: valid ? cites : cites.filter((c) => evidence.has(c)) })
  }
  return out
}

/**
 * Query-level coverage, judged from the relevant evidence only: every aspect of the question must occur in it,
 * and it must address the question as a whole (a clear semantic match, or one passage holding at least half of
 * the aspects together). How many documents or passages there are is deliberately not an input.
 */
export function assessCoverage(query: string, passages: string[], clearMatch: boolean): { coverage: Answer['coverage']; coverageDetail: CoverageDetail } {
  if (!passages.length) return { coverage: 'insufficient', coverageDetail: { reason: 'no-evidence', unmatched: [] } }
  const aspects = new Map<string, string>()
  for (const w of contentWords(query)) if (!TASK.has(w) && !TASK.has(stem(w))) aspects.set(stem(w), aspects.get(stem(w)) ?? w)
  const inPassage = passages.map((p) => new Set(contentWords(p).map(stem)))
  const unmatched = [...aspects].filter(([t]) => !inPassage.some((p) => p.has(t))).map(([, w]) => w)
  const together = aspects.size ? Math.max(...inPassage.map((p) => [...aspects.keys()].filter((t) => p.has(t)).length)) / aspects.size : 0
  if (unmatched.length) return { coverage: 'partial', coverageDetail: { reason: 'unmatched-terms', unmatched } }
  if (!clearMatch && together < 0.5) return { coverage: 'partial', coverageDetail: { reason: 'loose-matches', unmatched: [] } }
  return { coverage: 'sufficient', coverageDetail: { reason: 'covered', unmatched: [] } }
}

export async function answer(db: Db, query: string, o: AnswerOptions = {}): Promise<Answer> {
  const t0 = performance.now()
  const q = query.trim().slice(0, 500)
  const done = (a: Omit<Answer, 'tookMs' | 'query'>): Answer => ({ query: q, ...a, tookMs: Math.round(performance.now() - t0) })
  const e = o.embedder ?? null
  const r = await search(db, q, { embedder: e, vectors: o.vectors, strongCosine: e?.strongCosine, floor: e?.floor, limit: 12, record: false })
  if (!r.evidence.length) {
    return done({ coverage: 'insufficient', coverageDetail: { reason: 'no-evidence', unmatched: [] }, extract: [], concepts: [], citations: [] })
  }

  // Evidence: best chunks first, at most `perDocument` from one file so one long PDF cannot crowd out the rest.
  const perDoc = new Map<number, number>()
  const picked: EvidenceChunk[] = []
  for (const c of r.evidence) {
    if (picked.length >= (o.maxEvidence ?? 8)) break
    if ((perDoc.get(c.documentId) ?? 0) >= (o.perDocument ?? 3)) continue
    perDoc.set(c.documentId, (perDoc.get(c.documentId) ?? 0) + 1)
    picked.push(c)
  }
  const getChunk = db.prepare(
    `select c.id, c.content, c.page, c.heading, c.source, d.id doc, d.name, d.path, d.ext, d.family
     from chunks c join documents d on d.id = c.document_id where c.id = ?`,
  )
  const chunks = picked.map((p) => getChunk.get(p.chunkId) as {
    id: number; content: string; page: number | null; heading: string | null; source: 'text' | 'ocr'; doc: number; name: string; path: string; ext: string; family: FileFamily
  })
  // Score every sentence of every evidence chunk by query relevance.
  const qTerms = terms(q).map(stem)
  const idf = new Map(qTerms.map((t) => [t, Math.log(1 + 1 / (1 + chunks.filter((c) => contentWords(c.content).some((w) => stem(w) === t)).length / chunks.length))]))
  const cands: { ci: number; start: number; end: number; text: string; lex: number; sem: number }[] = []
  chunks.forEach((c, ci) => {
    for (const s of sentenceSpans(c.content)) {
      const text = c.content.slice(s.start, s.end)
      const ws = new Set(contentWords(text).map(stem))
      const hit = qTerms.reduce((sum, t) => sum + (ws.has(t) ? (idf.get(t) ?? 0) + 1 : 0), 0)
      const lex = qTerms.length ? hit / qTerms.reduce((sum, t) => sum + (idf.get(t) ?? 0) + 1, 0) : 0
      cands.push({ ci, ...s, text: norm(text), lex, sem: 0 })
    }
  })
  if (e && cands.length) {
    const [qv] = await e.embed([q], 'query')
    const vs = await e.embed(cands.map((c) => c.text), 'passage')
    vs.forEach((v, i) => (cands[i].sem = cosine(qv, v)))
  }
  const rel = (c: (typeof cands)[number]) => (e ? 0.65 * c.sem + 0.35 * c.lex : c.lex)

  // Keep only evidence close to the best match: retrieval returns neighbours that share a word or a
  // topic, and those must not leak into the answer or its concepts.
  const best = Math.max(0, ...cands.map(rel))
  const bar = e ? Math.max(best - 0.08, (e.floor ?? 0) * 0.65) : best * 0.5
  const relevant = cands.filter((c) => rel(c) >= bar && (e ? true : c.lex > 0))
  const keptChunks = [...new Set(relevant.map((c) => c.ci))].sort((a, b) => a - b)
  const nOf = new Map(keptChunks.map((ci, i) => [ci, i + 1]))
  const kept = keptChunks.map((ci) => chunks[ci])
  const citations: Citation[] = kept.map((c, i) => ({
    n: i + 1,
    documentId: String(c.doc),
    chunkId: c.id,
    name: c.name,
    path: c.path,
    ext: c.ext,
    family: c.family,
    ...(c.page != null ? { page: c.page } : {}),
    ...(c.heading ? { heading: c.heading } : {}),
    source: c.source,
  }))
  const { coverage, coverageDetail } = assessCoverage(
    q,
    kept.map((c) => c.content),
    e ? Math.max(0, ...relevant.map((c) => c.sem)) >= (e.strongCosine ?? Infinity) : best >= 0.5,
  )

  // Extractive synthesis: a diverse few of the relevant sentences (MMR), verbatim.
  const want = o.sentences ?? 4
  const chosen: typeof cands = []
  const pool = [...relevant]
  while (chosen.length < want && pool.length) {
    let top = -Infinity
    let bi = -1
    pool.forEach((c, i) => {
      const redundancy = chosen.length ? Math.max(...chosen.map((x) => jaccard(x.text, c.text))) : 0
      const sameDoc = chosen.some((x) => chunks[x.ci].doc === chunks[c.ci].doc) ? 0.03 : 0
      const score = rel(c) - 0.6 * redundancy - sameDoc + 0.01 / (c.ci + 1)
      if (score > top) {
        top = score
        bi = i
      }
    })
    const [c] = pool.splice(bi, 1)
    if (chosen.some((x) => jaccard(x.text, c.text) > 0.7)) continue
    chosen.push(c)
  }
  chosen.sort((a, b) => a.ci - b.ci || a.start - b.start) // sources in evidence order, reading order within
  const extract: Statement[] = chosen.map((c) => {
    const n = nOf.get(c.ci)!
    return { text: c.text, kind: 'stated', cites: [n], span: { n, start: c.start, end: c.end } }
  })

  const concepts = extractConcepts(db, kept.map((c) => c.content), [q])

  let synthesis: Answer['synthesis']
  let note: string | undefined
  if (o.generator && coverage !== 'insufficient') {
    const evidenceText = new Map(kept.map((c, i) => [i + 1, c.content]))
    try {
      const prompt = buildPrompt(
        q,
        kept.map((c, i) => ({ n: i + 1, label: `${c.name}${c.page != null ? `, p. ${c.page}` : c.heading ? `, ${c.heading}` : ''}`, text: c.content })),
      )
      const text = await o.generator.generate(prompt, { maxTokens: 320, signal: o.signal })
      const statements = groundStatements(text, evidenceText)
      if (statements.some((s) => s.kind !== 'unsupported')) synthesis = { model: o.generator.id, statements }
      else note = 'The generated answer could not be matched to your files, so only quoted passages are shown.'
    } catch (err) {
      note = `The local model did not produce an answer (${String((err as Error).message ?? err)}). Quoted passages are shown instead.`
    }
  }
  if (!extract.length && !synthesis) note ??= 'Matching files were found, but no passage answers the question directly.'
  return done({ coverage, coverageDetail, extract, ...(synthesis ? { synthesis } : {}), concepts, citations, ...(note ? { note } : {}) })
}
