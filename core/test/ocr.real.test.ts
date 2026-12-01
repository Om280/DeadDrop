/**
 * Opt-in (DEADDROP_OCR_TEST=1) and only when the verified OCR models are already on disk (never downloads).
 *   DEADDROP_OCR_TEST=1 [DEADDROP_OCR_DIR=<models root>]; default root: .deaddrop-dev/models
 */
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { modelDir } from '../src/model.ts'
import { createEngine, type OcrEngine } from '../src/ocr/engine.ts'
import { OcrHost } from '../src/ocr/host.ts'
import { OCR_DET, OCR_REC } from '../src/ocr/manifest.ts'
import { CODE, column, darkScreen, MONO, PROSE, PROSE2, scanPdf, scene, score, SERIF, UI, type Scene } from './fixtures/ocr-render.ts'

const ROOT = process.env.DEADDROP_OCR_DIR ?? fileURLToPath(new URL('../../.deaddrop-dev/models', import.meta.url))
const models = { det: modelDir(ROOT, OCR_DET), rec: modelDir(ROOT, OCR_REC) }
const present = !!process.env.DEADDROP_OCR_TEST && [models.det, models.rec].every((d) => existsSync(join(d, 'inference.onnx')))

const CASES: { name: string; make: () => Scene; cer: number; cover: number }[] = [
  ...[14, 20, 32, 64].map((px) => ({ name: 'sans ' + px + 'px', make: () => scene(px * 32, px * 13, '#fff', column(PROSE, px, px * 2, px, px * 1.8)), cer: 0.02, cover: 0.95 })),
  { name: 'serif 18px', make: () => scene(700, 300, '#fdfbf4', column(PROSE, 30, 50, 18, 34, { family: SERIF })), cer: 0.02, cover: 0.95 },
  { name: 'UI 11px', make: () => scene(640, 360, '#f3f3f3', column(UI, 20, 30, 11, 26)), cer: 0.04, cover: 0.9 },
  { name: 'UI 11px dark', make: () => scene(640, 360, '#202020', column(UI, 20, 30, 11, 26, { color: '#cfcfcf' })), cer: 0.04, cover: 0.9 },
  { name: 'code 15px dark', make: () => scene(760, 260, '#1e1e1e', column(CODE, 30, 50, 15, 24, { family: MONO, color: '#9cdcfe' })), cer: 0.06, cover: 0.9 },
  { name: 'rotated 5', make: () => scene(900, 500, '#fff', column(PROSE, 120, 130, 22, 42), 5), cer: 0.02, cover: 0.9 },
  { name: 'rotated 90', make: () => scene(400, 800, '#fff', column(PROSE, 60, 60, 22, 42), 90), cer: 0.02, cover: 0.9 },
  { name: 'two columns', make: () => scene(1240, 460, '#fff', [{ x: 60, y: 60, text: 'Annual measurements and planning report for the whole department', px: 34 }, ...column(PROSE, 60, 130, 20, 36), ...column(PROSE2, 660, 130, 20, 36)]), cer: 0.02, cover: 0.95 },
  { name: '1080p dark', make: () => darkScreen(1920, 1080, 14), cer: 0.05, cover: 0.9 },
  { name: '4K dark', make: () => darkScreen(3840, 2160, 20), cer: 0.05, cover: 0.9 },
]

describe.runIf(present)('real OCR models', () => {
  let engine: OcrEngine
  let dir: string
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'deaddrop-ocr-'))
    const t = performance.now()
    engine = await createEngine(models)
    console.error('[ocr] model load ' + Math.round(performance.now() - t) + ' ms')
  }, 60_000)
  afterAll(async () => {
    await engine?.close()
    await rm(dir, { recursive: true, force: true })
  })

  it.each(CASES)('$name', async ({ name, make, cer, cover }) => {
    const { canvas, lines } = make()
    const { width, height } = canvas
    const data = canvas.getContext('2d').getImageData(0, 0, width, height).data
    const t = performance.now()
    const regions = await engine.recognize({ data, width, height })
    const ms = Math.round(performance.now() - t)
    const s = score(lines, regions)
    console.error('[ocr] ' + name + ': CER ' + (s.cer * 100).toFixed(2) + '% (no spaces ' + (s.cerNoSpace * 100).toFixed(2) + '%), IoU ' + s.iou.toFixed(2) + ', cover ' + s.cover.toFixed(2) + ' (min ' + s.minCover.toFixed(2) + '), ' + s.regions + '/' + lines.length + ' regions, ' + ms + ' ms')
    if (process.env.DEADDROP_OCR_SHOW) console.error(regions.map((r) => r.confidence + ' ' + r.text).join('\n'))
    expect(s.cer, s.got).toBeLessThanOrEqual(cer)
    expect(s.cover).toBeGreaterThanOrEqual(cover)
  }, 120_000)

  it('reads a scanned PDF in page units, and renders previews, through the child process', async () => {
    const page = scene(1654, 2339, '#fbfaf6', [...column(PROSE, 180, 260, 34, 64, { family: SERIF }), ...column(PROSE2, 180, 900, 34, 64, { family: SERIF })])
    const path = join(dir, 'scan.pdf')
    await writeFile(path, scanPdf([{ data: page.canvas.toBuffer('image/jpeg', 70), width: 1654, height: 2339 }]))
    const host = new OcrHost({ models })
    try {
      const r = await host.run({ path, ext: 'pdf' })
      expect(r).toMatchObject({ pageCount: 1, textPages: 0, pages: [{ page: 1, width: 595, height: 842 }] })
      const k = 595 / 1654
      const s = score(page.lines.map((l) => ({ ...l, quad: l.quad.map((v) => v * k) as typeof l.quad })), r.pages[0].regions)
      console.error('[ocr] scanned PDF: CER ' + (s.cer * 100).toFixed(2) + '%, IoU ' + s.iou.toFixed(2) + ', cover ' + s.cover.toFixed(2))
      expect(s.cer, s.got).toBeLessThanOrEqual(0.02)
      expect(s.cover).toBeGreaterThanOrEqual(0.95)
      const preview = await host.render({ path, ext: 'pdf', page: 1, maxSide: 800 })
      expect(Math.max(preview.width, preview.height)).toBe(800)
      expect(preview.scale).toBeCloseTo(800 / 842, 3)
    } finally {
      await host.close()
    }
  }, 120_000)

  it('finds nothing to read in noise and blank images', async () => {
    const data = new Uint8ClampedArray(640 * 480 * 4).fill(255)
    expect(await engine.recognize({ data, width: 640, height: 480 })).toEqual([])
    let seed = 7
    for (let i = 0; i < data.length; i++) if (i % 4 < 3) data[i] = (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16
    expect(await engine.recognize({ data, width: 640, height: 480 })).toEqual([])
  }, 60_000)
})
