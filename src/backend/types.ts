/** Contracts between the UI and the Rust core. Field names match the serde camelCase output. */

export type Capability = 'available' | 'not_implemented' | 'unavailable'

export interface BackendInfo {
  runtime: 'tauri' | 'dev-bridge' | 'browser'
  version: string | null
  indexer: Capability
  search: Capability
}

export type FileFamily = 'pdf' | 'document' | 'image' | 'code' | 'data' | 'text' | 'presentation' | 'audio' | 'video' | 'archive' | 'other'

export interface Passage {
  text: string
  /** Character ranges in `text` that matched the query (from FTS5 or the snippet builder). */
  highlights: [number, number][]
  page?: number
  heading?: string
  source: 'text' | 'ocr'
}

export interface SearchResult {
  documentId: string
  path: string
  name: string
  ext: string
  family: FileFamily
  sizeBytes: number
  modifiedAt: number
  indexedAt: number
  pageCount?: number
  chunkCount: number
  /** Which retrievers returned this document. Shown instead of an invented score. */
  retrievers: { semantic: boolean; keyword: boolean; filename: boolean }
  confidence: 'strong' | 'weak'
  /** Best passage first. */
  passages: Passage[]
}

export type SearchResponse =
  | { status: 'ok'; results: SearchResult[]; tookMs: number }
  | { status: 'unavailable'; reason: 'browser' | 'engine_not_built' | 'no_index' }
  | { status: 'error'; message: string }

/** One narrowing of a file search. `source` is the query wording a parsed filter came from. */
export type FileFilter =
  | { kind: 'type'; value: FileFamily; source?: string }
  | { kind: 'ext'; value: string; source?: string }
  /** Milliseconds; `after` inclusive, `before` exclusive. `field` defaults to modified. */
  | { kind: 'date'; after?: number; before?: number; field?: 'modified' | 'created'; source?: string }
  /** An absolute path, or a folder name matched anywhere in the path. */
  | { kind: 'folder'; value: string; source?: string }

export type FileReason = 'name-exact' | 'name-prefix' | 'name' | 'name-fuzzy' | 'phrase' | 'content' | 'content-some' | 'path' | 'semantic' | 'visual'

export interface FileResult {
  documentId: string
  /** Durable identity: survives rename, move and re-indexing. */
  uid: string
  path: string
  name: string
  ext: string
  family: FileFamily
  sizeBytes: number
  modifiedAt: number
  createdAt: number | null
  /** Content state. Metadata is searchable in all of them. */
  content: 'indexed' | 'pending' | 'skipped' | 'error' | 'listed'
  /** Why the contents were not read, when they were not. */
  note?: string
  reasons: FileReason[]
  confidence: 'strong' | 'weak'
  /** For name-fuzzy: the word in the name that resembled the query. */
  resembles?: string
  /** `source: 'ocr'` marks text recognised in an image, not text the file contains. */
  snippet?: { text: string; highlights: [number, number][]; page?: number; source?: 'ocr' }
}

export interface FileSearchParams {
  query: string
  /** Set by the user; each overrides a parsed filter of the same kind. */
  filters?: FileFilter[]
  /** `source` wordings the user dismissed: searched as plain text instead. */
  literal?: string[]
  /** How many files to return, newest first when there are no words. Default 100. */
  limit?: number
}

export interface FileSearchOk {
  /** Filters in force (parsed and manual) and the text left to match. */
  filters: FileFilter[]
  text: string
  results: FileResult[]
  /** More matches exist than were returned. */
  truncated: boolean
  tookMs: number
}

export interface SimilarFile {
  file: FileResult
  explanation: string
  /** Closest passages, best first. Similar wording or topic only: never evidence that one supports the other. */
  pairs: { source: SimilarPassage; target: SimilarPassage }[]
}
export interface SimilarPassage {
  text: string
  page?: number
  heading?: string
}
export interface SimilarFilesResult {
  results: SimilarFile[]
  /** Why nothing could be compared: no embedding model, or none of the files has readable text yet. */
  reason?: 'no-model' | 'no-text'
}

/** Recognised lines of one page; `match` counts the query's words in a line. Quads are clockwise corners in the page's own units. */
export interface RegionPage {
  page: number
  width: number
  height: number
  regions: { text: string; confidence: number; quad: number[]; match: number }[]
}
/** A drawn picture or page: base64 JPEG, `scale` pixels per source unit. */
export interface SourceImage {
  data: string
  width: number
  height: number
  scale: number
}

export interface DroppedSource {
  name: string
  /** Why it could not be compared. */
  problem?: string
  /** It is already in the library (or a copy of a file that is), under this name. */
  indexedAs?: string
}
/** What is close to files from anywhere. Nothing about those files is stored. */
export interface DroppedResult {
  sources: DroppedSource[]
  files: SimilarFile[]
  pictures: FileResult[]
}

