import { randomBytes } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { chunkSections } from './chunk.ts'
import { purgeDeleted, toBlob, tx, type Db } from './db.ts'
import type { ExtractPool } from './pool.ts'
import { extract, SkipFile } from './extract.ts'
import { fileKind, globToRegExp, hashFile, MAX_FILE_BYTES, unreadBy, walk, type FoundFile, type ScanIssue } from './files.ts'
import type { Embedder } from './types.ts'

export interface FolderRow {
  id: number
  path: string
  addedAt: number
  lastScanAt: number | null
  files: number
}

export function listFolders(db: Db): FolderRow[] {
  return db
    .prepare(
      `select f.id, f.path, f.added_at addedAt, f.last_scan_at lastScanAt,
        (select count(*) from documents d where d.folder_id = f.id) files
       from folders f order by f.path`,
    )
    .all() as unknown as FolderRow[]
}

const norm = (p: string) => resolve(p).replace(/[\\/]+$/, '').toLowerCase()

/** Validates and adds a folder. Rejects files, missing paths, and folders already covered. */
export async function addFolder(db: Db, raw: string): Promise<FolderRow> {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('No folder given')
  const path = resolve(raw.trim())
  const s = await stat(path).catch(() => null)
  if (!s) throw new Error(`Folder not found: ${path}`)
  if (!s.isDirectory()) throw new Error(`Not a folder: ${path}`)
  const p = norm(path)
  for (const f of listFolders(db)) {
    const q = norm(f.path)
    if (p === q || p.startsWith(q + sep.toLowerCase()) || p.startsWith(q + '/')) throw new Error(`Already included in ${f.path}`)
  }
  tx(db, () => {
    const inside = listFolders(db).filter((f) => norm(f.path).startsWith(p + sep.toLowerCase()))
    const id = db.prepare('insert into folders(path, added_at) values (?, ?)').run(path, Date.now()).lastInsertRowid
    // A new parent folder absorbs folders inside it; their documents keep their identity.
    for (const f of inside) {
      db.prepare('update documents set folder_id = ? where folder_id = ?').run(id, f.id)
      db.prepare('delete from folders where id = ?').run(f.id)
    }
  })
  return listFolders(db).find((f) => f.path === path)!
}

export function removeFolder(db: Db, path: string): void {
  // Cascades to documents and chunks; FTS triggers clean the text indexes; then purge leftovers.
  db.prepare('delete from folders where path = ?').run(path)
  purgeDeleted(db)
}

export interface Progress {
  running: boolean
  phase: 'scan' | 'extract' | 'embed' | 'idle'
  done: number
  total: number
  current: string
  issues: ScanIssue[]
  lastError?: string
  /** Passages or vectors were added, replaced or removed. */
  changed?: boolean
}

interface DocRow {
  id: number
  path: string
  size: number
  modified_at: number
  hash: string | null
  status: string
  ext: string
  file_id: string | null
}

/**
 * Brings the index in line with the disk for every folder (or only `roots`). Every file is catalogued
 * by name and details first, so it can be found at once; contents are read afterwards: new files are
 * indexed, changed files re-indexed, unchanged files skipped, deleted files removed, and moved files
 * (same file on disk, or same hash) re-pointed without re-extracting. A file counts as deleted only when the folder that held it was actually read;
 * records under an unreachable root, folder or file stay untouched until it can be read again. Each document commits in its own transaction, so an interrupted run
 * resumes cleanly on the next start.
 */
