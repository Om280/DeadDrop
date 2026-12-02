/**
 * Search with a file from anywhere: it is read where it is, compared with what is indexed, and forgotten. Nothing about
 * it is written down: no document, passage, vector, search history or temporary copy.
 */
import { stat } from 'node:fs/promises'
import { basename, isAbsolute } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { chunkSections } from './chunk.ts'
import type { Db } from './db.ts'
import { extract } from './extract.ts'
import { fileKind, hashFile, MAX_FILE_BYTES } from './files.ts'
import { picturesLikeVector, similarFiles } from './filesearch.ts'
import type { ExtractPool } from './pool.ts'
import type { VectorIndex } from './search.ts'
import type { OutsideSource } from './similar.ts'
import type { DroppedResult, DroppedSource, Embedder, FileResult } from './types.ts'

export const MAX_DROPPED = 10
/** Passages compared per file: spread across the whole of it, so a long file costs no more than a short one. */
const SAMPLE = 96
/** The embedding model runs on this thread: small batches, with a pause between, keep searches answered. */
const BATCH = 2
const IMAGES = new Set(['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'])

/** File paths from the other process. These are opened, so only plain local paths to named files are accepted. */
export function checkPaths(v: unknown): string[] {
  const ok = (p: unknown) =>
    typeof p === 'string' &&
    p.length <= 4096 &&
    !p.includes('\0') &&
    isAbsolute(p) &&
    !/^[\\/]{2}[?.]/.test(p) && // device namespace
    !p.replace(/^[a-zA-Z]:/, '').includes(':') // alternate data stream
  if (!Array.isArray(v) || !v.length || v.length > MAX_DROPPED || !v.every(ok)) throw new Error('Invalid parameter: paths')
  return v as string[]
}

export interface DroppedDeps {
  embedder: Embedder | null
  pool?: ExtractPool | null
  visual?: { embedImage(task: { path: string; ext: string }, signal?: AbortSignal): Promise<Float32Array>; index: VectorIndex; model: string; vector(documentId: number): Float32Array | null } | null
  signal?: AbortSignal
}

export async function similarToDropped(db: Db, paths: string[], deps: DroppedDeps): Promise<DroppedResult> {
  const { embedder, visual, signal } = deps
  const sources: DroppedSource[] = []
  const uids: string[] = []
  const outside: OutsideSource[] = []
  const pictures: Float32Array[] = []
  const exclude = new Set<number>()
  const atPath = db.prepare('select id, uid, name, size, modified_at from documents where path = ?')
  const bySize = db.prepare('select id, uid, name, hash from documents where size = ? and hash is not null')

  for (const path of paths) {
    signal?.throwIfAborted()
    const source: DroppedSource = { name: basename(path) }
    sources.push(source)
    try {
      // Never even stat a network share: opening one reaches another machine.
      if (/^[\\/]{2}/.test(path)) throw new Error('Files on network shares are not compared')
      const s = await stat(path)
      if (!s.isFile()) throw new Error(s.isDirectory() ? 'Drop files, not folders' : 'Not a file')
      if (s.size > MAX_FILE_BYTES) throw new Error('Larger than 200 MB')
      // A file already in the library, or a copy of one, must not top its own results.
      // The record at this path counts only while the file is as it was indexed.
      const here = atPath.get(path) as { id: number; uid: string; name: string; size: number; modified_at: number } | undefined
      let known: { id: number; uid: string; name: string } | undefined = here && here.size === s.size && here.modified_at === Math.floor(s.mtimeMs) ? here : undefined
      if (here) exclude.add(here.id)
      const same = bySize.all(s.size) as { id: number; uid: string; name: string; hash: string }[]
      if (same.length) {
        const hash = await hashFile(path)
        signal?.throwIfAborted()
        const copies = same.filter((d) => d.hash === hash)
        for (const d of copies) exclude.add(d.id) // every copy of it, not only one
        known ??= copies[0]
      }
      if (known) {
        exclude.add(known.id)
        source.indexedAs = known.name
      }
      const kind = fileKind(path)
      if (IMAGES.has(kind.ext)) {
        if (!visual) throw new Error('Comparing pictures needs visual search. Install it in Settings.')
        pictures.push((known && visual.vector(known.id)) || (await visual.embedImage({ path, ext: kind.ext }, signal)))
        continue
      }
      if (!kind.extractable) throw new Error('This kind of file cannot be read')
      if (!embedder) throw new Error('Comparing text needs the search model. Install it in Settings.')
      if (known && (db.prepare('select 1 from chunks where document_id = ? and model_id = ? limit 1').get(known.id, embedder.id))) {
        uids.push(known.uid)
        continue
      }
      const r = deps.pool ? await deps.pool.run({ path, ext: kind.ext, family: kind.family }) : await extract(path, kind.ext, kind.family)
      const all = chunkSections(r.sections).filter((c) => c.content.length >= 40)
      if (!all.length) throw new Error(r.needsOcr ? 'No text to compare: scanned pages are read only for files in your folders' : 'No text to compare')
      const step = Math.max(1, all.length / SAMPLE)
      const picked = Array.from({ length: Math.min(all.length, SAMPLE) }, (_, i) => all[Math.floor(i * step)])
      const chunks: OutsideSource['chunks'] = []
      for (let i = 0; i < picked.length; i += BATCH) {
        await setImmediate() // let waiting searches in
        signal?.throwIfAborted()
        const part = picked.slice(i, i + BATCH)
        // Written exactly as indexing writes passages, or the scores would not compare with the stored ones.
        const vectors = await embedder.embed(part.map((c) => `${source.name}${c.heading ? ` — ${c.heading}` : ''}\n${c.content}`), 'passage')
        part.forEach((c, j) => chunks.push({ text: c.content, page: c.page, heading: c.heading, vec: vectors[j] }))
      }
      outside.push({ name: source.name, chunks })
    } catch (e) {
      signal?.throwIfAborted()
      const code = (e as NodeJS.ErrnoException).code
      source.problem = code === 'ENOENT' || code === 'EACCES' || code === 'EPERM' ? 'Could not be read' : (e as Error).message
    }
  }

  const files = uids.length || outside.length ? (await similarFiles(db, uids, embedder, signal, outside, exclude)).results : []
  const best = new Map<string, FileResult>()
  for (const v of pictures) {
    for (const f of picturesLikeVector(db, v, visual!.index, visual!.model, exclude)) {
      if (!best.has(f.uid) || f.confidence === 'strong') best.set(f.uid, f)
    }
  }
  return { sources, files, pictures: [...best.values()].slice(0, 20) }
}
