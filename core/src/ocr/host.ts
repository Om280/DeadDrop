import { ChildHost, type ChildAnswer, type ChildOptions } from '../child.ts'
import type { OcrModels, OcrResult, OcrTask, RenderResult, RenderTask } from './types.ts'

export type HostMessage = { id: number } & ({ kind: 'ocr'; task: OcrTask; models: OcrModels } | { kind: 'render'; task: RenderTask })
export type WorkerMessage = ChildAnswer<OcrResult | RenderResult>

export class OcrHost extends ChildHost<HostMessage> {
  private models: OcrModels

  /** The worker reports progress at most every second, after model runs. */
  constructor(opts: ChildOptions & { models: OcrModels }) {
    super('OCR', new URL('./worker.ts', import.meta.url), true, opts)
    this.models = opts.models
  }

  run(task: OcrTask, signal?: AbortSignal): Promise<OcrResult> {
    return this.add({ id: this.nextId(), kind: 'ocr', task, models: this.models }, false, signal)
  }

  /** A preview somebody is waiting for: goes ahead of waiting OCR jobs. */
  render(task: RenderTask, signal?: AbortSignal): Promise<RenderResult> {
    return this.add({ id: this.nextId(), kind: 'render', task }, true, signal)
  }
}
