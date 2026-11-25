// Runs in a worker thread: parses one file per message and posts the sections back.
import { parentPort } from 'node:worker_threads'
import { extract, SkipFile } from './extract.ts'

parentPort!.on('message', async (m: { id: number; path: string; ext: string; family: Parameters<typeof extract>[2] }) => {
  try {
    parentPort!.postMessage({ id: m.id, ok: true, result: await extract(m.path, m.ext, m.family) })
  } catch (e) {
    parentPort!.postMessage({ id: m.id, ok: false, skip: e instanceof SkipFile, message: String((e as Error)?.message ?? e) })
  }
})
