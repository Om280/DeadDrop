/** Shared types. Search and status shapes match src/backend/types.ts in the UI. */

export type FileFamily = 'pdf' | 'document' | 'image' | 'code' | 'data' | 'text'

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
