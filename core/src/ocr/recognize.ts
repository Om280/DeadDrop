// Line crops and CTC decoding around the recognition model.
import type { Quad, Rgba } from './types.ts'

/** The widest strip the model was exported for. */
export const MAX_WIDTH = 3200
const GAP = 12 // columns without ink at 48 px height that count as a space when a line is split there

export interface Strip {
  /** CHW, BGR, −1..1 */
  data: Float32Array
  width: number
}

export const quadSize = (q: Quad) => ({
  w: Math.max(Math.hypot(q[2] - q[0], q[3] - q[1]), Math.hypot(q[4] - q[6], q[5] - q[7])),
  h: Math.max(Math.hypot(q[6] - q[0], q[7] - q[1]), Math.hypot(q[4] - q[2], q[5] - q[3])),
})

/**
 * Straightens a quad into a strip of the given height. turns: which corner the text starts at (0 = top-left,
 * 1 = top-right and reading down, 2 = upside down, 3 = bottom-left and reading up).
 */
export function cropStrip(src: Rgba, quad: Quad, turns: number, height: number): Strip {
  const q = [...quad.slice(turns * 2), ...quad.slice(0, turns * 2)] as Quad
  const { w, h } = quadSize(q)
  const width = Math.max(8, Math.ceil((height * w) / Math.max(1, h)))
  const out = new Float32Array(3 * height * width)
  const { data } = src
  const maxX = src.width - 1, maxY = src.height - 1
  // Large text is area-averaged (up to 4×4 samples per output pixel) instead of skipping source pixels.
  const n = Math.min(4, Math.max(1, Math.round(h / height)))
  const k = 1 / (n * n * 127.5)
  const plane = height * width
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0
      for (let s = 0; s < n * n; s++) {
        const u = (x + ((s % n) + 0.5) / n) / width
        const v = (y + (Math.floor(s / n) + 0.5) / n) / height
        const t0 = (1 - u) * (1 - v), t1 = u * (1 - v), t2 = u * v, t3 = (1 - u) * v
        const px = Math.min(maxX, Math.max(0, q[0] * t0 + q[2] * t1 + q[4] * t2 + q[6] * t3 - 0.5))
        const py = Math.min(maxY, Math.max(0, q[1] * t0 + q[3] * t1 + q[5] * t2 + q[7] * t3 - 0.5))
        const x0 = px | 0, y0 = py | 0
        const fx = px - x0, fy = py - y0
        const i00 = (y0 * src.width + x0) * 4
        const i01 = x0 < maxX ? i00 + 4 : i00
        const down = y0 < maxY ? src.width * 4 : 0
        const i10 = i00 + down, i11 = i01 + down
        const w00 = (1 - fx) * (1 - fy), w01 = fx * (1 - fy), w10 = (1 - fx) * fy, w11 = fx * fy
        r += data[i00] * w00 + data[i01] * w01 + data[i10] * w10 + data[i11] * w11
        g += data[i00 + 1] * w00 + data[i01 + 1] * w01 + data[i10 + 1] * w10 + data[i11 + 1] * w11
        b += data[i00 + 2] * w00 + data[i01 + 2] * w01 + data[i10 + 2] * w10 + data[i11 + 2] * w11
      }
      const o = y * width + x
      out[o] = b * k - 1
      out[o + plane] = g * k - 1
      out[o + 2 * plane] = r * k - 1
    }
  }
  return { data: out, width }
}

/** Cuts a strip wider than max at the widest ink-free gap near the limit; joins say what goes between the parts. */
export function splitStrip(s: Strip, height: number, max = MAX_WIDTH): { parts: Strip[]; joins: string[] } {
  const parts: Strip[] = [], joins: string[] = []
  let at = 0
  while (s.width - at > max) {
    const from = at + Math.floor(max * 0.8)
    const spread = new Float32Array(at + max - from)
    let peak = 0
    for (let x = from; x < at + max; x++) {
      let lo = Infinity, hi = -Infinity
      for (let y = 0; y < height; y++) {
        const v = s.data[y * s.width + x] + s.data[(y + height) * s.width + x] + s.data[(y + 2 * height) * s.width + x]
        if (v < lo) lo = v
        if (v > hi) hi = v
      }
      spread[x - from] = hi - lo
      if (hi - lo > peak) peak = hi - lo
    }
    let cut = spread.length - 1, longest = 0
    for (let i = 0, run = 0; i < spread.length; i++) {
      run = spread[i] <= peak * 0.15 ? run + 1 : 0
      if (run > longest) {
        longest = run
        cut = i - (run >> 1)
      }
    }
    parts.push(slice(s, height, at, from + cut))
    joins.push(longest >= GAP ? ' ' : '')
    at = from + cut
  }
  parts.push(at ? slice(s, height, at, s.width) : s)
  return { parts, joins }
}

function slice(s: Strip, height: number, a: number, b: number): Strip {
  const width = b - a
  const data = new Float32Array(3 * height * width)
  for (let y = 0; y < 3 * height; y++) data.set(s.data.subarray(y * s.width + a, y * s.width + b), y * width)
  return { data, width }
}

/** CTC greedy decode of a [1, steps, classes] softmax output: confidence is the mean over kept characters. */
export function ctcDecode(probs: Float32Array, steps: number, classes: number, chars: string[]): { text: string; confidence: number } {
  let text = '', sum = 0, n = 0, last = 0
  for (let t = 0; t < steps; t++) {
    const o = t * classes
    let best = 0, p = probs[o]
    for (let c = 1; c < classes; c++) {
      if (probs[o + c] > p) {
        p = probs[o + c]
        best = c
      }
    }
    if (best && best !== last) {
      text += chars[best]
      sum += p
      n++
    }
    last = best
  }
  return { text, confidence: n ? sum / n : 0 }
}
