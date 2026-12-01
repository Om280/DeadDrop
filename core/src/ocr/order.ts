// Reading order: lines top to bottom, left to right, with columns of running text read one after the other.
import { quadSize } from './recognize.ts'
import type { Quad } from './types.ts'

interface Box {
  i: number
  x0: number
  x1: number
  y: number
  h: number
}

/** turns: see cropStrip. Returns indices in reading order, following the page's dominant text direction. */
export function readingOrder(items: { quad: Quad; turns: number }[]): number[] {
  if (items.length < 2) return items.map((_, i) => i)
  const weight = [0, 0, 0, 0]
  const geo = items.map(({ quad: q, turns }) => {
    const s = quadSize(q)
    weight[turns] += turns % 2 ? s.h : s.w
    return { ...s, turns, angle: Math.atan2(q[3] - q[1], q[2] - q[0]), cx: (q[0] + q[4]) / 2, cy: (q[1] + q[5]) / 2 }
  })
  const main = weight.indexOf(Math.max(...weight))
  // Skew: weighted median over the lines that follow the dominant direction (long lines measure it best).
  const skews = geo.filter((g) => g.turns === main).map((g) => ({ a: g.angle, w: main % 2 ? g.h : g.w })).sort((a, b) => a.a - b.a)
  let acc = 0
  const skew = skews.find((s) => (acc += s.w) >= weight[main] / 2)?.a ?? 0
  const t = skew + (main * Math.PI) / 2
  const cos = Math.cos(t), sin = Math.sin(t)
  const boxes: Box[] = geo.map((g, i) => {
    const [w, h] = main % 2 ? [g.h, g.w] : [g.w, g.h]
    const x = g.cx * cos + g.cy * sin
    return { i, x0: x - w / 2, x1: x + w / 2, y: g.cy * cos - g.cx * sin, h }
  })
  return flow(boxes).map((b) => b.i)
}

function bands(boxes: Box[]): Box[][] {
  const out: { items: Box[]; y: number; h: number }[] = []
  for (const b of [...boxes].sort((p, q) => p.y - q.y)) {
    const l = out.at(-1)
    if (l && Math.abs(b.y - l.y) < 0.5 * Math.min(b.h, l.h)) {
      l.items.push(b)
      l.y += (b.y - l.y) / l.items.length
      l.h += (b.h - l.h) / l.items.length
    } else out.push({ items: [b], y: b.y, h: b.h })
  }
  return out.map((l) => l.items.sort((p, q) => p.x0 - q.x0))
}

type Span = [number, number]

/** Union of x spans, bridging gaps too narrow to be a gutter. */
function union(spans: Span[], gap: number): Span[] {
  const out: Span[] = []
  for (const [a, b] of [...spans].sort((p, q) => p[0] - q[0])) {
    const l = out.at(-1)
    if (l && a - l[1] < gap) l[1] = Math.max(l[1], b)
    else out.push([a, b])
  }
  return out
}

function flow(boxes: Box[]): Box[] {
  if (boxes.length < 2) return boxes
  const heights = boxes.map((b) => b.h).sort((a, b) => a - b)
  const em = heights[heights.length >> 1]
  // Consecutive lines that leave a common vertical gutter free form a run; a spanning line ends it.
  const runs: { lines: Box[][]; spans: Span[] }[] = []
  for (const line of bands(boxes)) {
    const run = runs.at(-1)
    const spans = union([...(run?.spans ?? []), ...line.map((b): Span => [b.x0, b.x1])], em)
    if (run && spans.length > 1) {
      run.lines.push(line)
      run.spans = spans
    } else runs.push({ lines: [line], spans: union(line.map((b): Span => [b.x0, b.x1]), em) })
  }
  return runs.flatMap(({ lines, spans }) => {
    const all = lines.flat()
    const gutters = spans.slice(1).map((s, i) => ({ x: s[0], w: s[0] - spans[i][1] })).sort((a, b) => b.w - a.w)
    for (const g of gutters) {
      const left = all.filter((b) => b.x1 <= g.x), right = all.filter((b) => b.x0 >= g.x)
      if (prose(left, em) && prose(right, em)) return [...flow(left), ...flow(right)]
    }
    return all // a table, form or plain lines: row by row
  })
}

/** Running text: at least three lines averaging several characters' width. Cells, labels and line numbers are not. */
function prose(boxes: Box[], em: number): boolean {
  const n = bands(boxes).length
  return n >= 3 && boxes.reduce((s, b) => s + b.x1 - b.x0, 0) / n >= 6 * em
}
