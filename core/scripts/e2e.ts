/**
 * End-to-end check with the real model: builds the test corpus, indexes it, embeds it,
 * and prints the top results for natural-language queries. Downloads the pinned model only if absent.
 *   node core/scripts/e2e.ts
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadEmbedder } from '../src/embed.ts'
import { installModel, verifyModel } from '../src/model.ts'
import { Core } from '../src/service.ts'
import { writeCorpus } from '../test/corpus.ts'

const dir = mkdtempSync(join(tmpdir(), 'deaddrop-e2e-'))
await writeCorpus(join(dir, 'files'))
// Uses an already verified model if present; otherwise downloads the pinned, checksummed files (~34 MB).
const modelRoot = process.env.DEADDROP_MODEL_DIR ?? join(import.meta.dirname, '..', '..', '.deaddrop-dev', 'models')
if ((await verifyModel(modelRoot)).length) await installModel(modelRoot)
const embedder = await loadEmbedder(modelRoot)
const core = new Core(join(dir, 'data'), embedder)
const t0 = performance.now()
await core.handle('folders.add', { path: join(dir, 'files') })
while (core.indexState().kind !== 'ready') await new Promise((r) => setTimeout(r, 50))
const s = core.status()
console.log(`indexed ${s.counts.indexed} files, ${s.counts.chunks} chunks, ${s.counts.embedded} embedded in ${Math.round(performance.now() - t0)} ms`)

for (const q of [
  'notes where I studied partial differential equations',
  'the Python file I wrote for sorting',
  'the PDF where I read about memory management',
  'difference between a BJT and MOSFET',
  'BACSE103',
  'Newton-Raphson',
  'recipe for banana bread',
]) {
  const r = (await core.search(q)) as { results: { name: string; confidence: string; retrievers: Record<string, boolean> }[]; tookMs: number }
  const top = r.results.slice(0, 3).map((x) => `${x.name} [${Object.entries(x.retrievers).filter(([, v]) => v).map(([k]) => k[0]).join('')} ${x.confidence}]`)
  console.log(`${q.padEnd(56)} ${r.tookMs}ms  ${top.join(' | ') || '(no results)'}`)
}
await core.close()
rmSync(dir, { recursive: true, force: true })
