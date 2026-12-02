/**
 * Opt-in checks against the real model. Needs DEADDROP_VISUAL_TEST=1 and the verified model under DEADDROP_VISUAL_DIR
 * (a models folder; default .deaddrop-dev/models). Only drawn pictures are used.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { VISUAL_CUT } from '../src/filesearch.ts'
import { modelDir } from '../src/model.ts'
import { VisualHost } from '../src/visual/host.ts'
import { VISUAL, VISUAL_DIMS } from '../src/visual/manifest.ts'
import { drawing } from './fixtures/visual-render.ts'

const ROOT = process.env.DEADDROP_VISUAL_DIR ?? fileURLToPath(new URL('../../.deaddrop-dev/models', import.meta.url))
const present = !!process.env.DEADDROP_VISUAL_TEST && existsSync(join(modelDir(ROOT, VISUAL), VISUAL.files[0].path))
const dot = (a: Float32Array, b: Float32Array) => a.reduce((s, x, i) => s + x * b[i], 0)

describe.skipIf(!present)('visual search with the real model', { timeout: 600_000 }, () => {
  let dir: string
  let host: VisualHost
  const pictures = new Map<string, Float32Array>()
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'deaddrop-visual-real-'))
    host = new VisualHost({ modelDir: modelDir(ROOT, VISUAL), timeoutMs: 300_000 })
    for (const name of ['bar-chart', 'house', 'red-circle', 'flowchart']) {
      const path = join(dir, name + '.png')
      writeFileSync(path, drawing(name).toBuffer('image/png'))
      pictures.set(name, await host.embedImage({ path, ext: 'png' }))
    }
  }, 600_000)
  afterAll(async () => {
    await host?.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })

  it('gives unit vectors of the chosen size', () => {
    for (const v of pictures.values()) {
      expect(v).toHaveLength(VISUAL_DIMS)
      expect(Math.hypot(...v)).toBeCloseTo(1, 3)
    }
  })

  it.each([
    ['a bar chart', 'bar-chart'],
    ['drawing of a house', 'house'],
    ['red circle', 'red-circle'],
    ['flowchart with a decision', 'flowchart'],
  ])('finds "%s" first, above the floor', async (query, want) => {
    const v = await host.embedText(query)
    const ranked = [...pictures].map(([name, p]) => ({ name, score: dot(v, p) })).sort((a, b) => b.score - a.score)
    expect(ranked[0].name).toBe(want)
    expect(ranked[0].score).toBeGreaterThanOrEqual(VISUAL_CUT.text.floor)
  })
})
