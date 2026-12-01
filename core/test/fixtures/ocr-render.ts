// Renders known text for the OCR tests and scores what came back.
import { createCanvas, GlobalFonts, type Canvas } from '@napi-rs/canvas'
import type { Quad, OcrRegion } from '../../src/ocr/types.ts'

export interface Drawn {
  text: string
  quad: Quad
}

export interface Scene {
  canvas: Canvas
  lines: Drawn[]
}

const font = (...names: string[]) => names.find((n) => GlobalFonts.has(n)) ?? 'sans-serif'
export const SANS = font('Segoe UI', 'Arial', 'DejaVu Sans')
export const MONO = font('Consolas', 'Courier New', 'DejaVu Sans Mono')
export const SERIF = font('Times New Roman', 'Georgia', 'DejaVu Serif')

/** Draws lines on a page turned by angle (degrees, clockwise) about its centre; quads follow the ink of each line. */
export function scene(width: number, height: number, bg: string, lines: { x: number; y: number; text: string; px: number; family?: string; color?: string; weight?: string }[], angle = 0): Scene {
  const canvas = createCanvas(width, height)
  const g = canvas.getContext('2d')
  g.fillStyle = bg
  g.fillRect(0, 0, width, height)
  g.translate(width / 2, height / 2)
  g.rotate((angle * Math.PI) / 180)
  const [pw, ph] = angle === 90 ? [height, width] : [width, height]
  g.translate(-pw / 2, -ph / 2)
  const drawn = lines.map((l) => {
    g.font = (l.weight ?? '400') + ' ' + l.px + 'px "' + (l.family ?? SANS) + '"'
    g.fillStyle = l.color ?? '#111'
    g.fillText(l.text, l.x, l.y)
    const m = g.measureText(l.text)
    const x0 = l.x - m.actualBoundingBoxLeft, x1 = l.x + m.actualBoundingBoxRight
    const y0 = l.y - m.actualBoundingBoxAscent, y1 = l.y + m.actualBoundingBoxDescent
    const t = g.getTransform()
    const quad = [x0, y0, x1, y0, x1, y1, x0, y1].map((_, i, p) => (i % 2 ? t.b * p[i - 1] + t.d * p[i] + t.f : t.a * p[i] + t.c * p[i + 1] + t.e)) as Quad
    return { text: l.text, quad }
  })
  return { canvas, lines: drawn }
}

