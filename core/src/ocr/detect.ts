// DB text detection around the model: input scaling and tiling, then probability map → boxes. No OpenCV.
import type { DetConfig } from './config.ts'
import type { Quad, Rgba } from './types.ts'

/** PaddleOCR's DetResizeForTest with no arguments: short side at least 736, sides multiples of 32. */
const MIN_SIDE = 736
/** …but a button-sized image is not blown up 20×, which would put letters far outside the trained sizes. */
const MAX_UPSCALE = 3
/**
 * PaddleOCR caps the long side at 4000. Capping the area instead (4000×3000) keeps tall scrolling screenshots at
 * native resolution, where an 11 px UI font is already near the smallest readable size.
 */
const MAX_AREA = 12_000_000
/** The network never sees more than one tile, so peak memory does not depend on the image. */
export const TILE = 1536
const OVERLAP = 160
const STEP = 32
const MIN_BOX = 3

export function detSize(width: number, height: number): { width: number; height: number } {
  let s = Math.min(MAX_UPSCALE, Math.max(1, MIN_SIDE / Math.min(width, height)))
  s = Math.min(s, Math.sqrt(MAX_AREA / (width * height)))
  const fit = (v: number) => Math.max(STEP, Math.round((v * s) / STEP) * STEP)
  return { width: fit(width), height: fit(height) }
}

/** Tile spans along one axis (equal, multiples of 32), with the part each tile is trusted for. */
export function tiles(length: number): { at: number; size: number; from: number; to: number }[] {
  if (length <= TILE) return [{ at: 0, size: length, from: 0, to: length }]
  const n = Math.ceil((length - OVERLAP) / (TILE - OVERLAP))
  const size = Math.min(TILE, Math.ceil((length + (n - 1) * OVERLAP) / n / STEP) * STEP)
  const at = Array.from({ length: n }, (_, i) => Math.round(((length - size) * i) / (n - 1)))
  const seam = (i: number) => Math.floor((at[i] + at[i - 1] + size) / 2)
  return at.map((a, i) => ({ at: a, size, from: i ? seam(i) : 0, to: i < n - 1 ? seam(i + 1) : length }))
}

/** Bilinear resize of one window of the scaled image, straight to a normalised BGR CHW tensor. */
export function detInput(src: Rgba, scaled: { width: number; height: number }, x0: number, y0: number, w: number, h: number, cfg: DetConfig): Float32Array {
  const out = new Float32Array(3 * w * h)
  const { data, width } = src
  const axis = (n: number, off: number, from: number, to: number) => {
    const i0 = new Int32Array(n), i1 = new Int32Array(n), f = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const v = Math.min(from - 1, Math.max(0, ((i + off + 0.5) * from) / to - 0.5))
      i0[i] = v
      i1[i] = Math.min(from - 1, i0[i] + 1)
      f[i] = v - i0[i]
    }
    return { i0, i1, f }
  }
  const X = axis(w, x0, width, scaled.width)
  const Y = axis(h, y0, src.height, scaled.height)
  for (let c = 0; c < 3; c++) {
    const ch = 2 - c // BGR
    const k = 1 / 255 / cfg.std[c]
    const b = cfg.mean[c] / cfg.std[c]
    let o = c * w * h
    for (let y = 0; y < h; y++) {
      const r0 = Y.i0[y] * width, r1 = Y.i1[y] * width, fy = Y.f[y]
      for (let x = 0; x < w; x++) {
        const a = X.i0[x], d = X.i1[x], fx = X.f[x]
        const t = data[(r0 + a) * 4 + ch] * (1 - fx) + data[(r0 + d) * 4 + ch] * fx
        const u = data[(r1 + a) * 4 + ch] * (1 - fx) + data[(r1 + d) * 4 + ch] * fx
        out[o++] = (t * (1 - fy) + u * fy) * k - b
      }
    }
  }
  return out
}

/** Centre, unit vector of the width axis (within ±45° of horizontal), and sides. */
interface Rect {
  cx: number
  cy: number
  ux: number
  uy: number
  w: number
  h: number
}

/** Smallest rotated rectangle around points sorted by y then x (as x, y pairs). */
function minAreaRect(pts: number[]): Rect {
  // Convex hull, monotone chain (the input is already sorted).
  const hull: number[] = []
  const half = (from: number, to: number, step: number) => {
    const base = hull.length
    for (let i = from; i !== to; i += step) {
      const x = pts[i * 2], y = pts[i * 2 + 1]
      while (hull.length >= base + 4) {
        const n = hull.length
        if ((hull[n - 2] - hull[n - 4]) * (y - hull[n - 3]) - (hull[n - 1] - hull[n - 3]) * (x - hull[n - 4]) > 0) break
        hull.length = n - 2
      }
      hull.push(x, y)
    }
    hull.length -= 2
  }
  const n = pts.length / 2
  half(0, n, 1)
  half(n - 1, -1, -1)

  let best = Infinity
  let rect: Rect = { cx: pts[0], cy: pts[1], ux: 1, uy: 0, w: 0, h: 0 }
  const m = hull.length / 2
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m
    let ux = hull[j * 2] - hull[i * 2], uy = hull[j * 2 + 1] - hull[i * 2 + 1]
    const len = Math.hypot(ux, uy)
    if (!len) continue
    ux /= len
    uy /= len
    if (Math.abs(ux) < Math.abs(uy)) [ux, uy] = [uy, -ux] // keep the width axis the more horizontal one
    if (ux < 0) [ux, uy] = [-ux, -uy]
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity
    for (let k = 0; k < m; k++) {
      const a = hull[k * 2] * ux + hull[k * 2 + 1] * uy
      const b = hull[k * 2 + 1] * ux - hull[k * 2] * uy
      if (a < a0) a0 = a
      if (a > a1) a1 = a
      if (b < b0) b0 = b
      if (b > b1) b1 = b
    }
    const area = (a1 - a0) * (b1 - b0)
    if (area < best) {
      best = area
      const a = (a0 + a1) / 2, b = (b0 + b1) / 2
      rect = { cx: a * ux - b * uy, cy: a * uy + b * ux, ux, uy, w: a1 - a0, h: b1 - b0 }
    }
  }
  return rect
}

