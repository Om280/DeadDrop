// EmbeddingGemma 2 on ONNX Runtime. The parts load on first use: text needs the tokenizer and the text model, an image
// the vision encoder and the text model, so text-only use never loads the vision encoder.
import { readFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { PreTrainedTokenizer } from '@huggingface/transformers'
import * as ort from 'onnxruntime-node'
import type { Rgba } from '../ocr/types.ts'

const PATCH = 16
/** The vision encoder pools 3×3 patches into one soft token, so a token covers 48×48 pixels. */
const CELL = 48
/** Soft tokens per image at most. The model is trained for 70, 140, 280, 560 and 1120. */
export const IMAGE_TOKENS = 70
const MAX_TEXT_TOKENS = 512
const MAX_TEXT_CHARS = 4000

/** Size the image is resized to: whole cells, the aspect ratio kept as well as they allow. As Gemma4ImageProcessor does. */
export function fitSize(width: number, height: number, tokens = IMAGE_TOKENS): [number, number] {
  const factor = Math.sqrt((tokens * CELL * CELL) / (width * height))
  const cells = (side: number) => Math.floor((side * factor) / CELL)
  let w = cells(width), h = cells(height)
  if (!h) [w, h] = [Math.min(Math.floor(width / height), tokens), 1]
  else if (!w) [w, h] = [1, Math.min(Math.floor(height / width), tokens)]
  return [w * CELL, h * CELL]
}

/** Row-major 16×16 patches of interleaved RGB in 0..1, and their [column, row]. */
export function patches(image: Rgba): { values: Float32Array; positions: BigInt64Array; count: number } {
  const cols = image.width / PATCH, rows = image.height / PATCH
  const values = new Float32Array(cols * rows * PATCH * PATCH * 3)
  const positions = new BigInt64Array(cols * rows * 2)
  let v = 0, p = 0
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      positions[p++] = BigInt(col)
      positions[p++] = BigInt(row)
      for (let y = 0; y < PATCH; y++) {
        let at = ((row * PATCH + y) * image.width + col * PATCH) * 4
        for (let x = 0; x < PATCH; x++, at += 4) {
          for (let c = 0; c < 3; c++) values[v++] = image.data[at + c] / 255
        }
      }
    }
  }
  return { values, positions, count: cols * rows }
}

/** The first dims values, scaled back to unit length. */
export function shorten(v: Float32Array, dims: number): Float32Array {
  const out = v.slice(0, dims)
  const length = Math.hypot(...out)
  if (!Number.isFinite(length) || !length) throw new Error('The visual model returned no usable vector')
  return out.map((x) => x / length)
}

export class VisualEngine {
  private dir: string
  private options: ort.InferenceSession.SessionOptions
  private ids: { bos: number; eos: number; boi: number; eoi: number; image: number; media: Set<number> } | undefined
  private tokenizer: PreTrainedTokenizer | undefined
  private text: ort.InferenceSession | undefined
  private vision: ort.InferenceSession | undefined

  constructor(modelDir: string, providers?: ort.InferenceSession.SessionOptions['executionProviders']) {
    this.dir = modelDir
    this.options = {
      intraOpNumThreads: Math.max(1, availableParallelism() >> 1),
      interOpNumThreads: 1,
      enableMemPattern: false, // input shapes change on every run
      logSeverityLevel: 3,
      ...(providers && { executionProviders: providers }),
    }
  }

  /** 768 values. */
  async embedText(query: string): Promise<Float32Array> {
    const { media, eos } = await this.loadIds()
    this.tokenizer ??= new PreTrainedTokenizer(await this.json('tokenizer.json'), await this.json('tokenizer_config.json'))
    const all: number[] = this.tokenizer.encode('task: search result | query: ' + query.slice(0, MAX_TEXT_CHARS))
    // A query may spell out a media placeholder, which the model would look for pictures or sound behind.
    const tokens = all.filter((t) => !media.has(t))
    return this.run(tokens.length > MAX_TEXT_TOKENS ? [...tokens.slice(0, MAX_TEXT_TOKENS - 1), eos] : tokens)
  }

  /** 768 values. The image must already have a size fitSize gives. */
  async embedImage(image: Rgba): Promise<Float32Array> {
    const { bos, eos, boi, eoi, image: soft } = await this.loadIds()
    this.vision ??= await ort.InferenceSession.create(join(this.dir, 'onnx/vision_encoder_q4.onnx'), this.options)
    const { values, positions, count } = patches(image)
    const { image_features } = await this.vision.run({
      pixel_values: new ort.Tensor('float32', values, [1, count, values.length / count]),
      pixel_position_ids: new ort.Tensor('int64', positions, [1, count, 2]),
    })
    return this.run([bos, boi, ...new Array<number>(image_features.dims[0]).fill(soft), eoi, eos], image_features)
  }

  private async run(tokens: number[], images: ort.Tensor = none()): Promise<Float32Array> {
    this.text ??= await ort.InferenceSession.create(join(this.dir, 'onnx/model_q4.onnx'), this.options)
    const out = await this.text.run(
      {
        input_ids: new ort.Tensor('int64', BigInt64Array.from(tokens, BigInt), [1, tokens.length]),
        attention_mask: new ort.Tensor('int64', new BigInt64Array(tokens.length).fill(1n), [1, tokens.length]),
        image_features: images,
        video_features: none(),
        audio_features: none(),
      },
      ['sentence_embedding'],
    )
    return (out.sentence_embedding.data as Float32Array).slice()
  }

  private async loadIds() {
    if (this.ids) return this.ids
    const c = await this.json('config.json')
    this.ids = {
      bos: c.text_config.bos_token_id,
      eos: c.text_config.eos_token_id,
      boi: c.boi_token_id,
      eoi: c.eoi_token_id,
      image: c.image_token_id,
      media: new Set([c.image_token_id, c.video_token_id, c.audio_token_id]),
    }
    return this.ids
  }

  private async json(name: string) {
    return JSON.parse(await readFile(join(this.dir, name), 'utf8'))
  }
}

const none = () => new ort.Tensor('float32', new Float32Array(0), [0, 512])
