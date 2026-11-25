/**
 * Ensures the pinned, checksummed model is present in <root> (used by CI and the e2e script).
 *   node core/scripts/fetch-model.ts <root>
 * Downloads only if verification fails; every file is SHA-256 checked before it is accepted.
 */
import { BGE_SMALL, installModel, verifyModel } from '../src/model.ts'

const root = process.argv[2]
if (!root) throw new Error('usage: fetch-model.ts <root>')
const problems = await verifyModel(root)
if (problems.length) {
  console.error(`model: ${problems[0]}; downloading ${BGE_SMALL.repo}@${BGE_SMALL.revision.slice(0, 8)}`)
  await installModel(root)
}
const after = await verifyModel(root)
if (after.length) throw new Error(after.join('; '))
console.error('model: verified')