export async function indexAll(db: Db, opts: { signal?: AbortSignal; onProgress?: (p: Progress) => void; embedder?: Embedder | null; pool?: ExtractPool | null; roots?: string[]; dataDir?: string } = {}): Promise<Progress> {
  const p: Progress = { running: true, phase: 'scan', done: 0, total: 0, current: '', issues: [] }
  const emit = () => opts.onProgress?.({ ...p })
  const folders = listFolders(db).filter((f) => !opts.roots || opts.roots.includes(f.path))
  const exclusionsFor = (id: number) =>
    (db.prepare('select pattern from exclusions where folder_id is null or folder_id = ?').all(id) as { pattern: string }[]).map((r) => globToRegExp(r.pattern))

  // 1. Scan every folder and plan the work.
  const work: { folderId: number; file: FoundFile; existing: DocRow }[] = []
  let deleted: DocRow[] = []
  const plans: { folderId: number; found: Map<string, FoundFile>; byPath: Map<string, DocRow> }[] = []
  const scanned: FolderRow[] = []
  for (const f of folders) {
    p.current = f.path
    emit()
    const found = new Map<string, FoundFile>()
    for await (const file of walk(f.path, exclusionsFor(f.id), p.issues, opts.dataDir?.toLowerCase())) {
      found.set(file.path.toLowerCase(), file)
      if (opts.signal?.aborted) return finish(p, emit)
    }
    const existing = db.prepare('select id, path, size, modified_at, hash, status, ext, file_id from documents where folder_id = ?').all(f.id) as unknown as DocRow[]
    const byPath = new Map(existing.map((d) => [d.path.toLowerCase(), d]))
    plans.push({ folderId: f.id, found, byPath })
    const unread = unreadBy(p.issues)
    for (const [key, d] of byPath) if (!found.has(key) && !unread(d.path)) deleted.push(d)
    // Only an unreadable root counts as "not scanned"; one locked subfolder must not leave the folder pending forever.
    if (!unread(f.path)) scanned.push(f)
  }

  // 2. Catalogue: every file is findable before any content is read. Batched so searches run in between.
  const goneById = new Map(deleted.filter((d) => d.file_id).map((d) => [d.file_id!, d]))
  const moved = new Set<DocRow>()
  const add = db.prepare(
    `insert into documents(uid, folder_id, path, name, ext, family, mime, size, created_at, modified_at, file_id, status) values (?,?,?,?,?,?,?,?,?,?,?,?)`,
  )
  const point = db.prepare('update documents set path = ?, name = ?, folder_id = ? where id = ?')
  const setFileId = db.prepare('update documents set file_id = ? where id = ?')
  const setDetails = db.prepare('update documents set size = ?, modified_at = ?, created_at = ? where id = ?')
  const hasFolder = db.prepare('select 1 from folders where id = ?')
  const catalogue = (folderId: number, file: FoundFile, atPath: DocRow | undefined) => {
    const t = fileKind(file.path)
    let d = atPath
    if (!d) {
      const gone = goneById.get(file.fileId)
      // The file number alone can be reused; unchanged size and time make it the same file, renamed.
      if (gone && !moved.has(gone) && gone.ext === t.ext && gone.size === file.size && gone.modified_at === file.modifiedAt) {
        moved.add((d = gone))
        point.run(file.path, file.name, folderId, d.id)
      }
    } else if (d.path !== file.path) point.run(file.path, file.name, folderId, d.id) // renamed only in letter case
    if (!d) {
      const status = t.extractable ? 'pending' : 'listed'
      const id = add.run(randomBytes(16).toString('hex'), folderId, file.path, file.name, t.ext, t.family, t.mime, file.size, file.createdAt, file.modifiedAt, file.fileId, status).lastInsertRowid
      d = { id: Number(id), path: file.path, size: file.size, modified_at: file.modifiedAt, hash: null, status, ext: t.ext, file_id: file.fileId }
    } else if (d.file_id !== file.fileId) setFileId.run(file.fileId, d.id)
    const changed = d.size !== file.size || d.modified_at !== file.modifiedAt
    if (d.status === 'listed') {
      if (changed) setDetails.run(file.size, file.modifiedAt, file.createdAt, d.id)
    } else if (changed || d.status === 'pending') work.push({ folderId, file, existing: d })
  }
  for (const { folderId, found, byPath } of plans) {
    const all = [...found]
    for (let i = 0; i < all.length; i += 1000) {
      await setImmediate()
      if (opts.signal?.aborted) return finish(p, emit)
      if (!hasFolder.get(folderId)) break // removed while scanning
      tx(db, () => all.slice(i, i + 1000).forEach(([key, file]) => catalogue(folderId, file, byPath.get(key))))
    }
  }
  deleted = deleted.filter((d) => !moved.has(d))

  // 3. Read new and changed files.
  p.phase = 'extract'
  p.total = work.length
  const insertChunk = db.prepare('insert into chunks(document_id, ordinal, content, page, heading, source) values (?, ?, ?, ?, ?, ?)')
  const processOne = async (w: (typeof work)[number]) => {
    const { file, existing, folderId } = w
    p.current = file.path
    emit()
    const t = fileKind(file.path)
    let hash: string | null = null
    try {
      if (file.size <= MAX_FILE_BYTES) hash = await hashFile(file.path)
    } catch (e) {
      p.issues.push({ path: file.path, error: (e as NodeJS.ErrnoException).code ?? String(e) })
      p.done++
      return
    }
    // Same content as before: only the timestamp moved.
    if (hash !== null && existing.hash === hash && existing.status !== 'pending') {
      db.prepare('update documents set modified_at = ?, size = ? where id = ?').run(file.modifiedAt, file.size, existing.id)
      p.done++
      return
    }
    if (!hasFolder.get(folderId)) return // removed while this file was being hashed
    // A file that disappeared elsewhere with the same hash was moved or renamed: re-point it.
    const movedIdx = hash === null || existing.status !== 'pending' ? -1 : deleted.findIndex((d) => d.hash === hash)
    if (movedIdx >= 0) {
      const d = deleted.splice(movedIdx, 1)[0]
      tx(db, () => {
        db.prepare('delete from documents where id = ?').run(existing.id) // the row catalogued for the new path
        db.prepare('update documents set path = ?, name = ?, folder_id = ?, modified_at = ?, file_id = ? where id = ?').run(file.path, file.name, folderId, file.modifiedAt, file.fileId, d.id)
      })
      p.done++
      return
    }

    let status = 'indexed'
    let error: string | null = null
    let chunks: ReturnType<typeof chunkSections> = []
    let pageCount: number | null = null
    let meta: string | null = null
    let needsOcr = false
    if (file.size > MAX_FILE_BYTES) {
      status = 'skipped'
      error = 'Larger than 200 MB'
    } else {
      try {
        const r = opts.pool ? await opts.pool.run({ path: file.path, ext: t.ext, family: t.family }) : await extract(file.path, t.ext, t.family)
        chunks = chunkSections(r.sections)
        pageCount = r.pageCount ?? null
        meta = r.meta ? JSON.stringify(r.meta) : null
        needsOcr = !!r.needsOcr
        if (!chunks.length) {
          status = 'skipped'
          error = needsOcr ? 'Waiting for text recognition' : 'No text found'
        }
      } catch (e) {
        // Unreadable or changed since it was hashed says nothing about its contents: keep what is indexed and retry next run.
        if ((await hashFile(file.path).catch(() => null)) !== hash) {
          p.issues.push({ path: file.path, error: (e as Error).message ?? String(e) })
          p.done++
          return
        }
        status = e instanceof SkipFile ? 'skipped' : 'error'
        error = (e as Error).message ?? String(e)
      }
    }
    tx(db, () => {
      const id = existing.id
      const r = db
        .prepare(`update documents set size=?, modified_at=?, created_at=?, indexed_at=?, hash=?, status=?, error=?, chunk_count=?, page_count=?, meta_json=?, needs_ocr=?, ocr_key=null, ocr_error=null where id=?`)
        .run(file.size, file.modifiedAt, file.createdAt, Date.now(), hash, status, error, chunks.length, pageCount, meta, Number(needsOcr), id)
      if (!r.changes) return // its folder was removed while this file was being read
      p.changed = true
      db.prepare('delete from chunks where document_id = ?').run(id)
      db.prepare('delete from ocr_regions where document_id = ?').run(id)
      for (const c of chunks) insertChunk.run(id, c.ordinal, c.content, c.page ?? null, c.heading ?? null, c.source)
    })
    p.done++
  }

  // Extract with bounded concurrency; database writes stay on this thread, one transaction per file.
  const limit = opts.pool?.size ?? 1
  const inflight = new Set<Promise<void>>()
  for (const w of work) {
    if (opts.signal?.aborted) break
    if (inflight.size >= limit) await Promise.race(inflight)
    const run: Promise<void> = processOne(w).finally(() => inflight.delete(run))
    inflight.add(run)
  }
  await Promise.all(inflight)

  // 4. Remove files that are gone (unless we stopped early and never finished the plan).
  if (!opts.signal?.aborted) {
    tx(db, () => {
      for (const d of deleted) db.prepare('delete from documents where id = ?').run(d.id)
      for (const f of scanned) db.prepare('update folders set last_scan_at = ? where id = ?').run(Date.now(), f.id)
    })
    if (deleted.length) {
      p.changed = true
      purgeDeleted(db)
    }
  }

  // 5. Embed chunks that have no vector for the current model.
  if (opts.embedder && !opts.signal?.aborted) await embedPending(db, opts.embedder, p, emit, opts.signal)
  return finish(p, emit)
}

