import { BGE_SMALL, verifyModel } from './model.ts'
import type { Embedder } from './types.ts'

/**
 * Default model: BGE small (384 dims), 8-bit quantised ONNX (~34 MB), run on CPU through
 * onnxruntime-node. Thresholds are cosine values for this model, calibrated on test/corpus.
 */
export const MODEL = {
  id: BGE_SMALL.repo,
  dims: 384,
  dtype: 'q8',
  approxMB: 34,
  queryPrefix: 'Represent this sentence for searching relevant passages: ',
  strongCosine: 0.72,
  floor: 0.55,
} as const

/**
 * Loads the verified model from `root` (the folder `model.installModel` writes to).
 * Never touches the network: remote loading is disabled and every file's SHA-256 is
 * re-checked first, so a tampered or partial model is refused rather than run.
 */
export async function loadEmbedder(root: string): Promise<Embedder> {
  const problems = await verifyModel(root)
  if (problems.length) throw new Error(problems.join('; '))
  const { pipeline, env } = await import('@huggingface/transformers')
  env.allowRemoteModels = false
  env.allowLocalModels = true
  env.localModelPath = root
  env.useFSCache = false
  const extractor = await pipeline('feature-extraction', MODEL.id, { dtype: MODEL.dtype, local_files_only: true })
  return {
    id: `${MODEL.id}@${BGE_SMALL.revision.slice(0, 8)}-${MODEL.dtype}`,
    dims: MODEL.dims,
    strongCosine: MODEL.strongCosine,
    floor: MODEL.floor,
    async embed(texts, kind) {
      const input = kind === 'query' ? texts.map((t) => MODEL.queryPrefix + t) : texts
      const out = await extractor(input, { pooling: 'cls', normalize: true })
      const data = out.data as Float32Array
      const dims = out.dims[out.dims.length - 1]
      return texts.map((_, i) => data.slice(i * dims, (i + 1) * dims))
    },
  }
}
