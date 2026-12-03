import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { constants, getPriority, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createCanvas } from '@napi-rs/canvas'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { SkipFile } from '../src/extract.ts'
import { charset, parseDet, parseRec, readList, scalar } from '../src/ocr/config.ts'
import { dbBoxes, detInput, detSize, TILE, tiles } from '../src/ocr/detect.ts'
import { OcrHost } from '../src/ocr/host.ts'
import { decodeImage, decodePage, imageSize, MAX_PIXELS, openPdf, pagesWithoutText } from '../src/ocr/image.ts'
import { OCR_DET, OCR_REC } from '../src/ocr/manifest.ts'
import { readingOrder } from '../src/ocr/order.ts'
import { cropStrip, ctcDecode, splitStrip } from '../src/ocr/recognize.ts'
import type { Quad, Rgba } from '../src/ocr/types.ts'
import { scanPdf } from './fixtures/ocr-render.ts'

const dir = mkdtempSync(join(tmpdir(), 'deaddrop-ocr-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const file = (name: string, data: Buffer) => {
  const path = join(dir, name)
  writeFileSync(path, data)
  return path
}

describe('inference.yml', () => {
  it.each([["''''", "'"], ["'\"'", '"'], ['\\', '\\'], ['"\\\\"', '\\'], ['"\\""', '"'], ['"\\u00e9\\x41\\U0001F6C1\\t"', 'éA🛁\t'], ["'- '", '- '], ["'#'", '#'], ['$', '$'], ['🛁', '🛁'], ['\u3000', '\u3000'], ['a\r', 'a'], ["'", "'"]])('scalar %j', (raw, want) => expect(scalar(raw)).toBe(want))

  it('reads the dictionary to the end, and nothing after it', () => {
    const yml = "PreProcess:\n  - RecResizeImg:\n      image_shape:\n      - 3\n      - 48\n      - 320\n  - KeepKeys:\n      keep_keys:\n      - image\nPostProcess:\n  name: CTCLabelDecode\n  character_dict:\n  - '!'\n  - '\"'\n  - ''''\n  - \\\n  - '-'\n  - \u3000\n  - 🛅\n"
    expect(parseRec(yml)).toEqual({ imageShape: [3, 48, 320], dict: ['!', '"', "'", '\\', '-', '\u3000', '🛅'] })
    expect(readList(yml.replaceAll('\n', '\r\n') + 'Next: 1\r\n- x\r\n', 'character_dict')).toHaveLength(7)
    expect(() => readList(yml, 'nope')).toThrow('missing nope')
  })

  it('reads the detector settings', () => {
    const yml = 'PostProcess:\n  box_thresh: 0.45\n  max_candidates: 3000\n  thresh: 0.2\n  unclip_ratio: 1.4\nPreProcess:\n  - NormalizeImage:\n      mean:\n      - 0.485\n      - 0.456\n      - 0.406\n      order: hwc\n      std:\n      - 0.229\n      - 0.224\n      - 0.225\n  - ToCHWImage: null\n'
    expect(parseDet(yml)).toEqual({ ...CFG, mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225] })
    expect(() => parseDet('thresh: x')).toThrow('OCR config')
  })

  it('checks the dictionary against the model', () => {
    expect(charset(['a', 'b'], 4)).toEqual(['', 'a', 'b', ' '])
    expect(charset(['a', 'b'], 3)).toEqual(['', 'a', 'b'])
    expect(() => charset(['a', 'b'], 7)).toThrow('7 classes for a dictionary of 2')
  })
})

const CFG = { thresh: 0.2, boxThresh: 0.45, unclipRatio: 1.4, maxCandidates: 3000, mean: [0, 0, 0], std: [1, 1, 1] }

/** A probability map with rotated rectangles (degrees clockwise) painted in. */
function probMap(w: number, h: number, rects: { cx: number; cy: number; w: number; h: number; a?: number; p?: number }[]) {
  const m = new Float32Array(w * h)
  for (const r of rects) {
    const c = Math.cos(((r.a ?? 0) * Math.PI) / 180), s = Math.sin(((r.a ?? 0) * Math.PI) / 180)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - r.cx, dy = y - r.cy
        if (Math.abs(dx * c + dy * s) <= r.w / 2 && Math.abs(dy * c - dx * s) <= r.h / 2) m[y * w + x] = r.p ?? 0.9
      }
    }
  }
  return m
}
const near = (q: Quad, want: number[], tol: number) => q.forEach((v, i) => expect(Math.abs(v - want[i]), q + ' vs ' + want).toBeLessThanOrEqual(tol))