function finish(p: Progress, emit: () => void): Progress {
  p.running = false
  p.phase = 'idle'
  p.current = ''
  emit()
  return p
}

export async function embedPending(db: Db, embedder: Embedder, p: Progress, emit: () => void, signal?: AbortSignal, batch = 32): Promise<void> {
  // Vectors from another model are not comparable: clear them so they are rebuilt.
  db.prepare('update chunks set vector = null, model_id = null where model_id is not null and model_id != ?').run(embedder.id)
  p.phase = 'embed'
  p.done = 0
  p.total = (db.prepare('select count(*) n from chunks where vector is null').get() as { n: number }).n
  const next = db.prepare('select c.id, c.content, c.heading, d.name from chunks c join documents d on d.id = c.document_id where c.vector is null limit ?')
  const save = db.prepare('update chunks set vector = ?, model_id = ? where id = ?')
  while (!signal?.aborted) {
    const rows = next.all(batch) as { id: number; content: string; heading: string | null; name: string }[]
    if (!rows.length) break
    p.current = rows[0].name
    emit()
    // The file name and heading give each passage context it lacks on its own.
    const vecs = await embedder.embed(rows.map((r) => `${r.name}${r.heading ? ` — ${r.heading}` : ''}\n${r.content}`), 'passage')
    tx(db, () => rows.forEach((r, i) => save.run(toBlob(vecs[i]), embedder.id, r.id)))
    p.done += rows.length
    p.changed = true
  }
}