function rectQuad(r: Rect): Quad {
  const ax = (r.ux * r.w) / 2, ay = (r.uy * r.w) / 2, bx = (-r.uy * r.h) / 2, by = (r.ux * r.h) / 2
  return [r.cx - ax - bx, r.cy - ay - by, r.cx + ax - bx, r.cy + ay - by, r.cx + ax + bx, r.cy + ay + by, r.cx - ax + bx, r.cy - ay + by]
}

/** Mean probability inside a convex quad. */
function boxScore(map: Float32Array, width: number, height: number, q: Quad): number {
  const y0 = Math.max(0, Math.round(Math.min(q[1], q[3], q[5], q[7])))
  const y1 = Math.min(height - 1, Math.round(Math.max(q[1], q[3], q[5], q[7])))
  let sum = 0, n = 0
  for (let y = y0; y <= y1; y++) {
    let a = Infinity, b = -Infinity
    for (let e = 0; e < 4; e++) {
      const px = q[e * 2], py = q[e * 2 + 1], qx = q[(e * 2 + 2) % 8], qy = q[(e * 2 + 3) % 8]
      if (y < Math.min(py, qy) - 0.5 || y > Math.max(py, qy) + 0.5) continue
      const xs = Math.abs(qy - py) < 1 ? [px, qx] : [px + ((qx - px) * Math.min(1, Math.max(0, (y - py) / (qy - py))))]
      for (const x of xs) {
        if (x < a) a = x
        if (x > b) b = x
      }
    }
    const x1 = Math.min(width - 1, Math.round(b))
    for (let x = Math.max(0, Math.round(a)); x <= x1; x++) {
      sum += map[y * width + x]
      n++
    }
  }
  return n ? sum / n : 0
}

/** DBPostProcess (quad boxes, fast score): probability map → quads in source pixels. */
export function dbBoxes(map: Float32Array, width: number, height: number, srcW: number, srcH: number, cfg: DetConfig): Quad[] {
  // 8-connected components over horizontal runs.
  const ry: number[] = [], ra: number[] = [], rb: number[] = [], parent: number[] = []
  const find = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]]
    return i
  }
  let prev = 0, cur = 0
  for (let y = 0; y < height; y++) {
    const row = y * width
    let p = prev
    for (let x = 0; x < width; x++) {
      if (!(map[row + x] > cfg.thresh)) continue
      const a = x
      while (x + 1 < width && map[row + x + 1] > cfg.thresh) x++
      const id = ry.push(y) - 1
      ra.push(a)
      rb.push(x)
      parent.push(id)
      while (p < cur && rb[p] < a - 1) p++
      for (let q = p; q < cur && ra[q] <= x + 1; q++) {
        const u = find(q), v = find(id)
        if (u !== v) parent[Math.max(u, v)] = Math.min(u, v)
      }
    }
    prev = cur
    cur = ry.length
  }

  const groups = new Map<number, number[]>()
  for (let i = 0; i < parent.length; i++) {
    const r = find(i)
    const g = groups.get(r)
    if (g) g.push(i)
    else groups.set(r, [i])
  }

  const out: Quad[] = []
  let candidates = 0
  const sx = srcW / width, sy = srcH / height
  for (const runs of groups.values()) {
    const top = ry[runs[0]]
    if (ry[runs[runs.length - 1]] - top < MIN_BOX) continue
    // Row extremes are enough for the hull.
    const pts: number[] = []
    let minX = Infinity, maxX = -Infinity
    for (let i = 0; i < runs.length; ) {
      const y = ry[runs[i]]
      let a = Infinity, b = -Infinity
      for (; i < runs.length && ry[runs[i]] === y; i++) {
        if (ra[runs[i]] < a) a = ra[runs[i]]
        if (rb[runs[i]] > b) b = rb[runs[i]]
      }
      pts.push(a, y)
      if (b > a) pts.push(b, y)
      if (a < minX) minX = a
      if (b > maxX) maxX = b
    }
    if (maxX - minX < MIN_BOX) continue
    if (++candidates > cfg.maxCandidates) break
    const r = minAreaRect(pts)
    if (Math.min(r.w, r.h) < MIN_BOX) continue
    if (boxScore(map, width, height, rectQuad(r)) < cfg.boxThresh) continue
    const d = (r.w * r.h * cfg.unclipRatio) / (2 * (r.w + r.h))
    r.w += 2 * d
    r.h += 2 * d
    if (Math.min(r.w, r.h) <= MIN_BOX + 2) continue
    out.push(rectQuad(r).map((v, i) => (i % 2 ? Math.min(srcH, Math.max(0, v * sy)) : Math.min(srcW, Math.max(0, v * sx)))) as Quad)
  }
  return out
}