describe('detection', () => {
  it('finds an axis-aligned box and unclips it', () => {
    const [q, ...rest] = dbBoxes(probMap(400, 200, [{ cx: 200, cy: 100, w: 200, h: 20 }]), 400, 200, 400, 200, CFG)
    expect(rest).toEqual([])
    const d = (200 * 20 * 1.4) / 440 // area × ratio / perimeter
    near(q, [100 - d, 90 - d, 300 + d, 90 - d, 300 + d, 110 + d, 100 - d, 110 + d], 0.01)
  })

  it.each([20, -20, 44, -44])('finds a box rotated by %d°', (a) => {
    const [q] = dbBoxes(probMap(500, 500, [{ cx: 250, cy: 250, w: 240, h: 24, a }]), 500, 500, 500, 500, { ...CFG, unclipRatio: 0 })
    const c = Math.cos((a * Math.PI) / 180), s = Math.sin((a * Math.PI) / 180)
    near(q, [[-120, -12], [120, -12], [120, 12], [-120, 12]].flatMap(([x, y]) => [250 + x * c - y * s, 250 + x * s + y * c]), 2)
  })

  it('keeps a near-vertical box standing, top-left first', () => {
    const [q] = dbBoxes(probMap(300, 400, [{ cx: 150, cy: 200, w: 200, h: 20, a: 80 }]), 300, 400, 300, 400, CFG)
    expect(q[0]).toBeLessThan(q[2])
    expect(q[1]).toBeLessThan(q[7])
    expect(q[7] - q[1]).toBeGreaterThan(3 * (q[2] - q[0]))
  })

  it('separates neighbours one pixel apart, joins diagonal contact, and merges a U through its base', () => {
    const boxes = dbBoxes(probMap(300, 100, [{ cx: 80, cy: 30, w: 100, h: 10 }, { cx: 80, cy: 42, w: 100, h: 10 }]), 300, 100, 300, 100, CFG)
    expect(boxes).toHaveLength(2)
    const m = new Float32Array(100 * 100)
    const fill = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y++) m.fill(0.9, y * 100 + x0, y * 100 + x1)
    }
    fill(10, 10, 30, 20)
    fill(30, 20, 50, 30) // touches only at a corner
    expect(dbBoxes(m, 100, 100, 100, 100, { ...CFG, boxThresh: 0 })).toHaveLength(1)
    fill(60, 60, 64, 90)
    fill(80, 60, 84, 90)
    fill(60, 86, 84, 90)
    expect(dbBoxes(m, 100, 100, 100, 100, { ...CFG, boxThresh: 0 })).toHaveLength(2)
  })

  it('ignores speckles, weak blobs and everything past the candidate limit', () => {
    const m = probMap(300, 200, [{ cx: 80, cy: 50, w: 100, h: 14 }, { cx: 80, cy: 120, w: 100, h: 14, p: 0.3 }])
    for (let i = 0; i < 300 * 200; i += 977) m[i] = 1
    expect(dbBoxes(m, 300, 200, 300, 200, CFG)).toHaveLength(1)
    const many = probMap(300, 200, [20, 50, 80, 110].map((cy) => ({ cx: 80, cy, w: 100, h: 12 })))
    expect(dbBoxes(many, 300, 200, 300, 200, { ...CFG, maxCandidates: 2 })).toHaveLength(2)
    expect(dbBoxes(new Float32Array(64), 8, 8, 8, 8, CFG)).toEqual([])
  })

  it('maps boxes back to source pixels and clips them', () => {
    const map = probMap(320, 160, [{ cx: 160, cy: 80, w: 100, h: 20 }, { cx: 10, cy: 10, w: 40, h: 16 }])
    const [edge, q] = dbBoxes(map, 320, 160, 640, 480, CFG)
    const d = (100 * 20 * 1.4) / 240
    near(q, [(110 - d) * 2, (70 - d) * 3, (210 + d) * 2, (70 - d) * 3, (210 + d) * 2, (90 + d) * 3, (110 - d) * 2, (90 + d) * 3], 0.01)
    expect(Math.min(...edge)).toBe(0)
  })

  it('sizes the input: short side up to 736, at most 3×, multiples of 32, bounded area', () => {
    expect(detSize(1920, 1080)).toEqual({ width: 1920, height: 1088 })
    expect(detSize(3840, 2160)).toEqual({ width: 3840, height: 2176 })
    expect(detSize(400, 300)).toEqual({ width: 992, height: 736 })
    expect(detSize(100, 30)).toEqual({ width: 288, height: 96 })
    expect(detSize(3, 3)).toEqual({ width: 32, height: 32 })
    const big = detSize(9000, 6600)
    expect(big.width * big.height).toBeLessThan(12_300_000)
    expect(detSize(1080, 11000).width).toBeGreaterThan(1000) // a tall screenshot keeps its resolution
  })

  it.each([32, 1536, 1568, 1920, 3840, 11008])('tiles %d pixels without gaps', (n) => {
    const ts = tiles(n)
    expect(ts[0].from).toBe(0)
    expect(ts.at(-1)!.to).toBe(n)
    ts.forEach((t, i) => {
      expect(t.size % 32).toBe(0)
      expect(t.size).toBeLessThanOrEqual(TILE)
      expect(t.at).toBeGreaterThanOrEqual(0)
      expect(t.at + t.size).toBeLessThanOrEqual(n)
      expect(t.from - t.at).toBeGreaterThanOrEqual(i ? 80 - 1 : 0)
      expect(t.at + t.size - t.to).toBeGreaterThanOrEqual(i < ts.length - 1 ? 80 - 1 : 0)
      if (i) expect(t.from).toBe(ts[i - 1].to)
    })
  })

  it('feeds normalised BGR, the same pixels whichever tile they come from', () => {
    const img: Rgba = { data: new Uint8ClampedArray(64 * 64 * 4).map((_, i) => (i * 37) % 256), width: 64, height: 64 }
    const cfg = { ...CFG, mean: [0.1, 0.2, 0.3], std: [0.5, 0.25, 0.125] }
    const full = detInput(img, { width: 96, height: 96 }, 0, 0, 96, 96, cfg)
    const part = detInput(img, { width: 96, height: 96 }, 32, 32, 32, 32, cfg)
    for (let c = 0; c < 3; c++) expect(part[c * 1024 + 5 * 32 + 7]).toBe(full[c * 9216 + 37 * 96 + 39])
    const same = detInput(img, { width: 64, height: 64 }, 0, 0, 64, 64, cfg)
    expect(same[0]).toBeCloseTo((img.data[2] / 255 - 0.1) / 0.5, 5) // blue first
    expect(same[2 * 4096]).toBeCloseTo((img.data[0] / 255 - 0.3) / 0.125, 5)
  })
})

