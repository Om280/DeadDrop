import { randomUUID } from 'node:crypto'
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Db } from '../db.ts'
import { installModel, modelDir, verifyModel } from '../model.ts'
import { findModel, LLM_CATALOG, type LlmModel } from './catalog.ts'
import { GenerationCancelled, loadLlamaEngine, type LlmEngine } from './engine.ts'
import { basicHardware, probeGpu, recommend, type Hardware } from './hardware.ts'
import { detectMode, MODES, synthesize, type Evidence, type GroundedAnswer, type Mode } from './synthesize.ts'

export type LlmState = 'not_installed' | 'downloading' | 'verifying' | 'installing' | 'installed' | 'loading' | 'ready' | 'generating' | 'error'
export type EngineFactory = (root: string, m: LlmModel) => Promise<LlmEngine>

const IDLE_UNLOAD_MS = 10 * 60_000

/**
 * Owns the generative model: catalog, verified install, load/unload, idle release and measured speed.
 * States are explicit; "ready" is only reported after the model has actually loaded.
 */
export class LlmManager {
  readonly root: string
  private db: Db
  private factory: EngineFactory
  private probe: typeof probeGpu
  engine: LlmEngine | null = null
  state: LlmState = 'not_installed'
  progress?: number
  error?: string
  private loading: Promise<LlmEngine> | null = null
  private install: { id: string; abort: AbortController } | null = null
  private idle: NodeJS.Timeout | null = null
  private gpuProbe: Promise<void> | null = null
  private busy = 0

  constructor(root: string, db: Db, factory: EngineFactory = loadLlamaEngine, probe: typeof probeGpu = probeGpu) {
    this.probe = probe
    this.root = root
    this.db = db
    this.factory = factory
  }

  get activeId(): string | null {
    const r = this.db.prepare("select value from settings where key = 'llm.active'").get() as { value: string } | undefined
    return r?.value ?? null
  }
  private setActive(id: string | null) {
    if (id) this.db.prepare("insert or replace into settings(key, value) values ('llm.active', ?)").run(id)
    else this.db.prepare("delete from settings where key = 'llm.active'").run()
  }
  private speeds(): Record<string, number> {
    const rows = this.db.prepare("select key, value from settings where key like 'llm.speed.%'").all() as { key: string; value: string }[]
    return Object.fromEntries(rows.map((r) => [r.key.slice(10), Number(r.value)]))
  }
  recordSpeed(id: string, tps: number) {
    if (tps > 0) this.db.prepare('insert or replace into settings(key, value) values (?, ?)').run(`llm.speed.${id}`, String(tps))
  }

  /** Quick check (sizes only); the full SHA-256 runs at install and on verify(). */
  async isInstalled(m: LlmModel): Promise<boolean> {
    for (const f of m.manifest.files) {
      const s = await stat(join(modelDir(this.root, m.manifest), f.path)).catch(() => null)
      if (!s || s.size !== f.size) return false
    }
    return true
  }

  /** Recomputes the idle state from disk (startup, after install/remove). */
  async refresh(): Promise<void> {
    if (this.install || this.loading || this.engine) return
    const m = findModel(this.activeId)
    this.state = m && (await this.isInstalled(m)) ? 'installed' : 'not_installed'
  }

  /**
   * GPU facts come from a 10–15 s llama.cpp probe, so it runs once in the background and is cached for a
   * week; until it finishes, recommendations use RAM, CPU and disk, and say the GPU check is pending.
   */
  private gpuInfo(): { gpu: Hardware['gpu']; error?: string } | null {
    const row = this.db.prepare("select value from settings where key = 'llm.gpu'").get() as { value: string } | undefined
    const cached = row ? (JSON.parse(row.value) as { gpu: Hardware['gpu']; error?: string; at: number }) : null
    if (cached && Date.now() - cached.at < 7 * 86_400_000) return cached
    this.gpuProbe ??= this.probe()
      .then((g) => void this.db.prepare("insert or replace into settings(key, value) values ('llm.gpu', ?)").run(JSON.stringify({ ...g, at: Date.now() })))
      .catch(() => {})
      .finally(() => (this.gpuProbe = null))
    return cached
  }

