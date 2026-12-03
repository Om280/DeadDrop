import { mkdirSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { answer, type Generator } from './answer.ts'
import { openDb, purgeDeleted, readStats, type Db } from './db.ts'
import { loadEmbedder, MODEL } from './embed.ts'
import { addFolder, indexAll, listFolders, removeFolder, type Progress } from './indexer.ts'
import { BGE_SMALL, installModel, modelDir, verifyModel } from './model.ts'
import { ExtractPool } from './pool.ts'
import { extract, readText } from './extract.ts'
import { Jobs, LlmManager, type EngineFactory } from './llm/manager.ts'
import type { Evidence } from './llm/synthesize.ts'
import { checkFileSearch, checkUids, lookalikes, picturesLike, relatedFiles, searchFiles, similarFiles } from './filesearch.ts'
import { search, VectorIndex } from './search.ts'
import type { Embedder, FileFamily, IndexState } from './types.ts'
import { FolderWatcher } from './watcher.ts'
import { OcrHost } from './ocr/host.ts'
import { OCR_DET, OCR_ID, OCR_REC } from './ocr/manifest.ts'
import { checkPaths, similarToDropped } from './dropped.ts'
import { ocrPass, ocrPending, regionsOf } from './ocrindex.ts'
import { VisualHost } from './visual/host.ts'
import { VISUAL, VISUAL_ID } from './visual/manifest.ts'
import { visualIndex, visualPass, visualPending, visualVector } from './visualindex.ts'

export const VERSION = '0.1.0'

// Reading a text file in the app. shortcut: a longer file is cut off and says so; page it if people read bigger ones.
const MAX_READ_BYTES = 20 * 1024 * 1024
const MAX_READ_CHARS = 500_000

type ModelState = { state: 'missing' | 'downloading' | 'loading' | 'ready' | 'error'; progress?: number; error?: string }

/** One instance per process. Owns the database, the model, the extractor pool and the indexing job. */
/** Where the app keeps downloaded language models, relative to its data directory. */
export const llmDir = (dataDir: string) => join(dataDir, 'models', 'llm')

export class Core {
  readonly db: Db
  readonly dataDir: string
  embedder: Embedder | null = null
  /** Optional local generative model (phase 2: llama.cpp). Answers work without it. */
  generator: Generator | null = null
  model: ModelState = { state: 'missing' }
  private vectors = new VectorIndex()
  private progress: Progress | null = null
  private abort: AbortController | null = null
  /** What to index once the current run ends: these folders, or all of them. */
  private rerun: Set<string> | 'all' | null = null
  private watcher: FolderWatcher | null = null
  private similar: AbortController | null = null
  ocr: ModelState = { state: 'missing' }
  private ocrHost: OcrHost
  /** Previews have their own process, so one never waits behind a page being read. */
  private previewHost: OcrHost
  private preview: AbortController | null = null
  /** The reader's own child: it asks for one page at a time and keeps the document open between them. */
  private readerHost: OcrHost
  /** Thumbnails have theirs too: a page of them must not delay the picture being looked at. */
  private thumbHost: OcrHost
  private thumbs = new Map<string, ReturnType<OcrHost['render']>>()
  private ocrAbort: AbortController | null = null
  private ocrRunning: Promise<void> | null = null
  private ocrCurrent = ''
  /** More became due while a pass was running. */
  private ocrAgain = false
  visual: ModelState = { state: 'missing' }
  private visualHost: VisualHost
  private visualVectors = visualIndex()
  private visualAbort: AbortController | null = null
  private visualRunning: Promise<void> | null = null
  private visualCurrent = ''
  private visualAgain = false
  private describing: AbortController | null = null
  /** The user stopped indexing: changes on disk must not restart it, only they can. */
  private stopped = false
  private lastRun: Progress | null = null
  private pool: ExtractPool | null
  private running: Promise<void> | null = null

  readonly llm: LlmManager
  readonly jobs: Jobs

  constructor(dataDir: string, embedder?: Embedder, opts: { pool?: ExtractPool | null; engineFactory?: EngineFactory; gpuProbe?: () => Promise<{ gpu: null }>; ocrHost?: OcrHost; visualHost?: VisualHost } = {}) {
    mkdirSync(dataDir, { recursive: true })
    this.dataDir = dataDir
    this.db = openDb(join(dataDir, 'deaddrop.db'))
    this.pool = opts.pool === undefined ? new ExtractPool() : opts.pool
    const ocrHost = () => opts.ocrHost ?? new OcrHost({ models: { det: modelDir(this.modelRoot, OCR_DET), rec: modelDir(this.modelRoot, OCR_REC) } })
    this.ocrHost = ocrHost()
    this.previewHost = ocrHost()
    this.readerHost = ocrHost()
    this.thumbHost = ocrHost()
    if (opts.ocrHost) this.ocr = { state: 'ready' }
    this.visualHost = opts.visualHost ?? new VisualHost({ modelDir: modelDir(this.modelRoot, VISUAL) })
    if (opts.visualHost) this.visual = { state: 'ready' }
    this.llm = new LlmManager(llmDir(dataDir), this.db, opts.engineFactory, opts.gpuProbe)
    this.jobs = new Jobs(this.llm, (q) => this.evidence(q))
    void this.llm.refresh()
    if (embedder) {
      this.embedder = embedder
      this.model = { state: 'ready' }
    }
  }

  private get modelRoot() {
    return join(this.dataDir, 'models')
  }

  /** Loads a previously installed, verified model. Never downloads. */
  async loadModelOffline(): Promise<void> {
    if (this.embedder) return
    this.model = { state: 'loading' }
    try {
      this.embedder = await loadEmbedder(this.modelRoot)
      this.model = { state: 'ready' }
    } catch {
      this.model = { state: 'missing' }
    }
  }

  /** Downloads the pinned, checksummed model; only ever called from an explicit user action. */
  async installModel(): Promise<void> {
    if (this.model.state === 'downloading' || this.embedder) return
    this.model = { state: 'downloading', progress: 0 }
    try {
      await installModel(this.modelRoot, { onProgress: (pct) => (this.model.progress = pct) })
      this.embedder = await loadEmbedder(this.modelRoot)
      this.model = { state: 'ready' }
      this.startIndex() // embed what is already indexed
    } catch (e) {
      this.model = { state: 'error', error: String((e as Error).message ?? e) }
    }
  }

  /** Text recognition is optional: used when its verified models are installed. Never downloads. */
  async loadOcrOffline(): Promise<void> {
    if (this.ocr.state === 'ready') return
    const problems = [...(await verifyModel(this.modelRoot, OCR_DET)), ...(await verifyModel(this.modelRoot, OCR_REC))]
    this.ocr = { state: problems.length ? 'missing' : 'ready' }
  }

  /** Downloads the pinned, checksummed recognition models; only ever called from an explicit user action. */
  async installOcr(): Promise<void> {
    if (this.ocr.state === 'downloading' || this.ocr.state === 'ready') return
    this.ocr = { state: 'downloading', progress: 0 }
    try {
      const size = (m: typeof OCR_DET) => m.files.reduce((n, f) => n + f.size, 0)
      const total = size(OCR_DET) + size(OCR_REC)
      let before = 0
      for (const manifest of [OCR_DET, OCR_REC]) {
        await installModel(this.modelRoot, { manifest, onProgress: (pct) => (this.ocr.progress = ((before + (pct / 100) * size(manifest)) / total) * 100) })
        before += size(manifest)
      }
      this.ocr = { state: 'ready' }
      this.startOcr()
    } catch (e) {
      this.ocr = { state: 'error', error: String((e as Error).message ?? e) }
    }
  }

  /** Reads text in images and scanned pages in the background, beside indexing, never inside it. */
  startOcr(): void {
    if (this.ocr.state !== 'ready' || this.stopped) return
    if (this.ocrRunning) {
      this.ocrAgain = true
      return
    }
    if (!ocrPending(this.db, OCR_ID)) return
    this.ocrAgain = false
    if (this.visualRunning) {
      this.visualAgain = true
      this.visualAbort?.abort() // never both at once: reading text first, looking resumes after it
    }
    const abort = (this.ocrAbort = new AbortController())
    this.ocrRunning = ocrPass(this.db, this.ocrHost, OCR_ID, { signal: abort.signal, onDocument: (p) => (this.ocrCurrent = p) })
      .then((added) => {
        if (added && !abort.signal.aborted) this.startIndex([]) // no folder to scan: only embeds the new passages
      })
      .catch((e) => {
        this.ocr = { state: 'error', error: String((e as Error).message ?? e) }
      })
      .finally(() => {
        this.ocrRunning = null
        this.ocrAbort = null
        this.ocrCurrent = ''
        if (this.ocrAgain) this.startOcr()
        this.startVisual()
      })
  }

  /** Visual search is optional too: used when its verified model is installed. Never downloads. */
  async loadVisualOffline(): Promise<void> {
    if (this.visual.state === 'ready') return
    this.visual = { state: (await verifyModel(this.modelRoot, VISUAL)).length ? 'missing' : 'ready' }
  }

  /** Downloads the pinned, checksummed model; only ever called from an explicit user action. */
  async installVisual(): Promise<void> {
    if (this.visual.state === 'downloading' || this.visual.state === 'ready') return
    this.visual = { state: 'downloading', progress: 0 }
    try {
      await installModel(this.modelRoot, { manifest: VISUAL, onProgress: (pct) => (this.visual.progress = pct) })
      this.visual = { state: 'ready' }
      this.startVisual()
    } catch (e) {
      this.visual = { state: 'error', error: String((e as Error).message ?? e) }
    }
  }

  /** Looks at pictures in the background, after recognition so the two never load the machine together. */
  startVisual(): void {
    if (this.visual.state !== 'ready' || this.stopped) return
    if (this.visualRunning || this.ocrRunning) {
      this.visualAgain = true
      return
    }
    if (!visualPending(this.db, VISUAL_ID)) return
    this.visualAgain = false
    const abort = (this.visualAbort = new AbortController())
    let refreshed = Date.now()
    const onDocument = (p: string) => {
      this.visualCurrent = p
      if (Date.now() - refreshed < 60_000) return
      refreshed = Date.now()
      this.visualVectors.version++ // a first pass takes hours: what is done is searchable, rebuilt at most once a minute
    }
    this.visualRunning = visualPass(this.db, this.visualHost, VISUAL_ID, { signal: abort.signal, onDocument })
      .then(
        () => {},
        (e) => {
          this.visual = { state: 'error', error: String((e as Error).message ?? e) }
        },
      )
      .finally(() => {
        this.visualRunning = null
        this.visualAbort = null
        this.visualCurrent = ''
        this.visualVectors.version++
        if (this.visualAgain) this.startVisual()
      })
  }

  /** Keeps the index current while the app runs. Events only trigger a scan; the scan decides what changed. */
  watchFolders(): void {
    this.watcher ??= new FolderWatcher({ reconcile: (roots) => this.stopped || this.startIndex(roots), ignore: resolve(this.dataDir) })
    this.watcher.setRoots(listFolders(this.db).map((f) => f.path))
  }

  startIndex(roots?: string[]): void {
    if (!roots) {
      this.stopped = false
      if (this.ocr.state === 'error') void this.loadOcrOffline().then(() => this.startOcr()) // asking again is the retry
      if (this.visual.state === 'error') void this.loadVisualOffline().then(() => this.startVisual())
    }
    if (this.abort) {
      if (!roots || this.rerun === 'all') this.rerun = 'all'
      else this.rerun = new Set([...(this.rerun ?? []), ...roots])
      return
    }
    const abort = (this.abort = new AbortController())
    this.running = indexAll(this.db, { signal: abort.signal, embedder: this.embedder, pool: this.pool, roots, dataDir: resolve(this.dataDir), onProgress: (p) => (this.progress = p) })
      .then((p) => {
        this.lastRun = p
        if (p.changed) this.vectors.version++ // a run that changed nothing must not cost a rebuild
        if (p.changed) this.visualVectors.version++ // pictures removed or changed
      })
      .catch((e) => {
        this.vectors.version++
        this.lastRun = { running: false, phase: 'idle', done: 0, total: 0, current: '', issues: [], lastError: String((e as Error).message ?? e) }
      })
      .finally(() => {
        this.progress = null
        this.abort = null
        this.running = null
        const next = this.rerun
        this.rerun = null
        if (next) this.startIndex(next === 'all' ? undefined : [...next])
        else {
          this.startOcr()
          this.startVisual()
        }
      })
  }

  cancelIndex(): void {
    this.rerun = null
    this.stopped = true
    this.ocrAbort?.abort()
    this.visualAbort?.abort()
    this.abort?.abort()
  }

  /** Stops indexing and generation, releases the model, terminates extraction workers and closes the database. */
  async close(): Promise<void> {
    this.watcher?.close()
    this.similar?.abort()
    this.describing?.abort()
    this.jobs.cancelAll()
    await this.llm.close().catch(() => {})
    this.cancelIndex()
    await this.running?.catch(() => {})
    await this.ocrRunning
    await this.visualRunning
    await Promise.all([this.ocrHost.close(), this.previewHost.close(), this.readerHost.close(), this.thumbHost.close(), this.visualHost.close()])
    await this.pool?.close()
    this.db.close()
  }

  indexState(): IndexState & { phase?: string } {
    const folders = listFolders(this.db)
    if (!folders.length) return { kind: 'empty' }
    const p = this.progress
    if (p?.running) return { kind: 'running', phase: p.phase, folders: folders.length, done: p.done, total: p.total, current: p.current }
    if (this.lastRun?.lastError) return { kind: 'error', folders: folders.length, message: this.lastRun.lastError }
    if (folders.some((f) => f.lastScanAt == null)) return { kind: 'pending', folders: folders.length }
    return { kind: 'ready', folders: folders.length, files: readStats(this.db).documents }
  }

  status() {
    return {
      version: VERSION,
      folders: listFolders(this.db),
      index: this.indexState(),
      model: { ...this.model, id: MODEL.id, revision: BGE_SMALL.revision, approxMB: MODEL.approxMB },
      ocr: { ...this.ocr, id: OCR_ID, approxMB: 31, pending: ocrPending(this.db, OCR_ID), current: this.ocrCurrent },
      visual: { ...this.visual, id: VISUAL_ID, approxMB: 316, pending: visualPending(this.db, VISUAL_ID), current: this.visualCurrent },
      counts: readStats(this.db),
      issues: (this.progress ?? this.lastRun)?.issues.slice(0, 50) ?? [],
    }
  }

  async search(query: string) {
    if (readStats(this.db).indexed === 0) return { status: 'unavailable' as const, reason: 'no_index' as const }
    const e = this.embedder
    const { results, tookMs } = await search(this.db, query, { embedder: e, vectors: this.vectors, strongCosine: e?.strongCosine, floor: e?.floor })
    return { status: 'ok' as const, results, tookMs }
  }

  async answer(query: string) {
    if (readStats(this.db).indexed === 0) return { status: 'unavailable' as const, reason: 'no_index' as const }
    const a = await answer(this.db, query, { embedder: this.embedder, vectors: this.vectors, generator: this.generator })
    return { status: 'ok' as const, answer: a }
  }

  /**
   * Evidence for generation: the Phase 1 pipeline's relevance-filtered, cited chunks (more of them),
   * with their full text. The model sees only these.
   */
  async evidence(query: string) {
    const a = await answer(this.db, query, { embedder: this.embedder, vectors: this.vectors, maxEvidence: 14, perDocument: 4 })
    const text = this.db.prepare('select content from chunks where id = ?')
    const evidence: Evidence[] = a.citations.flatMap((c, i) => {
      const row = text.get(c.chunkId) as { content: string } | undefined // a document deleted mid-query simply drops out
      return row ? [{ ...c, id: `E${i + 1}`, text: row.content, rank: i, score: 1 / (i + 1) }] : []
    })
    return { coverage: a.coverage, evidence, note: a.note, suggestions: a.concepts.map((c) => c.label).slice(0, 5) }
  }

  /** A small picture, kept for the newest few hundred asked for. */
  private thumb(key: string, path: string, ext: string) {
    let t = this.thumbs.get(key)
    this.thumbs.delete(key) // re-inserted below, so the map stays in order of use
    t ??= this.thumbHost.render({ path, ext, page: 1, maxSide: 240 })
    this.thumbs.set(key, t)
    t.catch(() => this.thumbs.delete(key)) // a failure may pass: ask again next time
    if (this.thumbs.size > 300) this.thumbs.delete(this.thumbs.keys().next().value!)
    return t
  }

  problems(limit = 200) {
    return this.db.prepare("select path, status, error from documents where status in ('error','skipped') order by path limit ?").all(limit)
  }

  /** Deletes stored search history and purges it from the file. Returns the number of rows removed. */
  clearHistory(query?: string): number {
    const r = query === undefined ? this.db.prepare('delete from search_history').run() : this.db.prepare('delete from search_history where query = ?').run(query)
    purgeDeleted(this.db)
    return Number(r.changes)
  }

  /** The RPC surface. Every parameter is validated here: the caller is another process. */
  private document(uid: unknown): { path: string; ext: string; family: string } {
    const d = this.db.prepare('select path, ext, family from documents where uid = ?').get(checkUids([uid])[0]) as { path: string; ext: string; family: string } | undefined
    if (!d) throw new Error('File is no longer indexed')
    return d
  }

  async handle(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const str = (k: string) => {
      const v = params[k]
      if (typeof v !== 'string' || v.length > 4096) throw new Error(`Invalid parameter: ${k}`)
      return v
    }
    switch (method) {
      case 'status':
        return this.status()
      case 'folders.add': {
        const f = await addFolder(this.db, str('path'))
        if (this.watcher) this.watchFolders()
        this.startIndex()
        return f
      }
      case 'folders.remove':
        removeFolder(this.db, str('path'))
        if (this.watcher) this.watchFolders()
        this.vectors.version++
        this.visualVectors.version++ // ids are reused: a removed picture's vector must not meet a new file
        return true
      case 'exclusions.add':
        this.db.prepare('insert into exclusions(folder_id, pattern) values (null, ?)').run(str('pattern'))
        return true
      case 'index.start':
        this.startIndex()
        return true
      case 'index.cancel':
        this.cancelIndex()
        return true
      case 'model.install':
        void this.installModel()
        return true
      case 'history.clear':
        return this.clearHistory()
      case 'history.remove':
        return this.clearHistory(str('query'))
      case 'documents.problems':
        return this.problems()
      case 'search':
        return this.search(str('query').slice(0, 500))
      case 'files.search':
        return searchFiles(this.db, checkFileSearch(params))
      case 'files.semantic':
        return relatedFiles(this.db, checkFileSearch(params), this.embedder, this.vectors)
      case 'files.pictures': {
        const p = checkFileSearch(params)
        this.describing?.abort() // only the newest words matter
        const signal = (this.describing = new AbortController()).signal
        if (this.visual.state !== 'ready' || !this.visualVectors.count(this.db, VISUAL_ID)) return []
        return picturesLike(this.db, p, (text) => this.visualHost.embedText(text, signal), this.visualVectors, VISUAL_ID)
      }
      case 'files.thumb': {
        const uid = checkUids([params.uid])[0]
        const d = this.db.prepare("select path, ext, hash from documents where uid = ? and family = 'image'").get(uid) as { path: string; ext: string; hash: string | null } | undefined
        if (!d) throw new Error('No picture')
        return this.thumb(`${uid}:${d.hash}`, d.path, d.ext)
      }
      case 'files.lookalikes':
        if (this.visual.state !== 'ready') return { results: [], reason: 'no-model' }
        return lookalikes(this.db, checkUids([params.uid])[0], this.visualVectors, VISUAL_ID, (id) => visualVector(this.db, VISUAL_ID, id))
      case 'visual.install':
        void this.installVisual()
        return true
      case 'files.regions':
        return regionsOf(this.db, checkUids([params.uid])[0], str('query').slice(0, 500))
      case 'files.preview': {
        const d = this.db.prepare('select path, ext, family from documents where uid = ?').get(checkUids([params.uid])[0]) as { path: string; ext: string; family: string } | undefined
        if (!d) throw new Error('File is no longer indexed')
        if (d.family !== 'image' && d.ext !== 'pdf') throw new Error('No preview for this kind of file')
        const page = params.page === undefined ? 1 : params.page
        if (!Number.isInteger(page) || (page as number) < 1) throw new Error('Invalid parameter: page')
        this.preview?.abort() // only the file being looked at now is worth drawing
        this.preview = new AbortController()
        return this.previewHost.render({ path: d.path, ext: d.ext, page: page as number, maxSide: typeof params.maxSide === 'number' ? params.maxSide : 1200 }, this.preview.signal)
      }
      // Reading a file in the app: only indexed files, by uid. Nothing is cancelled; the reader asks for one thing at a time.
      case 'files.pages': {
        const d = this.document(params.uid)
        if (d.ext !== 'pdf') throw new Error('This file has no pages')
        return this.readerHost.layout({ path: d.path })
      }
      case 'files.page': {
        const d = this.document(params.uid)
        if (d.family !== 'image' && d.ext !== 'pdf') throw new Error('This file cannot be drawn')
        const page = params.page === undefined ? 1 : params.page
        if (!Number.isInteger(page) || (page as number) < 1) throw new Error('Invalid parameter: page')
        return this.readerHost.render({ path: d.path, ext: d.ext, page: page as number, maxSide: typeof params.maxSide === 'number' ? params.maxSide : 1600 })
      }
      case 'files.text': {
        const d = this.document(params.uid)
        if (!['text', 'code', 'data'].includes(d.family) && d.ext !== 'docx') throw new Error('This file cannot be read here')
        if ((await stat(d.path)).size > MAX_READ_BYTES) throw new Error('Too large to read here')
        // The file as written; only a Word document has to be extracted, in a worker like when it is indexed.
        let text: string
        if (d.ext === 'docx') {
          const task = { path: d.path, ext: d.ext, family: d.family as FileFamily }
          const { sections } = this.pool ? await this.pool.run(task) : await extract(task.path, task.ext, task.family)
          text = sections.map((x) => (x.heading && !x.text.startsWith(x.heading) ? `${x.heading}\n\n${x.text}` : x.text)).join('\n\n')
        } else text = await readText(d.path)
        return { text: text.slice(0, MAX_READ_CHARS), truncated: text.length > MAX_READ_CHARS }
      }
      case 'ocr.install':
        void this.installOcr()
        return true
      case 'files.similar': {
        const uids = checkUids(params.uids)
        this.similar?.abort() // only the latest request matters, and each reads every vector
        this.similar = new AbortController()
        return similarFiles(this.db, uids, this.embedder, this.similar.signal)
      }
      case 'files.dropped': {
        const paths = checkPaths(params.paths)
        this.similar?.abort() // one comparison at a time: each reads every vector
        this.similar = new AbortController()
        const visual =
          this.visual.state === 'ready'
            ? { embedImage: this.visualHost.embedImage.bind(this.visualHost), index: this.visualVectors, model: VISUAL_ID, vector: (id: number) => visualVector(this.db, VISUAL_ID, id) }
            : null
        return similarToDropped(this.db, paths, { embedder: this.embedder, pool: this.pool, visual, signal: this.similar.signal })
      }
      case 'files.dropped.cancel':
        this.similar?.abort()
        return true
      case 'answer':
        return this.answer(str('query').slice(0, 500))
      case 'llm.status':
        return this.llm.status()
      case 'llm.install':
        this.llm.startInstall(str('id'))
        return true
      case 'llm.cancelInstall':
        this.llm.cancelInstall()
        return true
      case 'llm.select':
        await this.llm.select(str('id'))
        return true
      case 'llm.load':
        await this.llm.acquire()
        return true
      case 'llm.unload':
        await this.llm.unload()
        return true
      case 'llm.verify':
        return this.llm.verify(str('id'))
      case 'llm.remove':
        await this.llm.remove(str('id'))
        return true
      case 'generate.start':
        return this.jobs.start(str('query').slice(0, 500), params.mode)
      case 'generate.get':
        return this.jobs.get(str('id'))
      case 'generate.cancel':
        return this.jobs.cancel(str('id'))
      default:
        throw new Error(`Unknown method: ${method}`)
    }
  }
}