describe('recognition', () => {
  // Red | green over blue | white, drawn as a 120×40 block turned about (100, 100).
  const block = (deg: number): { img: Rgba; quad: Quad } => {
    const c = createCanvas(200, 200), g = c.getContext('2d')
    g.fillStyle = '#000'
    g.fillRect(0, 0, 200, 200)
    g.translate(100, 100)
    g.rotate((deg * Math.PI) / 180)
    for (const [color, x, y] of [['#f00', -60, -20], ['#0f0', 0, -20], ['#00f', -60, 0], ['#fff', 0, 0]] as const) {
      g.fillStyle = color
      g.fillRect(x, y, 60, 20)
    }
    const t = g.getTransform()
    const quad = [[-60, -20], [60, -20], [60, 20], [-60, 20]].flatMap(([x, y]) => [t.a * x + t.c * y + t.e, t.b * x + t.d * y + t.f]) as Quad
    return { img: { data: g.getImageData(0, 0, 200, 200).data, width: 200, height: 200 }, quad }
  }
  const at = (s: { data: Float32Array; width: number }, x: number, y: number) => [2, 1, 0].map((c) => Math.round(s.data[c * 48 * s.width + y * s.width + x])) // r g b
  const R = [1, -1, -1], G = [-1, 1, -1], B = [-1, -1, 1], W = [1, 1, 1]

  it.each([0, 5, -30, 44])('straightens a quad turned by %d°', (deg) => {
    const { img, quad } = block(deg)
    const s = cropStrip(img, quad, 0, 48)
    expect(Math.abs(s.width - 144)).toBeLessThanOrEqual(1)
    expect([at(s, 30, 10), at(s, 110, 10), at(s, 30, 38), at(s, 110, 38)]).toEqual([R, G, B, W])
  })

  it('turns vertical and upside-down crops upright', () => {
    // Text reading down: the block turned 90° clockwise, with the box corners named in image space.
    const { img, quad } = block(90)
    const box = [...quad.slice(6), ...quad.slice(0, 6)] as Quad // top-left of the image box = bottom-left of the text
    const down = cropStrip(img, box, 1, 48)
    expect([at(down, 30, 10), at(down, 110, 38), down.width]).toEqual([R, W, 144])
    const up = cropStrip(img, box, 3, 48)
    expect([at(up, 30, 10), at(up, 110, 38)]).toEqual([W, R])
    const flat = block(0)
    expect(at(cropStrip(flat.img, flat.quad, 2, 48), 30, 10)).toEqual(W)
  })

  it('splits very long lines at a gap, and only then', () => {
    const strip = { data: new Float32Array(3 * 48 * 1000).fill(1), width: 1000 }
    for (let x = 0; x < 1000; x++) if (x % 2 && !(x > 440 && x < 470)) strip.data[10 * 1000 + x] = -1
    const { parts, joins } = splitStrip(strip, 48, 500)
    expect(parts[0].width).toBeGreaterThan(440)
    expect(parts[0].width).toBeLessThan(470)
    expect(joins[0]).toBe(' ')
    expect(parts.reduce((s, p) => s + p.width, 0)).toBe(1000)
    expect(parts[1].data[10 * parts[1].width]).toBe(strip.data[10 * 1000 + parts[0].width])
    expect(splitStrip(strip, 48).parts).toEqual([strip])
  })

  it('decodes CTC: repeats collapse, blanks separate, confidence averages the kept steps', () => {
    const chars = ['', 'a', 'b', ' ']
    const steps = [[1, 0.8], [1, 0.9], [0, 0.99], [1, 0.6], [3, 0.7], [2, 0.5], [0, 1]]
    const probs = new Float32Array(steps.length * 4)
    steps.forEach(([c, p], t) => (probs[t * 4 + c] = p))
    const r = ctcDecode(probs, steps.length, 4, chars)
    expect(r.text).toBe('aa b')
    expect(r.confidence).toBeCloseTo((0.8 + 0.6 + 0.7 + 0.5) / 4, 5)
    expect(ctcDecode(new Float32Array(8).fill(0.1), 2, 4, chars)).toEqual({ text: '', confidence: 0 })
  })
})

