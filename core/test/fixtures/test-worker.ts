// Test double for the extraction worker: crashes, hangs or echoes depending on the path.
import { parentPort } from 'node:worker_threads'

parentPort!.on('message', (m: { id: number; path: string }) => {
  if (m.path.includes('crash')) process.exit(3)
  if (m.path.includes('hang')) return
  parentPort!.postMessage({ id: m.id, ok: true, result: { sections: [{ text: `echo ${m.path}`, source: 'text' }] } })
})
