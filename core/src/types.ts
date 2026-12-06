/** Shared types. Search and status shapes match src/backend/types.ts in the UI. */

export type FileFamily = 'pdf' | 'document' | 'image' | 'code' | 'data' | 'text' | 'presentation' | 'audio' | 'video' | 'archive' | 'other'

/** A structural unit an extractor returns: a page, a heading block, a function, a row group. */
export interface Section {
  text: string
  page?: number
  heading?: string
  source: 'text' | 'ocr'
}

export interface ExtractResult {
  sections: Section[]
  pageCount?: number
  meta?: Record<string, string | number>
  /** The file holds pictures of text: recognition should read it too. */
  needsOcr?: boolean
}

export interface Chunk {
  ordinal: number
  content: string
  page?: number
  heading?: string
  source: 'text' | 'ocr'
}

export interface Passage {
  text: string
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
  retrievers: { semantic: boolean; keyword: boolean; filename: boolean }
  confidence: 'strong' | 'weak'
  passages: Passage[]
}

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

export type IndexState =
  | { kind: 'empty' }
  | { kind: 'pending'; folders: number }
  | { kind: 'running'; folders: number; done: number; total: number; current: string }
  | { kind: 'paused'; folders: number; done: number; total: number }
  | { kind: 'ready'; folders: number; files: number }
  | { kind: 'error'; folders: number; message: string }

/** Turns text into unit-length vectors. Queries and passages may be encoded differently (BGE uses a query prefix). */
export interface Embedder {
  readonly id: string
  readonly dims: number
  /** Cosine at or above which a meaning-only match counts as strong, and below which it is dropped. Model-specific. */
  readonly strongCosine: number
  readonly floor: number
  embed(texts: string[], kind: 'query' | 'passage'): Promise<Float32Array[]>
}