describe('reading order', () => {
  const box = (x: number, y: number, w: number, h = 20) => ({ quad: [x, y, x + w, y, x + w, y + h, x, y + h] as Quad, turns: 0 })
  /** Expected order is the list order; the input is shuffled deterministically. */
  const check = (items: { quad: Quad; turns: number }[]) => {
    const shuffled = items.map((_, i) => i).sort((a, b) => ((a * 7919) % 31) - ((b * 7919) % 31))
    expect(readingOrder(shuffled.map((i) => items[i])).map((k) => shuffled[k])).toEqual(items.map((_, i) => i))
  }
  const rotate = (items: ReturnType<typeof box>[], deg: number, turns = 0) => items.map(({ quad: q }) => {
    const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180)
    const p = q.map((_, i) => (i % 2 ? q[i - 1] * s + q[i] * c : q[i] * c - q[i + 1] * s))
    return { quad: [...p.slice(8 - turns * 2), ...p.slice(0, 8 - turns * 2)] as Quad, turns }
  })
  const column = (x: number, n: number, w = 300) => Array.from({ length: n }, (_, i) => box(x, 100 + i * 30, w))

  it('handles nothing and one', () => expect([readingOrder([]), readingOrder([box(0, 0, 5)])]).toEqual([[], [0]]))
  it('reads rows left to right despite small offsets', () => check([box(0, 3, 60), box(80, 0, 60), box(160, 4, 60), box(0, 32, 60), box(80, 35, 60)]))
  it('reads columns one after the other, around spanning lines', () => check([box(0, 20, 700, 40), ...column(0, 5), ...column(360, 4), box(0, 300, 700), ...column(0, 4).map(({ quad }) => box(0, quad[1] + 250, 300)), ...column(360, 4).map(({ quad }) => box(360, quad[1] + 250, 300))]))
  it('reads three columns', () => check([...column(0, 5, 200), ...column(240, 5, 200), ...column(480, 5, 200)]))
  it('keeps table rows and line numbers together', () => {
    check([0, 1, 2, 3].flatMap((r) => [0, 1, 2].map((c) => box(c * 200, r * 30, 70))))
    check([0, 1, 2, 3].flatMap((r) => [box(0, r * 30, 20), box(60, r * 30, 400)]))
  })
  it.each([5, -4])('follows a page skewed by %d°', (deg) => check(rotate([...column(0, 5), ...column(360, 5)], deg)))
  it('follows pages turned a quarter', () => {
    check(rotate([...column(0, 5), ...column(360, 5)], 90, 1))
    check(rotate(column(0, 5), -90, 3))
  })
})

