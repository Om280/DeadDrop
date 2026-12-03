/**
 * Sidecar smoke test: starts `<node> <main.ts>` exactly as the desktop app does (stdio JSON lines),
 * indexes a small corpus and runs a keyword search. Used in CI against the bundled binary.
 *   node core/scripts/smoke.ts <node-binary> <path-to-main.ts> [verified-model-root]
 * With a model root it also requires every passage to be embedded and a meaning-only query to work,
 * which exercises onnxruntime-node from the staged or installed files.
 * The language-model engine is started too (no model needed): it reads files of its own that pruning could drop.
 */
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { writeCorpus } from '../test/corpus.ts'

const [nodeBin, mainTs, modelRoot] = process.argv.slice(2)
if (!nodeBin || !mainTs) throw new Error('usage: smoke.ts <node-binary> <main.ts>')
execFileSync(resolve(nodeBin), ['--input-type=module', '-e', "const { getLlama } = await import('node-llama-cpp'); await (await getLlama({ gpu: false, build: 'never', progressLogs: false })).dispose()"], {
  cwd: dirname(dirname(resolve(mainTs))),
  stdio: 'inherit',
  timeout: 60_000,
})
console.error('smoke: language engine OK')
const dir = mkdtempSync(join(tmpdir(), 'deaddrop-smoke-'))
await writeCorpus(join(dir, 'files'))
if (modelRoot) cpSync(modelRoot, join(dir, 'data', 'models'), { recursive: true })

const child = spawn(nodeBin, ['--disable-warning=ExperimentalWarning', mainTs, '--data', join(dir, 'data')], { stdio: ['pipe', 'pipe', 'inherit'] })
const pending = new Map<number, (m: { result?: unknown; error?: string }) => void>()
createInterface({ input: child.stdout }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.ready) console.error('core ready', m.version)
  pending.get(m.id)?.(m)
})
let id = 0
const call = (method: string, params = {}) =>
  new Promise<any>((resolve, reject) => {
    pending.set(++id, (m) => (m.error ? reject(new Error(m.error)) : resolve(m.result)))
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
  })

const timeout = setTimeout(() => {
  console.error('smoke: timed out')
  process.exit(1)
}, 120_000)
await call('folders.add', { path: join(dir, 'files') })
const settled = (s: any) => s.index.kind === 'ready' && (!modelRoot || (s.model.state === 'ready' && s.counts.embedded === s.counts.chunks))
while (!settled(await call('status'))) await new Promise((r) => setTimeout(r, 200))
let semanticOk = true
if (modelRoot) {
  const sem = await call('search', { query: 'how does an operating system decide which page to evict' })
  semanticOk = sem.results?.[0]?.name === 'Lecture 07 - Memory management.pdf' && sem.results[0].retrievers.semantic
  console.error('smoke: semantic top', sem.results?.[0]?.name, JSON.stringify(sem.results?.[0]?.retrievers))
}
const r = await call('search', { query: 'Belady anomaly' })
const top = r.results?.[0]
console.error('smoke: status', JSON.stringify((await call('status')).counts), 'top:', top?.name, 'page', top?.passages?.[0]?.page)
const exited = new Promise((r) => child.on('exit', r))
child.stdin.end() // the core exits when its parent closes stdin
await exited
clearTimeout(timeout)
rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
if (top?.name !== 'Lecture 07 - Memory management.pdf' || top.passages[0].page !== 2 || !semanticOk) {
  console.error('smoke: FAILED')
  process.exit(1)
}
console.error('smoke: OK')
