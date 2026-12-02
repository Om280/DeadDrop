/**
 * Visual search: pictures as vectors in their own space. Never mixed with text embeddings: another model, another
 * table, another index, and scores that are only ever ranked among themselves.
 */
import { stat } from 'node:fs/promises'
import { toBlob, tx, type Db } from './db.ts'
import { SkipFile } from './extract.ts'
import { VectorIndex } from './search.ts'

export interface VisualRunner {
  embedImage(task: { path: string; ext: string }, signal?: AbortSignal): Promise<Float32Array>
}

interface Due {
  id: number
  path: string
  ext: string
  size: number
  modified_at: number
  hash: string
  tries: number
}

/** A crash or a stall may be bad luck; after this many the file is the cause. */
const TRIES = 3

const DUE = `from documents d left join visual_vectors v on v.document_id = d.id and v.model_id = ? and v.hash = d.hash
  where d.needs_ocr = 1 and d.family = 'image' and d.hash is not null and v.vector is null and v.error is null`

export const visualPending = (db: Db, model: string) => (db.prepare(`select count(*) n ${DUE}`).get(model) as { n: number }).n

/** Vectors of pictures as they are now: one whose content changed since does not count. */
export const visualIndex = () =>
  new VectorIndex('select v.document_id id, v.vector from visual_vectors v join documents d on d.id = v.document_id and d.hash = v.hash where v.vector is not null and v.model_id = ?')

/** The vector of one picture, when it has been looked at. */
export function visualVector(db: Db, model: string, documentId: number): Float32Array | null {
  const r = db
    .prepare('select v.vector from visual_vectors v join documents d on d.id = v.document_id and d.hash = v.hash where v.document_id = ? and v.model_id = ? and v.vector is not null')
    .get(documentId, model) as { vector: Uint8Array } | undefined
  return r ? new Float32Array(r.vector.buffer.slice(r.vector.byteOffset, r.vector.byteOffset + r.vector.byteLength)) : null
}

/** Looks at every picture that is due, one transaction each. Returns how many gained a vector. */
export async function visualPass(db: Db, runner: VisualRunner, model: string, o: { signal?: AbortSignal; onDocument?: (path: string) => void } = {}): Promise<number> {
  const next = db.prepare(`select d.id, d.path, d.ext, d.size, d.modified_at, d.hash, coalesce(v.tries, 0) tries ${DUE} and d.id > ? order by d.id limit 1`)
  const put = db.prepare(
    `insert into visual_vectors(document_id, model_id, hash, dims, vector, error, tries) values (?, ?, ?, ?, ?, ?, ?)
     on conflict(document_id) do update set model_id = excluded.model_id, hash = excluded.hash, dims = excluded.dims, vector = excluded.vector, error = excluded.error, tries = excluded.tries`,
  )
  const current = db.prepare('select 1 from documents where id = ? and hash = ?')
  const save = (d: Due, vector: Float32Array | null, error: string | null, tries: number) =>
    tx(db, () => {
      if (!current.get(d.id, d.hash)) return false // replaced or removed meanwhile
      put.run(d.id, model, d.hash, vector?.length ?? 0, vector && toBlob(vector), error, tries)
      return true
    })
  // Failures in a row point at the engine (out of memory, GPU), not the files: nothing is recorded until
  // a picture succeeds or the pass ends with fewer than three of them.
  const doubtful: { d: Due; e: unknown }[] = []
  let proven = !!db.prepare('select 1 from visual_vectors where model_id = ? and vector is not null limit 1').get(model)
  let added = 0
  const record = () => {
    for (const { d, e } of doubtful.splice(0)) {
      const tries = d.tries + 1
      if (proven) save(d, null, tries >= TRIES ? ((e as Error).message ?? String(e)) : null, tries)
    }
  }
  for (let after = 0; !o.signal?.aborted; ) {
    const d = next.get(model, after) as Due | undefined
    if (!d) break
    after = d.id
    if (!(await unchanged(d))) continue // edited or unreachable: the indexer looks at it first
    o.onDocument?.(d.path)
    try {
      const v = await runner.embedImage({ path: d.path, ext: d.ext }, o.signal)
      proven = true
      record()
      if ((await unchanged(d)) && save(d, v, null, 0)) added++
    } catch (e) {
      if (o.signal?.aborted) return added
      if (!(await unchanged(d))) continue // the file went away: not its fault
      if (e instanceof SkipFile) save(d, null, e.message, 1)
      else if (doubtful.push({ d, e }) >= 3) throw e
    }
  }
  if (!o.signal?.aborted) record()
  return added
}

const unchanged = async (d: Due) => {
  const s = await stat(d.path, { bigint: true }).catch(() => null)
  return !!s && Number(s.size) === d.size && Number(s.mtimeMs) === d.modified_at
}
