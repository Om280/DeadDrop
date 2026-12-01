// Runs one job, leaves another hanging and simply ends: the host must neither keep this process alive nor touch stdout.
import { OcrHost } from '../../src/ocr/host.ts'

const host = new OcrHost({ models: { det: 'x', rec: 'x' }, workerUrl: new URL('./ocr-worker.ts', import.meta.url), idleMs: 60_000 })
const hold = setTimeout(() => {}, 20_000) // a job alone does not keep the process alive
await host.run({ path: 'a.png', ext: 'png' })
clearTimeout(hold)
process.stdout.write(JSON.stringify({ pid: host.pid }))
void host.run({ path: process.argv[2], ext: 'png' }).catch(() => {})