/** A PDF of scans: each page is a JPEG filling it, optionally with a text layer. */
export function scanPdf(jpegs: { data: Buffer; width: number; height: number }[], pageW = 595, pageH = 842, texts: string[] = []): Buffer {
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')]
  const offsets: number[] = []
  const add = (body: Buffer | string) => {
    offsets.push(parts.reduce((s, p) => s + p.length, 0))
    parts.push(Buffer.from(offsets.length + ' 0 obj\n'), Buffer.from(body), Buffer.from('\nendobj\n'))
  }
  const pageId = (i: number) => 3 + i * 3
  add('<</Type/Catalog/Pages 2 0 R>>')
  add('<</Type/Pages/Count ' + jpegs.length + '/Kids[' + jpegs.map((_, i) => pageId(i) + ' 0 R').join(' ') + ']>>')
  jpegs.forEach((j, i) => {
    add('<</Type/Page/Parent 2 0 R/MediaBox[0 0 ' + pageW + ' ' + pageH + ']/Resources<</XObject<</I ' + (pageId(i) + 1) + ' 0 R>>/Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>>>/Contents ' + (pageId(i) + 2) + ' 0 R>>')
    add(Buffer.concat([Buffer.from('<</Type/XObject/Subtype/Image/Width ' + j.width + '/Height ' + j.height + '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ' + j.data.length + '>>stream\n'), j.data, Buffer.from('\nendstream')]))
    const c = 'q ' + pageW + ' 0 0 ' + pageH + ' 0 0 cm /I Do Q' + (texts[i] ? ' BT /F 12 Tf 20 20 Td (' + texts[i] + ') Tj ET' : '')
    add('<</Length ' + c.length + '>>stream\n' + c + '\nendstream')
  })
  const at = parts.reduce((s, p) => s + p.length, 0)
  parts.push(Buffer.from('xref\n0 ' + (offsets.length + 1) + '\n0000000000 65535 f \n' + offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer<</Size ' + (offsets.length + 1) + '/Root 1 0 R>>\nstartxref\n' + at + '\n%%EOF\n'))
  return Buffer.concat(parts)
}

export function editDistance(a: string, b: string): number {
  let row = Uint32Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = new Uint32Array(b.length + 1)
    next[0] = i
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
}

type Poly = [number, number][]
const poly = (q: ArrayLike<number>): Poly => [0, 1, 2, 3].map((i) => [q[i * 2], q[i * 2 + 1]])
const area = (p: Poly) => Math.abs(p.reduce((s, [x, y], i) => s + x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y, 0)) / 2

/** Area of the intersection of two clockwise convex quads (Sutherland–Hodgman). */
function overlap(a: Poly, b: Poly): number {
  let out = a
  for (let i = 0; i < 4 && out.length; i++) {
    const [px, py] = b[i], [qx, qy] = b[(i + 1) % 4]
    const side = ([x, y]: [number, number]) => (qx - px) * (y - py) - (qy - py) * (x - px)
    const next: Poly = []
    out.forEach((p, k) => {
      const r = out[(k + 1) % out.length]
      const s = side(p), t = side(r)
      if (s >= 0) next.push(p)
      if (s * t < 0) next.push([p[0] + ((r[0] - p[0]) * s) / (s - t), p[1] + ((r[1] - p[1]) * s) / (s - t)])
    })
    out = next
  }
  return out.length ? area(out) : 0
}

/** iou: best match per line. cover: share of each line's ink box that the regions cover. cer: whole text in order. */
export function score(lines: Drawn[], regions: OcrRegion[]) {
  // Where a wide gap splits a line into several boxes, the parts are one line of text.
  const squash = (s: string) => s.replace(/\s+/g, ' ').trim()
  const want = squash(lines.map((l) => l.text).join(' ')), got = squash(regions.map((r) => r.text).join(' '))
  const tight = (s: string) => s.replaceAll(' ', '')
  let iou = 0, cover = 0, minCover = 1
  for (const l of lines) {
    const p = poly(l.quad)
    const over = regions.map((r) => ({ o: overlap(p, poly(r.quad)), a: area(poly(r.quad)) }))
    iou += Math.max(0, ...over.map(({ o, a }) => o / (a + area(p) - o)))
    const c = Math.min(1, over.reduce((s, v) => s + v.o, 0) / area(p))
    cover += c
    minCover = Math.min(minCover, c)
  }
  return { cer: editDistance(want, got) / want.length, cerNoSpace: editDistance(tight(want), tight(got)) / tight(want).length, iou: iou / lines.length, cover: cover / lines.length, minCover, got, regions: regions.length }
}

export const PROSE = [
  'The depletion region narrows under forward bias and the',
  'current rises quickly once the voltage exceeds 0.7 V.',
  'Under reverse bias only a small leakage current flows,',
  'roughly 12 nA at 25 degrees for the parts we measured.',
  'Invoice 20431 was paid on 14 March 2026 (EUR 1,284.50).',
  'Contact: support@example.com or call +49 30 5550 1234.',
]
export const PROSE2 = [
  'A second column begins here and must be read after the',
  'first one has ended, never line by line across both of',
  'them, because phrases would otherwise be cut in half.',
  'Budget owners review the plan every quarter and adjust',
  'the forecast when shipping costs change by more than 5%.',
  'Final approval rests with the operations committee.',
]
export const CODE = ['function parseRow(line: string): Row | null {', '  const m = /^(\\d+)\\s+(.*)$/.exec(line)', "  if (!m || m[2] === '') return null", '  return { id: Number(m[1]), name: m[2].trim() }', '}']
export const UI = ['File Edit Selection View Go Run Terminal Help', 'Search files by name or content', 'Indexing paused: 1,204 of 3,310 files', 'Last synchronised 3 minutes ago', 'Keyboard shortcuts', 'Show hidden items in this folder']
export const column = (texts: string[], x: number, y: number, px: number, step: number, rest: object = {}) => texts.map((text, i) => ({ x, y: y + i * step, text, px, ...rest }))

/** A code editor in a dark theme, filled with small text. */
export function darkScreen(width: number, height: number, px: number): Scene {
  const step = Math.round(px * 1.6)
  const n = Math.floor((height - 60) / step)
  const pool = [...PROSE, ...CODE, ...PROSE2]
  const colW = px * 34
  const cols = Math.floor((width - 40) / colW)
  const lines = Array.from({ length: cols }, (_, c) => column(Array.from({ length: n }, (_, i) => pool[(i + c * 5) % pool.length].trim()), 30 + c * colW, 50, px, step, { color: ['#d4d4d4', '#9cdcfe', '#ce9178'][c % 3], family: c % 2 ? MONO : SANS })).flat()
  return scene(width, height, '#1e1e1e', lines)
}
