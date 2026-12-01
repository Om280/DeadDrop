import { readFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import * as ort from 'onnxruntime-node'
import { charset, parseDet, parseRec } from './config.ts'
import { dbBoxes, detInput, detSize, tiles } from './detect.ts'
import { readingOrder } from './order.ts'
import { cropStrip, ctcDecode, quadSize, splitStrip, type Strip } from './recognize.ts'
import type { OcrModels, OcrRegion, Quad, Rgba } from './types.ts'

/** Lines read with less confidence than this are dropped: they are mostly texture mistaken for text. */
export const MIN_CONFIDENCE = 0.5
/** Below RETRY a line may be upside down; the flipped reading wins only if it is clearly good. */
const RETRY = 0.75
const FLIPPED = 0.85

/** The narrowest input the model was exported for; measured more reliable than 320 for lone characters. */
const MIN_WIDTH = 160

export interface OcrEngine {
  /** progress is called after every model run. */
  recognize(image: Rgba, progress?: () => void): Promise<OcrRegion[]>
  close(): Promise<void>
}

interface Line {
  quad: Quad
  turns: number
}

export async function createEngine(models: OcrModels): Promise<OcrEngine> {
  const [detYml, recYml] = await Promise.all([models.det, models.rec].map((d) => readFile(join(d, 'inference.yml'), 'utf8')))
  const detCfg = parseDet(detYml)
  const recCfg = parseRec(recYml)
  const [, H, probeWidth] = recCfg.imageShape
  const options: ort.InferenceSession.SessionOptions = {
    intraOpNumThreads: Math.max(1, availableParallelism() >> 1),
    interOpNumThreads: 1,
    enableMemPattern: false, // input shapes change on every run
    logSeverityLevel: 3,
  }
  const det = await ort.InferenceSession.create(join(models.det, 'inference.onnx'), options)
  let rec: ort.InferenceSession
  try {
    rec = await ort.InferenceSession.create(join(models.rec, 'inference.onnx'), options)
  } catch (e) {
    await det.release()
    throw e
  }
  const close = async () => void (await Promise.all([det.release(), rec.release()]))

  async function run(session: ort.InferenceSession, data: Float32Array, dims: number[]) {
    const input = new ort.Tensor('float32', data, dims)
    const out = (await session.run({ [session.inputNames[0]]: input }))[session.outputNames[0]]
    return { data: out.data as Float32Array, dims: out.dims, dispose: () => out.dispose() }
  }

  // Checks the dictionary against the model before any file is read.
  let chars: string[]
  try {
    const probe = await run(rec, new Float32Array(3 * H * probeWidth), [1, 3, H, probeWidth])
    chars = charset(recCfg.dict, probe.dims[2])
  } catch (e) {
    await close()
    throw e
  }

  async function detect(image: Rgba, progress: () => void): Promise<Quad[]> {
    const size = detSize(image.width, image.height)
    const map = new Float32Array(size.width * size.height)
    for (const ty of tiles(size.height)) {
      for (const tx of tiles(size.width)) {
        const out = await run(det, detInput(image, size, tx.at, ty.at, tx.size, ty.size, detCfg), [1, 3, ty.size, tx.size])
        if (out.data.length !== ty.size * tx.size) throw new Error('OCR model mismatch: unexpected detection output ' + out.dims.join('×'))
        for (let y = ty.from; y < ty.to; y++) {
          const row = (y - ty.at) * tx.size - tx.at
          map.set(out.data.subarray(row + tx.from, row + tx.to), y * size.width + tx.from)
        }
        out.dispose()
        progress()
      }
    }
    return dbBoxes(map, size.width, size.height, image.width, image.height, detCfg)
  }

  async function read(image: Rgba, lines: Line[], progress: () => void): Promise<{ text: string; confidence: number }[]> {
    const out: { text: string; confidence: number }[] = []
    for (const l of lines) {
      const { parts, joins } = splitStrip(cropStrip(image, l.quad, l.turns, H), H)
      let text = '', sum = 0, length = 0
      for (const [i, part] of parts.entries()) {
        const t = await readStrip(part)
        progress()
        text += (i ? joins[i - 1] : '') + t.text
        sum += t.confidence * t.text.length
        length += t.text.length
      }
      out.push({ text: text.trim(), confidence: length ? sum / length : 0 })
    }
    return out
  }

  // One line per run: on CPU, batches of similar lines measured no faster per line (1 vs 8 lines of 800 px at 1, 2, 3
  // and 6 threads) and add padding.
  async function readStrip(s: Strip) {
    const W = Math.max(MIN_WIDTH, Math.ceil(s.width / 8) * 8)
    const data = new Float32Array(3 * H * W) // padding is 0, as in training
    for (let y = 0; y < 3 * H; y++) data.set(s.data.subarray(y * s.width, (y + 1) * s.width), y * W)
    const out = await run(rec, data, [1, 3, H, W])
    const t = ctcDecode(out.data, out.dims[1], out.dims[2], chars)
    out.dispose()
    return t
  }

  async function recognize(image: Rgba, progress = () => {}): Promise<OcrRegion[]> {
    const quads = await detect(image, progress)
    const lines = quads.map((quad): Line => {
      const { w, h } = quadSize(quad)
      return { quad, turns: h >= 1.5 * w ? 1 : 0 } // PaddleOCR's rule for vertical lines
    })
    const found = await read(image, lines, progress)
    const doubt = lines.flatMap((l, i) => (l.turns === 1 || found[i].confidence < RETRY ? [i] : []))
    const flipped = await read(image, doubt.map((i) => ({ ...lines[i], turns: lines[i].turns + 2 })), progress)
    doubt.forEach((i, n) => {
      const upright = lines[i].turns === 0
      if (flipped[n].confidence > found[i].confidence && (!upright || flipped[n].confidence >= FLIPPED)) {
        found[i] = flipped[n]
        lines[i].turns += 2
      }
    })
    const kept = lines.map((l, i) => ({ ...l, ...found[i] })).filter((l) => l.text && l.confidence >= MIN_CONFIDENCE)
    return readingOrder(kept).map((i) => ({
      text: kept[i].text,
      confidence: Math.round(kept[i].confidence * 1000) / 1000,
      quad: kept[i].quad.map((v) => Math.round(v * 10) / 10) as Quad,
    }))
  }

  return { recognize, close }
}
