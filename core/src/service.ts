import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { openDb, purgeDeleted, readStats, type Db } from './db.ts'
import { loadEmbedder, MODEL } from './embed.ts'
import { addFolder, indexAll, listFolders, removeFolder, type Progress } from './indexer.ts'
import { BGE_SMALL, installModel } from './model.ts'
import { ExtractPool } from './pool.ts'
import { search, VectorIndex } from './search.ts'
import type { Embedder, IndexState } from './types.ts'

export const VERSION = '0.1.0'

type ModelState = { state: 'missing' | 'downloading' | 'loading' | 'ready' | 'error'; progress?: number; error?: string }

/** One instance per process. Owns the database, the model, the extractor pool and the indexing job. */
export class Core {
  readonly db: Db
  readonly dataDir: string
  embedder: Embedder | null = null
  model: ModelState = { state: 'missing' }
  private vectors = new VectorIndex()
  private progress: Progress | null = null
  private abort: AbortController | null = null
  private rerun = false
  private lastRun: Progress | null = null
  private pool: ExtractPool | null
  private running: Promise<void> | null = null

  constructor(dataDir: string, embedder?: Embedder, opts: { pool?: ExtractPool | null } = {}) {
    mkdirSync(dataDir, { recursive: true })
    this.dataDir = dataDir
    this.db = openDb(join(dataDir, 'deaddrop.db'))
    this.pool = opts.pool === undefined ? new ExtractPool() : opts.pool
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

  startIndex(): void {
    if (this.abort) {
      this.rerun = true
      return
    }
    const abort = (this.abort = new AbortController())
    this.running = indexAll(this.db, { signal: abort.signal, embedder: this.embedder, pool: this.pool, onProgress: (p) => (this.progress = p) })
      .then((p) => {
        this.lastRun = p
      })
      .catch((e) => {
        this.lastRun = { running: false, phase: 'idle', done: 0, total: 0, current: '', issues: [], lastError: String((e as Error).message ?? e) }
      })
      .finally(() => {
        this.vectors.version++
        this.progress = null
        this.abort = null
        this.running = null
        if (this.rerun) {
          this.rerun = false
          this.startIndex()
        }
      })
  }

  cancelIndex(): void {
    this.rerun = false
    this.abort?.abort()
  }

  /** Stops indexing, terminates extraction workers and closes the database. */
  async close(): Promise<void> {
    this.cancelIndex()
    await this.running?.catch(() => {})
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
    return { kind: 'ready', folders: folders.length, files: readStats(this.db).indexed }
  }

  status() {
    return {
      version: VERSION,
      folders: listFolders(this.db),
      index: this.indexState(),
      model: { ...this.model, id: MODEL.id, revision: BGE_SMALL.revision, approxMB: MODEL.approxMB },
      counts: readStats(this.db),
      issues: (this.progress ?? this.lastRun)?.issues.slice(0, 50) ?? [],
    }
  }

  async search(query: string) {
    if (readStats(this.db).indexed === 0) return { status: 'unavailable' as const, reason: 'no_index' as const }
    const e = this.embedder
    const r = await search(this.db, query, { embedder: e, vectors: this.vectors, strongCosine: e?.strongCosine, floor: e?.floor })
    return { status: 'ok' as const, ...r }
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
        this.startIndex()
        return f
      }
      case 'folders.remove':
        removeFolder(this.db, str('path'))
        this.vectors.version++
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
      default:
        throw new Error(`Unknown method: ${method}`)
    }
  }
}
