/**
 * Local hardware facts for model recommendations. Read on demand, kept in memory, never sent anywhere.
 */
import { statfs } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { arch, cpus, freemem, platform, release, totalmem } from 'node:os'
import type { LlmModel } from './catalog.ts'

export interface Hardware {
  os: string
  arch: string
  cpu: { model: string; threads: number }
  ramTotalGB: number
  ramFreeGB: number
  diskFreeGB: number | null
  /** null while probing or when no GPU backend works (CPU inference). */
  gpu: { backend: string; names: string[]; dedicated: boolean; vramTotalGB?: number; vramFreeGB?: number } | null
  gpuPending?: boolean
  gpuError?: string
}

const GB = 1024 ** 3
const round = (n: number) => Math.round(n * 10) / 10

/** Fast facts (memory, CPU, disk): milliseconds. */
export async function basicHardware(dataDir: string): Promise<Hardware> {
  const c = cpus()
  const hw: Hardware = {
    os: `${platform()} ${release()}`,
    arch: arch(),
    cpu: { model: c[0]?.model.trim() ?? 'unknown', threads: c.length },
    ramTotalGB: round(totalmem() / GB),
    ramFreeGB: round(freemem() / GB),
    diskFreeGB: null,
    gpu: null,
  }
  try {
    const s = await statfs(dataDir)
    hw.diskFreeGB = round((s.bavail * s.bsize) / GB)
  } catch {
    /* unknown disk space: recommendations say so */
  }
  return hw
}

const DEDICATED = /nvidia|geforce|rtx|quadro|tesla|radeon (rx|pro)|arc a\d/i
const INTEGRATED = /intel\(r\) (uhd|iris|graphics)|\bintel\b.*graphics|radeon\(tm\) graphics|vega \d+ graphics/i

/**
 * GPU probe through llama.cpp (10–15 s: it test-loads the backends). Run in the background only.
 * VRAM is trusted only for a dedicated GPU reported alone: integrated GPUs report shared system RAM.
 */
export async function probeGpu(): Promise<{ gpu: Hardware['gpu']; error?: string }> {
  const { execFile } = await import('node:child_process')
  const script = new URL('./probe-gpu.ts', import.meta.url)
  const raw = await new Promise<string>((resolve) => {
    execFile(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(script)], { timeout: 60_000, windowsHide: true }, (err, stdout) =>
      resolve(stdout.trim().split('\n').pop() || JSON.stringify({ error: String(err?.message ?? 'no output') })),
    )
  })
  let r: { backend?: string | null; names?: string[]; total?: number; free?: number; unified?: number; error?: string }
  try {
    r = JSON.parse(raw)
  } catch {
    return { gpu: null, error: 'GPU probe returned no result' }
  }
  if (r.error) return { gpu: null, error: r.error }
  if (!r.backend) return { gpu: null }
  const names = r.names ?? []
  const dedicated = names.some((n) => DEDICATED.test(n))
  const trustVram = dedicated && !names.some((n) => INTEGRATED.test(n)) && !r.unified
  return { gpu: { backend: r.backend, names, dedicated, ...(trustVram ? { vramTotalGB: round((r.total ?? 0) / GB), vramFreeGB: round((r.free ?? 0) / GB) } : {}) } }
}

export type Fit = 'recommended' | 'compatible' | 'tight' | 'insufficient'

export interface Recommendation {
  id: string
  fit: Fit
  reasons: string[]
}

const fileGB = (m: LlmModel) => m.manifest.files.reduce((n, f) => n + f.size, 0) / GB

/**
 * Compatibility from this machine's numbers, not universal rules:
 *  - memory: the model's estimated resident size must fit in total RAM with room for the OS and
 *    DeadDrop (≤ 45% of RAM is comfortable, ≤ 70% is tight); a GPU with enough free VRAM also fits;
 *  - disk: the download plus 10%;
 *  - speed: without a GPU, larger models are only recommended when there is ample RAM and CPU threads.
 * The recommended model is the largest comfortable one, capped by CPU-only speed.
 */
export function recommend(hw: Hardware, catalog: LlmModel[], measuredTokPerSec: Record<string, number> = {}): Recommendation[] {
  const vram = hw.gpu?.dedicated ? (hw.gpu.vramTotalGB ?? 0) : 0
  const recs: Recommendation[] = catalog.map((m) => {
    const reasons: string[] = []
    const size = fileGB(m)
    const onGpu = vram >= m.ramGB * 1.1
    const share = m.ramGB / hw.ramTotalGB
    let fit: Fit = onGpu || share <= 0.45 ? 'compatible' : share <= 0.7 ? 'tight' : 'insufficient'
    reasons.push(onGpu ? `Fits in GPU memory (${vram} GB, ${hw.gpu?.backend})` : `Needs about ${m.ramGB} GB of ${hw.ramTotalGB} GB RAM`)
    if (hw.gpu?.dedicated && !onGpu) reasons.push(`GPU acceleration available (${hw.gpu.names.find((n) => DEDICATED.test(n)) ?? hw.gpu.backend}); its dedicated memory is not reliably reported, so memory fit uses system RAM`)
    if (hw.diskFreeGB !== null && hw.diskFreeGB < size * 1.1) {
      fit = 'insufficient'
      reasons.push(`Needs ${round(size * 1.1)} GB free disk; ${hw.diskFreeGB} GB available`)
    }
    if (!hw.gpu && !hw.gpuPending && m.tier !== 'light') reasons.push('No GPU acceleration found: runs on the CPU, so answers take longer')
    if (measuredTokPerSec[m.id]) reasons.push(`Measured here: ${measuredTokPerSec[m.id].toFixed(1)} tokens/s`)
    return { id: m.id, fit, reasons }
  })
  const strongCpu = hw.cpu.threads >= 12 && hw.ramTotalGB >= 15
  const pick = [...catalog]
    .reverse()
    .find((m) => {
      const r = recs.find((x) => x.id === m.id)!
      if (r.fit !== 'compatible') return false
      if (hw.gpu?.dedicated && (hw.gpu.vramTotalGB ?? 0) >= m.ramGB * 1.1) return true
      if (hw.gpu?.dedicated && m.tier === 'balanced' && hw.ramTotalGB >= 15) return true // GPU makes the 3.8B fast enough
      return m.tier === 'light' || (m.tier === 'balanced' && strongCpu)
    })
  const chosen = pick ?? catalog.find((m) => recs.find((x) => x.id === m.id)!.fit !== 'insufficient')
  if (chosen) recs.find((x) => x.id === chosen.id)!.fit = 'recommended'
  return recs
}