  async status() {
    const hw = await basicHardware(this.root)
    const g = this.gpuInfo()
    hw.gpu = g?.gpu ?? null
    hw.gpuPending = !g
    if (g?.error) hw.gpuError = g.error
    const recs = recommend(hw, LLM_CATALOG, this.speeds())
    const models = await Promise.all(
      LLM_CATALOG.map(async (m) => ({
        name: m.name,
        tier: m.tier,
        params: m.params,
        quant: m.quant,
        licence: m.licence,
        licenceUrl: m.licenceUrl,
        description: m.description,
        ramGB: m.ramGB,
        contextSize: m.contextSize,
        sizeBytes: m.manifest.files.reduce((n, f) => n + f.size, 0),
        revision: m.manifest.revision,
        installed: await this.isInstalled(m),
        measuredTokPerSec: this.speeds()[m.id] ?? null,
        ...recs.find((r) => r.id === m.id)!,
      })),
    )
    return {
      active: this.activeId,
      state: this.state,
      progress: this.progress,
      error: this.error,
      installing: this.install?.id ?? null,
      backend: this.engine?.backend ?? null,
      hardware: hw,
      models,
      storageBytes: models.filter((m) => m.installed).reduce((n, m) => n + m.sizeBytes, 0),
    }
  }

  /** Download + verify + install. Runs in the background; progress is read through status(). */
  startInstall(id: string): void {
    const m = findModel(id)
    if (!m) throw new Error('Unknown model')
    if (this.install) throw new Error('Another model is already downloading')
    const abort = new AbortController()
    this.install = { id, abort }
    this.state = 'downloading'
    this.progress = 0
    this.error = undefined
    void installModel(this.root, {
      manifest: m.manifest,
      signal: abort.signal,
      onProgress: (p) => (this.progress = p),
      onPhase: (ph) => (this.state = ph),
    })
      .then(async () => {
        this.install = null
        this.progress = undefined
        await this.select(id)
      })
      .catch((e) => {
        this.install = null
        this.progress = undefined
        this.state = 'error'
        this.error = abort.signal.aborted ? 'Download cancelled' : String((e as Error).message ?? e)
      })
  }

  cancelInstall(): void {
    this.install?.abort.abort()
  }

  /** Makes a model the active one (unloading another). Does not load it: loading happens on first use. */
  async select(id: string): Promise<void> {
    const m = findModel(id)
    if (!m) throw new Error('Unknown model')
    if (!(await this.isInstalled(m))) throw new Error(`${m.name} is not installed`)
    if (this.activeId !== id) await this.unload()
    this.setActive(id)
    this.error = undefined
    await this.refresh()
  }

  async verify(id: string): Promise<string[]> {
    const m = findModel(id)
    if (!m) throw new Error('Unknown model')
    return verifyModel(this.root, m.manifest)
  }

  async remove(id: string): Promise<void> {
    const m = findModel(id)
    if (!m) throw new Error('Unknown model')
    if (this.activeId === id) {
      await this.unload()
      this.setActive(null)
    }
    await rm(modelDir(this.root, m.manifest), { recursive: true, force: true })
    // Remove the now-empty publisher folder too (e.g. models/llm/Qwen).
    const owner = join(this.root, m.manifest.repo.split('/')[0])
    if ((await readdir(owner).catch(() => ['x'])).length === 0) await rm(owner, { recursive: true, force: true })
    this.error = undefined
    await this.refresh()
  }

  /** Loads the active model if needed. Concurrent callers share one load. */
  async acquire(): Promise<LlmEngine> {
    if (this.engine) {
      this.touch()
      return this.engine
    }
    if (this.loading) return this.loading
    const m = findModel(this.activeId)
    if (!m) throw new Error('No language model is selected. Install one in Settings.')
    if (!(await this.isInstalled(m))) throw new Error(`${m.name} is not installed`)
    this.state = 'loading'
    this.error = undefined
    this.loading = this.factory(this.root, m)
      .then((e) => {
        this.engine = e
        this.state = 'ready'
        this.touch()
        return e
      })
      .catch((e) => {
        this.state = 'error'
        const msg = String((e as Error).message ?? e)
        this.error = /alloc|memory|OOM/i.test(msg) ? `Not enough memory to load ${m.name}. Choose a smaller model.` : `Could not load ${m.name}: ${msg}`
        throw new Error(this.error)
      })
      .finally(() => (this.loading = null))
    return this.loading
  }

