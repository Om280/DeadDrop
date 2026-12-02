// Child process: one job at a time over IPC, like ocr/worker.ts. stdout is closed by the host.
import { SkipFile } from '../extract.ts'
import { decodeImage, IMAGE_EXTS } from '../ocr/image.ts'
import { fitSize, shorten, VisualEngine } from './engine.ts'
import type { VisualAnswer, VisualMessage } from './host.ts'
import { VISUAL_DIMS } from './manifest.ts'

const send = (m: VisualAnswer) => process.send?.(m)
let engine: VisualEngine | undefined
// The GPU reads a picture some 14 times faster than the CPU here; any failure of it falls back to the CPU for good.
let gpu = process.env.DEADDROP_VISUAL_CPU !== '1'
// Checked inside the fallback: a GPU that returns nothing usable has failed too.
const vector = async (m: VisualMessage) => shorten(await embed(m), VISUAL_DIMS)

async function embed(m: VisualMessage): Promise<Float32Array> {
  engine ??= new VisualEngine(m.modelDir, gpu ? ['webgpu', 'cpu'] : undefined)
  if (m.kind === 'text') return engine.embedText(m.text)
  if (!IMAGE_EXTS.includes(m.task.ext)) throw new SkipFile('Unsupported file type')
  return engine.embedImage(await decodeImage(m.task.path, fitSize))
}

process.on('message', async (m: VisualMessage) => {
  if (m.cpu) gpu = false
  try {
    const v = await vector(m).catch((e) => {
      if (!gpu || e instanceof SkipFile) throw e
      gpu = false
      engine = undefined
      return vector(m)
    })
    send({ id: m.id, ok: true, result: [...v] })
  } catch (e) {
    send({ id: m.id, ok: false, skip: e instanceof SkipFile, message: String((e as Error)?.message ?? e) })
  }
})
process.on('disconnect', () => process.exit(0))
