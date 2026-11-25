// Child-process entry: probes llama.cpp GPU backends and prints one JSON line. Run by hardware.ts
// in a separate process because loading the native bindings blocks the event loop for seconds.
import { getLlama } from 'node-llama-cpp'

const out = (v: unknown) => process.stdout.write(JSON.stringify(v) + '\n')
try {
  const llama = await getLlama({ gpu: 'auto', build: 'never', progressLogs: false, logLevel: 'error' as never })
  if (!llama.gpu) out({ backend: null })
  else {
    const v = await llama.getVramState()
    out({ backend: llama.gpu, names: await llama.getGpuDeviceNames().catch(() => []), total: v.total, free: v.free, unified: v.unifiedSize })
  }
  await llama.dispose()
} catch (e) {
  out({ error: String((e as Error).message ?? e) })
}