  async unload(): Promise<void> {
    if (this.idle) clearTimeout(this.idle)
    const e = this.engine ?? (await this.loading?.catch(() => null))
    this.engine = null
    if (e) await e.dispose()
    await this.refresh()
  }

  /** Marks generation in progress (for the state) and releases memory after idle time. */
  begin() {
    this.busy++
    this.state = 'generating'
  }
  end() {
    this.busy = Math.max(0, this.busy - 1)
    if (!this.busy && this.engine) this.state = 'ready'
    this.touch()
  }
  private touch() {
    if (this.idle) clearTimeout(this.idle)
    this.idle = setTimeout(() => void (this.busy ? this.touch() : this.unload()), IDLE_UNLOAD_MS)
    this.idle.unref()
  }

  async close() {
    this.cancelInstall()
    await this.unload()
  }
}

export interface Job {
  id: string
  query: string
  mode: Mode
  state: 'retrieving' | 'loading' | 'generating' | 'verifying' | 'done' | 'abstained' | 'error' | 'cancelled'
  tokens: number
  result?: GroundedAnswer
  note?: string
  error?: string
  startedAt: number
}

export type EvidenceFn = (query: string) => Promise<{ coverage: 'sufficient' | 'partial' | 'insufficient'; evidence: Evidence[]; note?: string; suggestions: string[] }>

/**
 * Generation jobs. One runs at a time: asking the same question again returns the running job, a new
 * question cancels the previous one (the user has moved on). Results are only exposed once validated.
 */
export class Jobs {
  private jobs = new Map<string, Job & { abort: AbortController }>()
  private manager: LlmManager
  private evidenceFor: EvidenceFn

  constructor(manager: LlmManager, evidenceFor: EvidenceFn) {
    this.manager = manager
    this.evidenceFor = evidenceFor
  }

  start(query: string, mode?: unknown): string {
    const m: Mode = typeof mode === 'string' && (MODES as string[]).includes(mode) ? (mode as Mode) : detectMode(query)
    for (const j of this.jobs.values()) {
      const live = !['done', 'abstained', 'error', 'cancelled'].includes(j.state)
      if (live && j.query === query && j.mode === m) return j.id
      if (live) this.cancel(j.id)
    }
    const job = { id: randomUUID(), query, mode: m, state: 'retrieving' as Job['state'], tokens: 0, startedAt: Date.now(), abort: new AbortController() }
    this.jobs.set(job.id, job)
    void this.run(job)
    // Keep the last few finished jobs readable; drop older ones.
    const done = [...this.jobs.values()].filter((j) => j.id !== job.id).sort((a, b) => a.startedAt - b.startedAt)
    for (const j of done.slice(0, Math.max(0, done.length - 4))) this.jobs.delete(j.id)
    return job.id
  }

  private async run(job: Job & { abort: AbortController }) {
    const signal = job.abort.signal
    try {
      const ev = await this.evidenceFor(job.query)
      signal.throwIfAborted()
      if (ev.coverage === 'insufficient' || !ev.evidence.length) {
        job.state = 'abstained'
        job.note = ev.note ?? 'Your indexed files do not contain enough relevant material to answer this.'
        return
      }
      job.state = 'loading'
      const engine = await this.manager.acquire()
      signal.throwIfAborted()
      job.state = 'generating'
      this.manager.begin()
      try {
        job.result = await synthesize(engine, job.query, job.mode, ev.evidence, {
          signal,
          onProgress: (p) => {
            job.tokens = p.tokens
            job.state = p.phase
          },
        })
      } finally {
        this.manager.end()
      }
      this.manager.recordSpeed(engine.modelId, job.result.stats.tokensPerSecond)
      job.state = 'done'
    } catch (e) {
      if (signal.aborted || e instanceof GenerationCancelled) job.state = 'cancelled'
      else {
        job.state = 'error'
        job.error = String((e as Error).message ?? e)
      }
    }
  }

  get(id: string): Job | null {
    const j = this.jobs.get(id)
    if (!j) return null
    const { abort: _a, ...pub } = j
    return pub
  }

  cancel(id: string): boolean {
    const j = this.jobs.get(id)
    if (!j || ['done', 'abstained', 'error', 'cancelled'].includes(j.state)) return false
    j.abort.abort()
    j.state = 'cancelled'
    return true
  }

  cancelAll() {
    for (const j of this.jobs.values()) this.cancel(j.id)
  }
}
