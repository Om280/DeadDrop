import type { ModelManifest } from '../model.ts'

/**
 * Generative models DeadDrop offers. Every revision and SHA-256 below was read from the Hugging Face
 * API (tree of the pinned commit; the SHA-256 is the upstream LFS object id), never typed by hand.
 *
 * Excluded after licence review:
 *   Qwen2.5-3B-Instruct ("qwen-research": non-commercial research only) and
 *   Llama-3.2-3B-Instruct (Llama 3.2 Community Licence: extra acceptable-use and attribution terms).
 */
export interface LlmModel {
  id: string
  name: string
  tier: 'light' | 'balanced' | 'quality'
  params: string
  quant: string
  licence: string
  licenceUrl: string
  /** Upstream training context; DeadDrop uses a smaller working context (contextSize) to bound RAM. */
  trainedContext: number
  contextSize: number
  /** Estimated resident memory at contextSize on CPU (weights + KV cache + runtime). */
  ramGB: number
  description: string
  manifest: ModelManifest
}

export const LLM_CATALOG: LlmModel[] = [
  {
    id: 'qwen2.5-1.5b-instruct-q4km',
    name: 'Qwen2.5 1.5B Instruct',
    tier: 'light',
    params: '1.5B',
    quant: 'Q4_K_M',
    licence: 'Apache-2.0',
    licenceUrl: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct/blob/main/LICENSE',
    trainedContext: 32768,
    contextSize: 8192,
    ramGB: 2.2,
    description: 'Fast on most laptops. Good for short summaries and direct questions; less reliable on long comparisons.',
    manifest: {
      repo: 'Qwen/Qwen2.5-1.5B-Instruct-GGUF',
      revision: '91cad51170dc346986eccefdc2dd33a9da36ead9',
      files: [{ path: 'qwen2.5-1.5b-instruct-q4_k_m.gguf', size: 1117320736, sha256: '6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e' }],
    },
  },
  {
    id: 'phi-3.5-mini-instruct-q4km',
    name: 'Phi-3.5 mini Instruct',
    tier: 'balanced',
    params: '3.8B',
    quant: 'Q4_K_M',
    licence: 'MIT',
    licenceUrl: 'https://huggingface.co/microsoft/Phi-3.5-mini-instruct/blob/main/LICENSE',
    trainedContext: 131072,
    contextSize: 8192,
    ramGB: 4.2,
    description: 'Better explanations and comparisons across several documents. Needs about 4 GB of free memory.',
    manifest: {
      repo: 'bartowski/Phi-3.5-mini-instruct-GGUF',
      revision: '6d70da17e749a471ccb62ade694486011a75cda3',
      files: [{ path: 'Phi-3.5-mini-instruct-Q4_K_M.gguf', size: 2393232672, sha256: 'e4165e3a71af97f1b4820da61079826d8752a2088e313af0c7d346796c38eff5' }],
    },
  },
  {
    id: 'qwen2.5-7b-instruct-q4km',
    name: 'Qwen2.5 7B Instruct',
    tier: 'quality',
    params: '7.6B',
    quant: 'Q4_K_M',
    licence: 'Apache-2.0',
    licenceUrl: 'https://huggingface.co/Qwen/Qwen2.5-7B-Instruct/blob/main/LICENSE',
    trainedContext: 32768,
    contextSize: 8192,
    ramGB: 6.8,
    description: 'Best synthesis and reasoning. Slow on CPU; recommended with 16 GB+ RAM or a GPU with 6 GB+ memory.',
    manifest: {
      repo: 'Qwen/Qwen2.5-7B-Instruct-GGUF',
      revision: 'bb5d59e06d9551d752d08b292a50eb208b07ab1f',
      files: [
        { path: 'qwen2.5-7b-instruct-q4_k_m-00001-of-00002.gguf', size: 3993201344, sha256: 'dfce12e3862a5283ccfb88221b48480e58745165de856439950d0f22590580db' },
        { path: 'qwen2.5-7b-instruct-q4_k_m-00002-of-00002.gguf', size: 689872288, sha256: '539cf93f78e887edea1c04e2d7d8cdaca9d01dae9c9025bcb8accbe29df3d72a' },
      ],
    },
  },
]

export const findModel = (id: unknown) => LLM_CATALOG.find((m) => m.id === id)