export type FileSearchResponse = ({ status: 'ok' } & FileSearchOk) | { status: 'unavailable' } | { status: 'error'; message: string }

/** Indexing state as the sidebar shows it. Every variant renders; only real data fills it. */
export type IndexState =
  | { kind: 'empty' }
  | { kind: 'pending'; folders: number }
  | { kind: 'running'; phase?: 'scan' | 'extract' | 'embed'; folders: number; done: number; total: number; current: string }
  | { kind: 'paused'; folders: number; done: number; total: number }
  | { kind: 'ready'; folders: number; files: number }
  | { kind: 'error'; folders: number; message: string }

export interface CoreFolder {
  id: number
  path: string
  addedAt: number
  lastScanAt: number | null
  files: number
}

/** core/src/service.ts `status()` */
export interface CoreStatus {
  version: string
  folders: CoreFolder[]
  index: IndexState
  model: { state: 'missing' | 'downloading' | 'loading' | 'ready' | 'error'; progress?: number; error?: string; id: string; approxMB: number }
  /** Text recognition for images and scans. */
  ocr?: { state: 'missing' | 'downloading' | 'loading' | 'ready' | 'error'; progress?: number; error?: string; id: string; approxMB: number; pending: number; current: string }
  /** Picture search: finds images by what they show and by looking alike. */
  visual?: { state: 'missing' | 'downloading' | 'loading' | 'ready' | 'error'; progress?: number; error?: string; id: string; approxMB: number; pending: number; current: string }
  counts: { documents: number; indexed: number; skipped: number; errors: number; chunks: number; embedded: number }
  issues: { path: string; error: string }[]
}

/** core/src/answer.ts: an answer grounded in cited chunks. */
export interface Citation {
  n: number
  documentId: string
  chunkId: number
  name: string
  path: string
  ext: string
  family: FileFamily
  page?: number
  heading?: string
  source: 'text' | 'ocr'
}
export interface Statement {
  text: string
  kind: 'stated' | 'inferred' | 'unsupported'
  cites: number[]
}
export interface Answer {
  query: string
  /** Query-level: does the relevant evidence address the question? Separate from per-claim support. */
  coverage: 'sufficient' | 'partial' | 'insufficient'
  coverageDetail?: { reason: 'covered' | 'unmatched-terms' | 'loose-matches' | 'no-evidence'; unmatched: string[] }
  extract: Statement[]
  synthesis?: { model: string; statements: Statement[] }
  concepts: { label: string; weight: number; cites: number[] }[]
  citations: Citation[]
  note?: string
  tookMs: number
}
export type AnswerResponse = { status: 'ok'; answer: Answer } | { status: 'unavailable'; reason: string } | { status: 'error'; message: string }

/** core/src/llm/manager.ts */
export type LlmState = 'not_installed' | 'downloading' | 'verifying' | 'installing' | 'installed' | 'loading' | 'ready' | 'generating' | 'error'
export interface LlmModelInfo {
  id: string
  name: string
  tier: 'light' | 'balanced' | 'quality'
  params: string
  quant: string
  licence: string
  licenceUrl: string
  description: string
  ramGB: number
  contextSize: number
  sizeBytes: number
  revision: string
  installed: boolean
  measuredTokPerSec: number | null
  fit: 'recommended' | 'compatible' | 'tight' | 'insufficient'
  reasons: string[]
}
export interface LlmStatus {
  active: string | null
  state: LlmState
  progress?: number
  error?: string
  installing: string | null
  backend: string | null
  hardware: { os: string; cpu: { model: string; threads: number }; ramTotalGB: number; ramFreeGB: number; diskFreeGB: number | null; gpu: { backend: string; names: string[]; dedicated: boolean; vramTotalGB?: number } | null; gpuPending?: boolean }
  models: LlmModelInfo[]
  storageBytes: number
}

/** core/src/llm/synthesize.ts */
export type AnswerMode = 'summary' | 'detailed' | 'simple' | 'compare' | 'synthesis' | 'overview'
export interface Claim {
  text: string
  kind: 'stated' | 'inferred'
  cites: number[]
  quote?: { text: string; n: number }
}
export interface GroundedAnswer {
  mode: AnswerMode
  model: string
  title: string
  overview: Claim | null
  claims: Claim[]
  comparison?: { subjects: string[]; rows: { aspect: string; cells: { subject: string; text: string; cites: number[] }[] }[] }
  conclusion: Claim | null
  rejected: { text: string; reason: string }[]
  citations: Citation[]
  stats: { evidence: number; documents: number; promptTokens: number; outputTokens: number; ms: number; tokensPerSecond: number; verified: boolean }
}
export interface GenerationJob {
  id: string
  query: string
  mode: AnswerMode
  state: 'retrieving' | 'loading' | 'generating' | 'verifying' | 'done' | 'abstained' | 'error' | 'cancelled'
  tokens: number
  result?: GroundedAnswer
  note?: string
  error?: string
}
