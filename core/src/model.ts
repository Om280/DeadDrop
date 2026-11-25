import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { Readable } from 'node:stream'

export interface ModelFile {
  path: string
  size: number
  sha256: string
}

export interface ModelManifest {
  repo: string
  /** Immutable Hugging Face commit, never a branch name. */
  revision: string
  files: ModelFile[]
}

/**
 * BGE small v1.5 (ONNX, 8-bit) pinned to commit ea104dac… of Xenova/bge-small-en-v1.5.
 * Provenance (Hugging Face API, tree of that commit):
 *   onnx/model_quantized.onnx  LFS sha256 6c9c6101… (the upstream LFS oid itself)
 *   config.json / tokenizer.json / tokenizer_config.json are plain git blobs; their git blob SHA-1s
 *   (0c4d8624…, 688882a7…, 37fca747…) were matched against downloaded bytes, and the SHA-256 of
 *   those verified bytes is recorded here.
 */
export const BGE_SMALL: ModelManifest = {
  repo: 'Xenova/bge-small-en-v1.5',
  revision: 'ea104dacec62c0de699686887e3f920caeb4f3e3',
  files: [
    { path: 'config.json', size: 683, sha256: 'fa73f90bf92c8cace1fbcb709626306f2bdbc9ea3e5b5f94b440df9b6aa56350' },
    { path: 'tokenizer.json', size: 711396, sha256: 'd241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66' },
    { path: 'tokenizer_config.json', size: 366, sha256: '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3' },
    { path: 'onnx/model_quantized.onnx', size: 34014426, sha256: '6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4' },
  ],
}

export const modelDir = (root: string, m: ModelManifest = BGE_SMALL) => join(root, ...m.repo.split('/'))

function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256')
    createReadStream(path)
      .on('data', (d) => h.update(d))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')))
  })
}

async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = []
  for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) out.push(relative(dir, join(e.parentPath, e.name)).split(sep).join('/'))
  }
  return out
}

/** Checks every expected file's size and SHA-256, and that nothing unexpected sits beside them. */
export async function verifyModel(root: string, m: ModelManifest = BGE_SMALL): Promise<string[]> {
  const dir = modelDir(root, m)
  const problems: string[] = []
  const present = await listFiles(dir).catch(() => null)
  if (!present) return ['Model is not installed']
  for (const extra of present.filter((p) => !m.files.some((f) => f.path === p))) problems.push(`Unexpected file: ${extra}`)
  for (const f of m.files) {
    const s = await stat(join(dir, f.path)).catch(() => null)
    if (!s) problems.push(`Missing: ${f.path}`)
    else if (s.size !== f.size) problems.push(`Wrong size: ${f.path}`)
    else if ((await sha256File(join(dir, f.path))) !== f.sha256) problems.push(`Checksum mismatch: ${f.path}`)
  }
  return problems
}

export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>

/**
 * Downloads the pinned files into a temporary folder, verifying size and SHA-256 while
 * streaming, then swaps the folder into place with a rename. Any failure leaves the previous
 * installation (if any) untouched and removes the partial download.
 */
export async function installModel(
  root: string,
  opts: { manifest?: ModelManifest; fetchImpl?: FetchLike; onProgress?: (pct: number) => void; onPhase?: (phase: 'downloading' | 'verifying' | 'installing') => void; signal?: AbortSignal } = {},
): Promise<void> {
  const m = opts.manifest ?? BGE_SMALL
  const fetchImpl = opts.fetchImpl ?? fetch
  const total = m.files.reduce((n, f) => n + f.size, 0)
  let received = 0
  const staging = join(root, `.download-${randomBytes(6).toString('hex')}`)
  try {
    opts.onPhase?.('downloading')
    for (const f of m.files) {
      const url = `https://huggingface.co/${m.repo}/resolve/${m.revision}/${f.path}`
      const res = await fetchImpl(url, { signal: opts.signal })
      if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}): ${f.path}`)
      const dest = join(staging, f.path)
      await mkdir(dirname(dest), { recursive: true })
      const h = createHash('sha256')
      let size = 0
      const out = createWriteStream(dest)
      try {
        for await (const chunk of Readable.fromWeb(res.body as import('node:stream/web').ReadableStream<Uint8Array>)) {
          size += chunk.length
          if (size > f.size) throw new Error(`Unexpected size: ${f.path}`)
          h.update(chunk)
          received += chunk.length
          opts.onProgress?.((received / total) * 100)
          if (!out.write(chunk)) await new Promise<void>((r) => out.once('drain', () => r()))
        }
      } finally {
        await new Promise<void>((r) => out.end(() => r()))
      }
      if (size !== f.size) throw new Error(`Incomplete download: ${f.path}`)
      if (h.digest('hex') !== f.sha256) throw new Error(`Checksum mismatch: ${f.path}`)
    }
    opts.onPhase?.('verifying') // every file's size and SHA-256 were checked while streaming; nothing unverified reaches this point
    opts.signal?.throwIfAborted()
    opts.onPhase?.('installing')
    const final = modelDir(root, m)
    await mkdir(dirname(final), { recursive: true })
    const old = `${final}.old-${randomBytes(4).toString('hex')}`
    const hadOld = await stat(final).then(() => true, () => false)
    if (hadOld) await rename(final, old)
    try {
      await rename(staging, final) // same volume: atomic swap
    } catch (e) {
      if (hadOld) await rename(old, final) // put the previous install back
      throw e
    }
    if (hadOld) await rm(old, { recursive: true, force: true })
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}
