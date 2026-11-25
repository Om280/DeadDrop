/**
 * Developer helper: installs one catalog model with the same pinned, SHA-256-verified installer the
 * app uses. Users install models from Settings; this exists for measurements and opt-in tests.
 *   node core/scripts/fetch-llm.ts <root> <model-id>
 */
import { findModel } from '../src/llm/catalog.ts'
import { installModel, verifyModel } from '../src/model.ts'

const [root, id] = process.argv.slice(2)
const m = findModel(id)
if (!root || !m) throw new Error('usage: fetch-llm.ts <root> <model-id>')
if ((await verifyModel(root, m.manifest)).length) {
  let last = -10
  await installModel(root, {
    manifest: m.manifest,
    onProgress: (p) => {
      if (p - last >= 10) {
        last = p
        console.error(`download ${p.toFixed(0)}%`)
      }
    },
  })
}
const problems = await verifyModel(root, m.manifest)
console.error(problems.length ? `FAILED: ${problems.join('; ')}` : `verified ${m.name}`)
