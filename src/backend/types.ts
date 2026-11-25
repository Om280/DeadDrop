/** Contracts between the UI and the Rust core. Field names match the serde camelCase output. */

export type Capability = 'available' | 'not_implemented' | 'unavailable'

export interface BackendInfo {
  runtime: 'tauri' | 'dev-bridge' | 'browser'
  version: string | null
  indexer: Capability
  search: Capability
}

export type FileFamily = 'pdf' | 'document' | 'image' | 'code' | 'data' | 'text'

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
  counts: { documents: number; indexed: number; skipped: number; errors: number; chunks: number; embedded: number }
  issues: { path: string; error: string }[]
}
