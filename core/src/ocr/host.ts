import { fork, type ChildProcess, type ForkOptions } from 'node:child_process'
import { constants, setPriority } from 'node:os'
import { fileURLToPath } from 'node:url'
import { SkipFile } from '../extract.ts'
import type { OcrModels, OcrResult, OcrTask, RenderResult, RenderTask } from './types.ts'

export type HostMessage = { id: number } & ({ kind: 'ocr'; task: OcrTask; models: OcrModels } | { kind: 'render'; task: RenderTask })
export type WorkerMessage = { id: number } & ({ progress: true } | { ok: true; result: OcrResult | RenderResult } | { ok: false; skip: boolean; message: string })

interface Job {
  message: HostMessage
  resolve: (r: never) => void
  reject: (e: unknown) => void
  signal?: AbortSignal
  onAbort?: () => void
  timer?: NodeJS.Timeout
}

/** One job at a time in one child process, started on demand and stopped when idle. */
export class OcrHost {
  private models: OcrModels
  private workerUrl: URL
  private timeoutMs: number
  private idleMs: number
  private child: ChildProcess | null = null
  private live = new Set<ChildProcess>()
  private queue: Job[] = []
  private current: Job | null = null
  private idleTimer: NodeJS.Timeout | undefined
  private nextId = 1
  private closed = false

  /** timeoutMs: without an answer or progress (reported at most every second, after model runs) the child is killed and the job fails. */
  constructor(opts: { models: OcrModels; workerUrl?: URL; timeoutMs?: number; idleMs?: number }) {
    this.models = opts.models
    this.workerUrl = opts.workerUrl ?? new URL('./worker.ts', import.meta.url)
    this.timeoutMs = opts.timeoutMs ?? 120_000
    this.idleMs = opts.idleMs ?? 60_000
  }

  run(task: OcrTask, signal?: AbortSignal): Promise<OcrResult> {
    return this.add({ id: this.nextId++, kind: 'ocr', task, models: this.models }, signal)
  }

  /** A preview somebody is waiting for: goes ahead of waiting OCR jobs. */
  render(task: RenderTask, signal?: AbortSignal): Promise<RenderResult> {
    return this.add({ id: this.nextId++, kind: 'render', task }, signal)
  }

  get pid(): number | undefined {
    return this.child?.pid
  }

  async close(): Promise<void> {
    this.closed = true
    const error = new Error('OCR host is closed')
    for (const job of this.queue.splice(0)) this.settle(job, () => job.reject(error))
    this.fail(error)
    this.kill()
    await Promise.all([...this.live].map((c) => new Promise((r) => c.once('exit', r))))
  }

  private add<T>(message: HostMessage, signal?: AbortSignal): Promise<T> {
    if (this.closed) return Promise.reject(new Error('OCR host is closed'))
    if (signal?.aborted) return Promise.reject(signal.reason)
    return new Promise<T>((resolve, reject) => {
      const job: Job = { message, resolve, reject, signal }
      job.onAbort = () => {
        if (this.current === job) {
          this.fail(signal!.reason) // native work cannot be interrupted: the child goes with it
          this.kill()
        } else {
          this.queue = this.queue.filter((j) => j !== job)
          this.settle(job, () => reject(signal!.reason))
        }
        this.pump()
      }
      signal?.addEventListener('abort', job.onAbort, { once: true })
      const at = message.kind === 'render' ? this.queue.findIndex((j) => j.message.kind === 'ocr') : -1
      this.queue.splice(at < 0 ? this.queue.length : at, 0, job)
      this.pump()
    })
  }

  private settle(job: Job, done: () => void) {
    clearTimeout(job.timer)
    job.signal?.removeEventListener('abort', job.onAbort!)
    if (this.current === job) this.current = null
    done()
  }

  private fail(error: unknown) {
    const job = this.current
    if (job) this.settle(job, () => job.reject(error))
  }

  private kill() {
    clearTimeout(this.idleTimer)
    this.child?.kill('SIGKILL')
    this.child = null
  }

  private spawn(): ChildProcess {
    // stdout carries the core's JSON protocol and must never reach the child. windowsHide is missing from ForkOptions.
    const options: ForkOptions & { windowsHide: boolean } = { execPath: process.execPath, execArgv: ['--disable-warning=ExperimentalWarning'], stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true }
    const child = fork(fileURLToPath(this.workerUrl), options)
    this.live.add(child)
    let gone = false
    const lost = (why: string) => {
      if (gone) return
      gone = true
      this.live.delete(child)
      if (this.child !== child) return // killed on purpose; its job is settled already
      this.child = null
      clearTimeout(this.idleTimer)
      this.fail(new Error('OCR worker crashed (' + why + ')'))
      this.pump()
    }
    child.on('message', (m: WorkerMessage) => this.receive(child, m))
    child.on('error', (e) => lost(e.message))
    child.on('exit', (code, signal) => lost(signal ?? 'exit ' + code))
    child.unref()
    child.channel?.unref()
    if (child.pid) {
      try {
        setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL)
      } catch {} // already gone: 'exit' reports it
    }
    this.child = child
    return child
  }

  private receive(child: ChildProcess, m: WorkerMessage) {
    const job = this.current
    if (child !== this.child || !job || job.message.id !== m.id) return
    if ('progress' in m) return this.startTimer(job)
    this.settle(job, () => (m.ok ? job.resolve(m.result as never) : job.reject(m.skip ? new SkipFile(m.message) : new Error(m.message))))
    this.pump()
  }

  private startTimer(job: Job) {
    clearTimeout(job.timer)
    job.timer = setTimeout(() => {
      this.fail(new Error('OCR timed out'))
      this.kill()
      this.pump()
    }, this.timeoutMs)
    job.timer.unref()
  }

  private pump() {
    if (this.closed || this.current) return
    clearTimeout(this.idleTimer)
    const job = this.queue.shift()
    if (!job) {
      if (this.child) {
        this.idleTimer = setTimeout(() => this.kill(), this.idleMs)
        this.idleTimer.unref()
      }
      return
    }
    this.current = job
    this.startTimer(job)
    const child = this.child ?? this.spawn()
    child.send(job.message, () => {}) // a failed send means the child is gone, which 'exit' reports
  }
}
