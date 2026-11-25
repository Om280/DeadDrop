import { availableParallelism } from 'node:os'
import { Worker } from 'node:worker_threads'
import { SkipFile } from './extract.ts'
import type { ExtractResult, FileFamily } from './types.ts'

export interface ExtractTask {
  path: string
  ext: string
  family: FileFamily
}

interface Slot {
  worker: Worker
  job: { id: number; resolve: (r: ExtractResult) => void; reject: (e: Error) => void; timer: NodeJS.Timeout } | null
  timedOut?: boolean
}

/**
 * A small pool of extraction workers. Parsing PDFs and DOCX is CPU-bound; doing it here keeps the
 * core's main thread free to answer search and status calls during indexing. A worker that crashes
 * or exceeds the timeout fails only its own file and is replaced.
 */
export class ExtractPool {
  readonly size: number
  private slots: Slot[] = []
  private queue: { task: ExtractTask; resolve: (r: ExtractResult) => void; reject: (e: Error) => void }[] = []
  private nextId = 1
  private closed = false

  private workerUrl: URL
  private timeoutMs: number

  constructor(size = Math.max(1, Math.min(3, availableParallelism() - 1)), workerUrl = new URL('./extract-worker.ts', import.meta.url), timeoutMs = 120_000) {
    this.size = size
    this.workerUrl = workerUrl
    this.timeoutMs = timeoutMs
  }

  run(task: ExtractTask): Promise<ExtractResult> {
    if (this.closed) return Promise.reject(new Error('Extractor pool is closed'))
    return new Promise((resolve, reject) => {
      this.queue.push({ task, resolve, reject })
      this.pump()
    })
  }

  private spawn(): Slot {
    const slot: Slot = { worker: new Worker(this.workerUrl, { execArgv: ['--disable-warning=ExperimentalWarning'] }), job: null }
    slot.worker.unref() // idle workers never keep the process alive
    slot.worker.on('message', (m: { id: number; ok: boolean; result?: ExtractResult; skip?: boolean; message?: string }) => {
      const job = slot.job
      if (!job || job.id !== m.id) return
      clearTimeout(job.timer)
      slot.job = null
      if (m.ok) job.resolve(m.result!)
      else job.reject(m.skip ? new SkipFile(m.message) : new Error(m.message))
      this.pump()
    })
    const fail = (why: string) => {
      const job = slot.job
      slot.job = null
      this.slots = this.slots.filter((s) => s !== slot)
      if (job) {
        clearTimeout(job.timer)
        job.reject(new Error(slot.timedOut ? 'Extraction timed out' : why))
      }
      this.pump()
    }
    slot.worker.on('error', (e: Error) => fail(`Extractor crashed: ${e.message}`))
    slot.worker.on('exit', (code) => fail(`Extractor crashed (exit ${code})`))
    this.slots.push(slot)
    return slot
  }

  private pump() {
    if (this.closed) return
    while (this.queue.length) {
      let slot = this.slots.find((s) => !s.job)
      if (!slot && this.slots.length < this.size) slot = this.spawn()
      if (!slot) return
      const { task, resolve, reject } = this.queue.shift()!
      const id = this.nextId++
      const timer = setTimeout(() => {
        // A file that hangs the parser: kill that worker; the exit handler fails the job.
        slot!.timedOut = true
        void slot!.worker.terminate()
      }, this.timeoutMs)
      slot.job = { id, resolve, reject, timer }
      slot.worker.postMessage({ id, ...task })
    }
  }

  async close(): Promise<void> {
    this.closed = true
    for (const q of this.queue.splice(0)) q.reject(new Error('Extractor pool is closed'))
    const slots = this.slots.splice(0)
    await Promise.all(slots.map((s) => s.worker.terminate()))
  }

  get workers() {
    return this.slots.length
  }
}
