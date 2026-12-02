import { ChildHost, type ChildAnswer, type ChildOptions } from '../child.ts'

export interface ImageTask {
  path: string
  ext: string
}

export type VisualMessage = { id: number; modelDir: string; cpu: boolean } & ({ kind: 'image'; task: ImageTask } | { kind: 'text'; text: string })
export type VisualAnswer = ChildAnswer<number[]>

/**
 * Unit vectors of VISUAL_DIMS. A query goes ahead of waiting images. Aborting gives up the answer at once while the child
 * finishes that one image or query: killing it would make the next query wait for the models to load again.
 */
export class VisualHost extends ChildHost<VisualMessage> {
  private modelDir: string
  /** Set after a crash or a stall: the GPU may be why, and a fresh child would try it again. */
  private cpu = false

  constructor(opts: ChildOptions & { modelDir: string }) {
    // Loading takes about 2 s on an idle machine and far longer under memory pressure: keep the models (about half a
    // gigabyte) through a burst of searches, and give them back after a minute.
    super('Visual', new URL('./worker.ts', import.meta.url), false, { idleMs: 60_000, ...opts })
    this.modelDir = opts.modelDir
  }

  embedImage(task: ImageTask, signal?: AbortSignal): Promise<Float32Array> {
    return this.embed({ id: this.nextId(), modelDir: this.modelDir, cpu: this.cpu, kind: 'image', task }, false, signal)
  }

  embedText(text: string, signal?: AbortSignal): Promise<Float32Array> {
    return this.embed({ id: this.nextId(), modelDir: this.modelDir, cpu: this.cpu, kind: 'text', text }, true, signal)
  }

  private async embed(message: VisualMessage, urgent: boolean, signal?: AbortSignal): Promise<Float32Array> {
    try {
      return Float32Array.from(await this.add<number[]>(message, urgent, signal))
    } catch (e) {
      if (/crashed|timed out/.test((e as Error)?.message ?? '')) this.cpu = true
      throw e
    }
  }
}