describe('decoding', () => {
  const canvas = () => {
    const c = createCanvas(40, 20), g = c.getContext('2d')
    g.fillStyle = '#f00'
    g.fillRect(0, 0, 40, 20)
    g.fillStyle = '#00f'
    g.fillRect(0, 0, 20, 10)
    return c
  }
  const bmp = () => {
    const b = Buffer.alloc(54 + 8 * 2)
    b.write('BM')
    b.writeUInt32LE(b.length, 2)
    b.writeUInt32LE(54, 10)
    b.writeUInt32LE(40, 14)
    b.writeInt32LE(2, 18)
    b.writeInt32LE(2, 22)
    b.writeUInt16LE(1, 26)
    b.writeUInt16LE(24, 28)
    return b
  }
  const oriented = (o: number) => {
    const j = canvas().toBuffer('image/jpeg', 95)
    const exif = Buffer.from([0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0])
    return Buffer.concat([j.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, exif.length + 2]), exif, j.subarray(2)])
  }
  const corner = (r: Rgba, x: number, y: number) => {
    const i = ((y < 0 ? r.height + y : y) * r.width + (x < 0 ? r.width + x : x)) * 4
    return r.data[i + 2] > 128 ? 'blue' : 'red'
  }

  it.each(['png', 'jpeg', 'webp', 'avif', 'gif'] as const)('reads %s, by content', async (f) => {
    const data = canvas().toBuffer(('image/' + f) as 'image/png')
    expect(imageSize(data)).toEqual({ width: 40, height: 20 })
    const r = await decodeImage(file('mislabelled-' + f + '.png', data))
    expect([r.width, r.height, r.data.length, corner(r, 4, 4), corner(r, -4, -4)]).toEqual([40, 20, 3200, 'blue', 'red'])
  })
  it('reads bmp', async () => expect(await decodeImage(file('a.bmp', bmp()))).toMatchObject({ width: 2, height: 2 }))
  it('applies every EXIF orientation', async () => {
    const want = ['tl', 'tr', 'br', 'bl', 'tl', 'tr', 'br', 'bl']
    for (let o = 1; o <= 8; o++) {
      const r = await decodeImage(file('o' + o + '.jpg', oriented(o)))
      expect([r.width, r.height]).toEqual(o < 5 ? [40, 20] : [20, 40])
      const blue = Object.entries({ tl: [3, 3], tr: [-4, 3], bl: [3, -4], br: [-4, -4] }).filter(([, [x, y]]) => corner(r, x, y) === 'blue').map(([k]) => k)
      expect(blue, 'orientation ' + o).toEqual([want[o - 1]])
    }
  })
  it('puts transparency on white', async () => {
    const r = await decodeImage(file('clear.png', createCanvas(4, 4).toBuffer('image/png')))
    expect([...r.data.subarray(0, 4)]).toEqual([255, 255, 255, 255])
  })
  it('refuses oversized images from the header alone', async () => {
    const png = canvas().toBuffer('image/png')
    png.writeUInt32BE(40000, 16)
    png.writeUInt32BE(40000, 20)
    await expect(decodeImage(file('bomb.png', png))).rejects.toThrow(/too large \(40000/)
    const b = bmp()
    b.writeInt32LE(10_000, 18)
    b.writeInt32LE(-10_000, 22) // top-down
    await expect(decodeImage(file('bomb.bmp', b))).rejects.toThrow(SkipFile)
    const gif = canvas().toBuffer('image/gif')
    const at = gif.indexOf(0x2c, 13)
    expect(imageSize(gif)).toEqual({ width: 40, height: 20 })
    gif.writeUInt16LE(60_000, at + 5)
    gif.writeUInt16LE(60_000, at + 7)
    expect(imageSize(gif)!.width * imageSize(gif)!.height).toBeGreaterThan(MAX_PIXELS)
  })
  it('skips what it cannot read, with a reason', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><image href="file:///c:/x.png"/></svg>')
    for (const [name, data] of Object.entries({ 'x.svg': svg, 'empty.png': Buffer.alloc(0), 'cut.png': canvas().toBuffer('image/png').subarray(0, 40), 'cut.jpg': oriented(1).subarray(0, 60), 'junk.gif': Buffer.from('GIF89a' + '\x21'.repeat(40)) })) {
      await expect(decodeImage(file(name, data)), name).rejects.toThrow(SkipFile)
    }
    await expect(decodeImage(dir)).rejects.toThrow(SkipFile)
    await expect(decodeImage(join(dir, 'missing.png'))).rejects.toThrow(SkipFile)
  })

  it('finds PDF pages without text, and renders them in page units', async () => {
    const jpeg = { data: canvas().toBuffer('image/jpeg'), width: 40, height: 20 }
    const pdf = await openPdf(file('scan.pdf', scanPdf([jpeg, jpeg], 400, 200, ['', 'Hello text layer'])))
    try {
      expect(await pagesWithoutText(pdf.doc)).toEqual([1])
      const p = await decodePage(pdf.doc, 1)
      expect([p.width, p.height, p.image.width]).toEqual([400, 200, Math.round(400 * p.scale)])
      expect(p.scale).toBeCloseTo(200 / 72, 5)
      expect([corner(p.image, 100, 100), corner(p.image, -100, -100)]).toEqual(['blue', 'red'])
    } finally {
      await pdf.close()
    }
    const huge = await openPdf(file('poster.pdf', scanPdf([jpeg], 14_000, 14_000)))
    const p = await decodePage(huge.doc, 1)
    await huge.close()
    expect(p.image.width * p.image.height).toBeLessThanOrEqual(12_100_000)
    await expect(openPdf(file('bad.pdf', Buffer.from('%PDF-nope')))).rejects.toThrow(SkipFile)
  })
})

describe('manifests', () => {
  it('are pinned', () => {
    for (const m of [OCR_DET, OCR_REC]) {
      expect(m.revision).toMatch(/^[\da-f]{40}$/)
      for (const f of m.files) expect(f.sha256).toMatch(/^[\da-f]{64}$/)
    }
  })
})

describe('host', { timeout: 20_000 }, () => { // real low-priority child processes: slow to start on a busy machine
  const FAKE = new URL('./fixtures/ocr-worker.ts', import.meta.url)
  const models = { det: 'none', rec: 'none' }
  let host: OcrHost
  const make = (o: { timeoutMs?: number; idleMs?: number } = {}) => (host = new OcrHost({ models, workerUrl: FAKE, ...o }))
  const run = (path: string, signal?: AbortSignal) => host.run({ path, ext: 'png' }, signal) as Promise<never> as Promise<{ pageCount: number; echo: string; pid: number; execArgv: string[] }>
  const alive = (pid: number) => {
    try {
      return process.kill(pid, 0)
    } catch {
      return false
    }
  }
  afterEach(() => host?.close())

  it('starts one child lazily, below normal priority, and keeps it', async () => {
    make()
    expect(host.pid).toBeUndefined()
    const a = await run('a')
    expect(getPriority(a.pid)).toBe(constants.priority.PRIORITY_BELOW_NORMAL)
    expect(a.execArgv).toEqual(['--disable-warning=ExperimentalWarning'])
    expect((await run('b')).pid).toBe(a.pid)
  })

  it('answers in order, with previews ahead of waiting jobs', async () => {
    make()
    const order: string[] = []
    const jobs = ['1-slow', '2', '3'].map((p) => run(p).then(() => order.push(p)))
    const previews = ['p1', 'p2'].map((p) => host.render({ path: p, ext: 'png', maxSide: 100 }).then(() => order.push(p)))
    await Promise.all([...jobs, ...previews])
    expect(order).toEqual(['1-slow', 'p1', 'p2', '2', '3'])
  })

  it('a crash fails only its own job', async () => {
    make()
    const [a, b, c] = await Promise.allSettled([run('a'), run('crash'), run('c')])
    expect([a.status, b.status, c.status]).toEqual(['fulfilled', 'rejected', 'fulfilled'])
    expect((b as PromiseRejectedResult).reason).toMatchObject({ message: expect.stringContaining('crashed') })
    expect((b as PromiseRejectedResult).reason).not.toBeInstanceOf(SkipFile)
  })

  it('passes skips through as SkipFile', async () => {
    make()
    await expect(run('skip')).rejects.toThrow(new SkipFile('no good'))
    await expect(run('skip')).rejects.toBeInstanceOf(SkipFile)
  })

  it('kills a job that hangs, even in native code, and goes on', async () => {
    make({ timeoutMs: 5000 }) // a cold start on a busy machine has to fit
    const pid = (await run('a')).pid
    await expect(run('spin')).rejects.toThrow('timed out')
    await vi.waitFor(() => expect(alive(pid)).toBe(false))
    expect((await run('b')).pid).not.toBe(pid)
  }, 30_000)

  it('progress restarts the timeout', async () => {
    make({ timeoutMs: 2000 }) // shorter than the slow job's 3 s, longer than its 200 ms ticks
    await run('a').catch(() => run('a')) // a cold start may use up the short timeout
    expect((await run('slow')).echo).toBe('slow')
  }, 20_000)

  it('aborts a running job at once, and a waiting one without touching the running one', async () => {
    make()
    const pid = (await run('a')).pid
    const ac = new AbortController()
    const spin = run('spin', ac.signal)
    const waiting = new AbortController()
    const next = run('next', waiting.signal)
    const after = run('after')
    waiting.abort()
    await expect(next).rejects.toMatchObject({ name: 'AbortError' })
    expect(host.pid).toBe(pid)
    const t = performance.now()
    ac.abort()
    await expect(spin).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(alive(pid)).toBe(false), { interval: 10 })
    expect(performance.now() - t).toBeLessThan(500)
    expect((await after).pid).not.toBe(pid)
    await expect(run('x', AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('stops an idle child and starts another when needed', async () => {
    make({ idleMs: 150 })
    const pid = (await run('a')).pid
    await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 3000 })
    expect(host.pid).toBeUndefined()
    expect((await run('b')).pid).not.toBe(pid)
  })

  it('close rejects everything, ends the child and refuses more', async () => {
    make()
    const pid = (await run('a')).pid
    const jobs = [run('hang'), run('b')].map((p) => expect(p).rejects.toThrow('closed'))
    await host.close()
    await Promise.all(jobs)
    expect(alive(pid)).toBe(false)
    await expect(run('c')).rejects.toThrow('closed')
  })

  it.each(['hang', 'spin'])('neither keeps its parent alive nor writes to stdout (%s)', async (kind) => {
    const { stdout } = await new Promise<{ stdout: string }>((resolve, reject) =>
      execFile(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('./fixtures/ocr-parent.ts', import.meta.url)), kind], { timeout: 15_000 }, (e, stdout) => (e ? reject(e) : resolve({ stdout }))),
    )
    const { pid } = JSON.parse(stdout) // nothing but the parent's own line
    if (kind === 'hang') await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 3000 })
    else if (alive(pid)) process.kill(pid) // stuck native code sees the disconnect only when it returns
  }, 20_000)

  it('the real child renders previews without models and reports their absence as an error, not a skip', async () => {
    host = new OcrHost({ models })
    const c = createCanvas(400, 100)
    const path = file('wide.png', c.toBuffer('image/png'))
    const r = await host.render({ path, ext: 'png', maxSide: 200 })
    expect({ ...r, data: imageSize(Buffer.from(r.data, 'base64')) }).toEqual({ data: { width: 200, height: 50 }, width: 200, height: 50, scale: 0.5 })
    expect(await host.render({ path, ext: 'png', maxSide: 9999 })).toMatchObject({ width: 400, scale: 1 })
    expect((await host.render({ path, ext: 'png', maxSide: 1 })).width).toBe(64)
    const pdf = file('p.pdf', scanPdf([{ data: c.toBuffer('image/jpeg'), width: 400, height: 100 }]))
    expect(await host.render({ path: pdf, ext: 'pdf', page: 1, maxSide: 421 })).toMatchObject({ height: 421, scale: 0.5 })
    await expect(host.render({ path: pdf, ext: 'pdf', page: 2, maxSide: 421 })).rejects.toBeInstanceOf(SkipFile)
    await expect(host.run({ path, ext: 'exe' })).rejects.toBeInstanceOf(SkipFile)
    const e = await host.run({ path, ext: 'png' }).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(Error)
    expect(e).not.toBeInstanceOf(SkipFile)
  }, 30_000)
})
