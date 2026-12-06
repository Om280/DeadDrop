import { mkdirSync, mkdtempSync, renameSync, rmSync, truncateSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openDb, type Db } from '../src/db.ts'
import { MAX_FILE_BYTES } from '../src/files.ts'
import { editDistance, relatedFiles, searchFiles, similarFiles } from '../src/filesearch.ts'
import { addFolder, indexAll, removeFolder } from '../src/indexer.ts'
import { parseQuery } from '../src/query.ts'
import { search, VectorIndex } from '../src/search.ts'
import { Core } from '../src/service.ts'
import type { Embedder, FileFilter, FileResult } from '../src/types.ts'

let dir: string
const open: { close(): unknown }[] = []
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'deaddrop-files-'))
})
afterAll(async () => {
  for (const d of open) await d.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

let n = 0
/** A fresh library holding `files` (path → text), catalogued and read. */
async function library(files: Record<string, string>): Promise<{ db: Db; root: string }> {
  const root = join(dir, `lib${++n}`)
  mkdirSync(root)
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true })
    writeFileSync(join(root, rel), text)
  }
  const db = openDb(join(dir, `lib${n}.db`))
  open.push(db)
  await addFolder(db, root)
  await indexAll(db)
  return { db, root }
}
const row = (db: Db, name: string) => db.prepare('select * from documents where name = ?').get(name) as Record<string, unknown> | undefined
const find = (db: Db, query: string, filters?: FileFilter[], literal?: string[]) => searchFiles(db, { query, filters, literal })
const names = (r: { results: FileResult[] }) => r.results.map((x) => x.name)

describe('file catalogue', () => {
  it('lists unsupported, extensionless and image files without reading them', async () => {
    const { db } = await library({ 'deck.pptx': 'x', 'clip.mp4': 'x', LICENSE: 'x', 'strange.qqq': 'x', 'a.txt': 'hello there', '.env': 'x', 'Thumbs.db': 'x', '~$deck.pptx': 'x', '.git/config.txt': 'x' })
    expect(db.prepare('select name, family, status, hash is null nohash from documents order by name').all()).toEqual([
      { name: 'LICENSE', family: 'other', status: 'listed', nohash: 1 },
      { name: 'a.txt', family: 'text', status: 'indexed', nohash: 0 },
      { name: 'clip.mp4', family: 'video', status: 'listed', nohash: 1 },
      { name: 'deck.pptx', family: 'presentation', status: 'listed', nohash: 1 },
      { name: 'strange.qqq', family: 'other', status: 'listed', nohash: 1 },
    ])
    expect(names(find(db, 'deck'))).toEqual(['deck.pptx'])
    expect(find(db, 'deck').results[0]).toMatchObject({ content: 'listed', reasons: ['name-exact'], confidence: 'strong' })
  })

  it('makes every file findable before any content is read', async () => {
    const { db, root } = await library({ 'seed.txt': 'seed' })
    writeFileSync(join(root, 'fresh-report.txt'), 'body')
    let during: string[] | undefined
    await indexAll(db, { onProgress: (p) => p.phase === 'extract' && (during ??= names(find(db, 'fresh-report'))) })
    expect(during).toEqual(['fresh-report.txt'])
  })

  it('keeps a file over the size limit findable, without hashing it, and drops text it no longer reads', async () => {
    const { db, root } = await library({ 'big.txt': 'smallword at first' })
    const { uid } = row(db, 'big.txt')!
    truncateSync(join(root, 'big.txt'), MAX_FILE_BYTES + 1) // sparse: no real data is written
    await indexAll(db)
    expect(row(db, 'big.txt')).toMatchObject({ uid, status: 'skipped', error: 'Larger than 200 MB', hash: null })
    expect(names(find(db, 'big'))).toEqual(['big.txt'])
    expect(names(find(db, 'smallword'))).toEqual([])
    expect((await indexAll(db)).total).toBe(0)
  }, 20000)

  it('keeps uid, id and text across a rename, a move, a case-only rename and an edit', async () => {
    const { db, root } = await library({ 'a/one.txt': 'alpha text', 'a/two.zip': 'zip', 'b/keep.txt': 'k' })
    const before = { one: row(db, 'one.txt')!, two: row(db, 'two.zip')! }
    renameSync(join(root, 'a/one.txt'), join(root, 'b/uno.txt'))
    renameSync(join(root, 'a/two.zip'), join(root, 'b/dos.zip'))
    expect((await indexAll(db)).total).toBe(0) // nothing re-read
    expect(row(db, 'uno.txt')).toMatchObject({ id: before.one.id, uid: before.one.uid, hash: before.one.hash, path: join(root, 'b/uno.txt') })
    expect(row(db, 'dos.zip')).toMatchObject({ id: before.two.id, uid: before.two.uid })
    renameSync(join(root, 'b/uno.txt'), join(root, 'b/UNO.txt'))
    await indexAll(db)
    expect(row(db, 'UNO.txt')).toMatchObject({ uid: before.one.uid, path: join(root, 'b/UNO.txt') })
    expect(names(find(db, 'uno'))).toEqual(['UNO.txt'])
    writeFileSync(join(root, 'b/UNO.txt'), 'omega text now')
    utimesSync(join(root, 'b/UNO.txt'), new Date(), new Date(Date.now() + 5000))
    await indexAll(db)
    expect(row(db, 'UNO.txt')).toMatchObject({ uid: before.one.uid, id: before.one.id })
    expect(names(find(db, 'omega'))).toEqual(['UNO.txt'])
    expect(db.prepare('select count(*) n from documents').get()).toEqual({ n: 3 })
  })

  it('recognises a move to another volume by content', async () => {
    const { db, root } = await library({ 'a.txt': 'moved content' })
    const before = row(db, 'a.txt')!
    unlinkSync(join(root, 'a.txt')) // a copy and delete: a new file number, as across volumes
    writeFileSync(join(root, 'b.txt'), 'moved content')
    await indexAll(db)
    expect(row(db, 'b.txt')).toMatchObject({ id: before.id, uid: before.uid, status: 'indexed' })
    expect(db.prepare('select count(*) n from documents').get()).toEqual({ n: 1 })
  })

  it('survives its folder being removed while a moved file is being hashed', async () => {
    const { db, root } = await library({ 'a.txt': 'moved content' })
    const other = join(dir, `dest${n}`)
    mkdirSync(other)
    await addFolder(db, other)
    unlinkSync(join(root, 'a.txt'))
    writeFileSync(join(other, 'b.txt'), 'moved content')
    let removed = false
    const p = await indexAll(db, {
      onProgress: (x) => {
        if (x.phase !== 'extract' || removed) return
        removed = true
        removeFolder(db, other)
      },
    })
    expect([removed, p.running]).toEqual([true, false])
    expect(db.prepare('select count(*) n from documents').get()).toEqual({ n: 0 })
  })

  it('does not take a new file for a move when its file number, but not its details, match', async () => {
    const { db, root } = await library({ 'old.zip': 'old' })
    const { uid } = row(db, 'old.zip')!
    unlinkSync(join(root, 'old.zip'))
    writeFileSync(join(root, 'new.zip'), 'different size')
    db.prepare('update documents set file_id = (select file_id from documents)').run()
    await indexAll(db)
    expect(row(db, 'new.zip')!.uid).not.toBe(uid)
    expect(row(db, 'old.zip')).toBeUndefined()
  })

  it('keeps identity when a parent folder absorbs an indexed one', async () => {
    const { db, root } = await library({ 'sub/a.txt': 'text' })
    db.prepare('delete from folders').run()
    await addFolder(db, join(root, 'sub'))
    await indexAll(db)
    const { id, uid } = row(db, 'a.txt')!
    await addFolder(db, root)
    expect((await indexAll(db)).total).toBe(0)
    expect(row(db, 'a.txt')).toMatchObject({ id, uid })
  })

  it('removes deleted files, reconciles only the roots asked for, and reports whether text changed', async () => {
    const { db, root } = await library({ 'a.zip': '1', 'b.txt': 'two' })
    const other = join(dir, `other${n}`)
    mkdirSync(other)
    writeFileSync(join(other, 'c.zip'), '3')
    await addFolder(db, other)
    expect((await indexAll(db)).changed).toBeUndefined() // only a listed file: no passages to rebuild for
    unlinkSync(join(root, 'a.zip'))
    unlinkSync(join(other, 'c.zip'))
    await indexAll(db, { roots: [other] })
    expect(db.prepare('select name from documents order by name').all()).toEqual([{ name: 'a.zip' }, { name: 'b.txt' }])
    expect((await indexAll(db)).changed).toBe(true)
    expect((await indexAll(db)).changed).toBeUndefined()
  })

  it('never catalogues the app data folder', async () => {
    const { db, root } = await library({ 'a.txt': 'x', 'AppData/deaddrop.log': 'x' })
    await indexAll(db, { dataDir: join(root, 'appdata') })
    expect(row(db, 'deaddrop.log')).toBeUndefined()
  })

  it('migrates an existing index: rows keep their ids and gain a uid and a searchable name', async () => {
    const file = join(dir, 'v2.db')
    const { db: source } = await library({ 'old name.txt': 'text' })
    source.exec(`vacuum into '${file.replace(/'/g, "''")}'`)
    const raw = new DatabaseSync(file)
    raw.exec(`drop table visual_vectors; drop index documents_ocr; drop table ocr_regions; alter table documents drop column needs_ocr; alter table documents drop column ocr_key; alter table documents drop column ocr_error;
      drop trigger words_ai; drop trigger words_ad; drop trigger words_au; drop table name_vocab; drop table name_words;
      drop index documents_uid; drop index documents_name; drop index documents_modified; drop index documents_created; drop index documents_family; drop index documents_ext;
      alter table documents drop column uid; alter table documents drop column file_id; delete from schema_migrations where version >= 3;`)
    const id = (raw.prepare('select id from documents').get() as { id: number }).id
    raw.close()
    const db = openDb(file)
    open.push(db)
    expect(row(db, 'old name.txt')).toMatchObject({ id, uid: expect.stringMatching(/^[0-9a-f]{32}$/) })
    const uid = row(db, 'old name.txt')!.uid
    expect((await indexAll(db)).total).toBe(0)
    expect(row(db, 'old name.txt')!.uid).toBe(uid)
    expect(find(db, 'old nmae').results[0].confidence).toBe('weak')
    expect(names(find(db, 'old name'))).toEqual(['old name.txt'])
  })
})

describe('file search', () => {
  let db: Db
  let root: string
  beforeAll(async () => {
    ;({ db, root } = await library({
      'Invoices/invoice 2024.pdf': 'not a real pdf',
      'Invoices/invoice.xlsx': 'x',
      'Invoices/Final_Invoice_March.docx': 'x',
      'Maths/heat-notes.txt': 'The heat equation describes diffusion of temperature over time.',
      'Maths/wave.md': 'Equation heat: these words appear, but never in that order.',
      'Maths/my_plan.py': 'print(1)',
      'Pictures/Screenshot 12.png': 'x',
      'Pictures/cat.jpg': 'x',
      '100%_done.txt': 'Completed work.',
      'architecture.txt': 'Plan of the building.',
    }))
  })

  it('exact name first, then prefix, then substring, each explained', () => {
    const r = find(db, 'invoice').results
    expect(r.map((x) => [x.name, x.reasons[0], x.confidence])).toEqual([
      ['invoice.xlsx', 'name-exact', 'strong'],
      ['invoice 2024.pdf', 'name-prefix', 'strong'],
      ['Final_Invoice_March.docx', 'name', 'strong'],
    ])
    expect(find(db, 'INVOICE.XLSX').results[0].reasons[0]).toBe('name-exact')
    expect(names(find(db, 'nvoic')).length).toBe(3)
    expect(find(db, 'march invoice').results.map((x) => [x.name, x.confidence])[0]).toEqual(['Final_Invoice_March.docx', 'strong'])
    expect(find(db, 'march invoice').results.slice(1).every((x) => x.confidence === 'weak')).toBe(true)
  })

  it('short and special text: two letters, LIKE and FTS wildcards are literal', () => {
    expect(names(find(db, 'ca'))).toContain('cat.jpg')
    expect(names(find(db, '100%_d'))).toEqual(['100%_done.txt'])
    expect(names(find(db, '%_'))).toEqual(['100%_done.txt'])
    for (const q of ['"', '""', "'; drop table documents; --", 'a* OR b', 'NEAR(x y)', '-', '(', '  ', '\u{10ffff}', 'a "unclosed']) expect(() => find(db, q)).not.toThrow()
    expect(row(db, 'cat.jpg')).toBeDefined()
  })

  it('misspelt names are found as weaker matches and say what they resemble', () => {
    for (const q of ['inovice', 'invoce', 'invoicee']) {
      const r = find(db, q).results
      expect(r.length, q).toBe(3)
      expect(r[0]).toMatchObject({ reasons: ['name-fuzzy'], confidence: 'weak', resembles: 'invoice' })
    }
    expect(find(db, 'archetecture').results[0]).toMatchObject({ name: 'architecture.txt', reasons: ['name-fuzzy'] })
    expect(find(db, 'zzzqqq').results).toEqual([])
  })

  it('text inside: all words strong, some words weak, with a snippet', () => {
    const r = find(db, 'diffusion temperature').results
    expect(r[0]).toMatchObject({ name: 'heat-notes.txt', reasons: ['content'], confidence: 'strong' })
    expect(r[0].snippet!.text).toContain('diffusion')
    expect(r[0].snippet!.highlights.length).toBeGreaterThan(0)
    const some = find(db, 'diffusion nonexistentword').results
    expect(some[0]).toMatchObject({ name: 'heat-notes.txt', reasons: ['content-some'], confidence: 'weak' })
  })

  it('a quoted phrase means those words in that order, as written', () => {
    expect(find(db, '"heat equation"').results).toMatchObject([{ name: 'heat-notes.txt', reasons: ['phrase'] }])
    expect(names(find(db, '"equation heat"'))).toEqual(['wave.md'])
    expect(names(find(db, '"equations heat"'))).toEqual([]) // the index stems words; a phrase must not
    expect(names(find(db, '"invoice 2024"'))).toEqual(['invoice 2024.pdf']) // in the name counts too
    expect(names(find(db, '"heat equation" diffusion'))).toEqual(['heat-notes.txt'])
    expect(names(find(db, '"heat equation" zebra'))).toEqual(['heat-notes.txt'])
    expect(names(find(db, '"no such phrase" diffusion'))).toEqual([])
  })

  it('a word in the folder name and a word in the file name', () => {
    expect(find(db, 'maths wave').results[0]).toMatchObject({ name: 'wave.md', reasons: expect.arrayContaining(['path']), confidence: 'strong' })
  })

  it('filters by type, extension, folder path, folder name and date', () => {
    expect(names(find(db, '', [{ kind: 'type', value: 'image' }])).sort()).toEqual(['Screenshot 12.png', 'cat.jpg'])
    expect(names(find(db, '', [{ kind: 'ext', value: 'XLSX' }]))).toEqual(['invoice.xlsx'])
    // several types: any of them; `limit` says how many come back, and whether more exist
    expect(names(find(db, '', [{ kind: 'type', value: 'image' }, { kind: 'type', value: 'code' }])).sort()).toEqual(['Screenshot 12.png', 'cat.jpg', 'my_plan.py'])
    const two = searchFiles(db, { query: '', filters: [{ kind: 'type', value: 'image' }, { kind: 'type', value: 'code' }], limit: 2 })
    expect(two.results).toHaveLength(2)
    expect(two.truncated).toBe(true)
    expect(names(find(db, '', [{ kind: 'folder', value: join(root, 'Maths') }])).sort()).toEqual(['heat-notes.txt', 'my_plan.py', 'wave.md'])
    expect(names(find(db, '', [{ kind: 'folder', value: join(root, 'Math') }]))).toEqual([]) // not a path prefix
    expect(names(find(db, 'code files in maths folder'))).toEqual(['my_plan.py'])
    expect(names(find(db, 'code files in Maths'))).toEqual(['my_plan.py'])
    expect(names(find(db, 'images modified today')).length).toBe(2)
    expect(names(find(db, 'images from last year'))).toEqual([])
    expect(names(find(db, '', [{ kind: 'date', before: 1 }]))).toEqual([])
    expect(names(find(db, 'screenshots'))).toEqual(['Screenshot 12.png'])
  })

  it('a filter the user sets replaces the parsed one; a dismissed one is searched as text', () => {
    const r = find(db, 'invoice pdf files', [{ kind: 'type', value: 'data' }])
    expect(r.filters).toEqual([{ kind: 'type', value: 'data' }])
    expect(names(r)).toEqual(['invoice.xlsx'])
    const d = find(db, 'wave pdf files', undefined, ['pdf files'])
    expect(d.filters).toEqual([])
    expect(d.text).toBe('wave pdf files')
  })

  it('no query lists recent files; results are capped and say so', async () => {
    expect(names(find(db, '')).length).toBe(10)
    expect(find(db, '').truncated).toBe(false)
    const many = await library(Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`item ${i}.zip`, 'x'])))
    for (const q of ['', 'item']) {
      const r = find(many.db, q)
      expect([r.results.length, r.truncated]).toEqual([100, true])
    }
  })

  it('exact names stay an index lookup', () => {
    const plan = db.prepare("explain query plan select * from documents d indexed by documents_name where d.name >= ? collate nocase and d.name < ? collate nocase").all('a', 'b')
    expect(JSON.stringify(plan)).toMatch(/SEARCH d USING INDEX documents_name/)
  })

  it('Research keeps its own scope: files with no readable text do not enter it', async () => {
    const r = await search(db, 'invoice.xlsx', { record: false })
    expect(r.results.map((x) => x.name)).not.toContain('invoice.xlsx')
    expect((await search(db, 'heat-notes', { record: false })).results[0].name).toBe('heat-notes.txt')
    expect((await search(db, 'HEAT-NOTES.TXT', { record: false })).results[0].retrievers.filename).toBe(true)
  })

  it('counts edits, including swapped neighbours', () => {
    expect([editDistance('invoice', 'inovice', 2), editDistance('abc', 'abd', 1), editDistance('abc', 'xyz', 1), editDistance('', 'ab', 2)]).toEqual([1, 1, 2, 2])
  })
})

describe('no model needed', () => {
  it('an image-only library answers by name while the model is busy, and Research still says it has nothing to read', async () => {
    const root = join(dir, 'images')
    mkdirSync(root)
    writeFileSync(join(root, 'holiday.png'), 'x')
    const embed = vi.fn(() => new Promise<Float32Array[]>(() => {})) // a model that never answers
    const core = new Core(join(dir, 'core'), { id: 'stuck', dims: 2, strongCosine: 0.5, floor: 0.1, embed }, { pool: null })
    open.push(core)
    await core.handle('folders.add', { path: root })
    await vi.waitFor(() => expect(core.indexState().kind).toBe('ready'))
    const r = (await core.handle('files.search', { query: 'holiday' })) as { results: FileResult[] }
    expect(r.results.map((x) => x.name)).toEqual(['holiday.png'])
    expect(embed).not.toHaveBeenCalled()
    expect(await core.handle('search', { query: 'holiday' })).toEqual({ status: 'unavailable', reason: 'no_index' })
    expect(core.db.prepare('select count(*) n from search_history').get()).toEqual({ n: 0 })
  })

  it('rejects malformed parameters', async () => {
    const core = open.at(-1) as Core
    for (const p of [{}, { query: 5 }, { query: 'a', filters: 'x' }, { query: 'a', filters: [{ kind: 'nope' }] }, { query: 'a', filters: [{ kind: 'type', value: 'virus' }] }, { query: 'a', filters: [{ kind: 'date', after: NaN }] }, { query: 'a', literal: [1] }, { query: 'a\0' }, { query: 'a', limit: 'x' }])
      await expect(core.handle('files.search', p), JSON.stringify(p)).rejects.toThrow(/Invalid parameter/)
  })

  it('related files come from meaning only, above the model floor, inside the filters', async () => {
    const { db } = await library({ 'a.txt': 'kittens', 'b.txt': 'engines', 'c.md': 'kittens' })
    const embedder: Embedder = {
      id: 't', dims: 2, strongCosine: 0.9, floor: 0.5,
      embed: async (texts) => texts.map((t) => (/engine/.test(t) ? Float32Array.of(0, 1) : Float32Array.of(1, 0))),
    }
    await indexAll(db, { embedder })
    const related = (query: string, filters?: FileFilter[]) => relatedFiles(db, { query, filters }, embedder, new VectorIndex())
    expect((await related('felines')).map((r) => [r.name, r.reasons])).toEqual([['a.txt', ['semantic']], ['c.md', ['semantic']]])
    expect((await related('felines', [{ kind: 'ext', value: 'md' }])).map((r) => r.name)).toEqual(['c.md'])
    expect(await related('"felines"')).toEqual([])
    expect(await related('')).toEqual([])
    expect(await relatedFiles(db, { query: 'felines' }, null, new VectorIndex())).toEqual([])
  })
})

describe('similar files', () => {
  const embedder: Embedder = {
    id: 't', dims: 3, strongCosine: 0.9, floor: 0.5,
    embed: async (texts) => texts.map((t) => (/engine/.test(t) ? Float32Array.of(0, 1, 0) : /kitten/.test(t) ? Float32Array.of(1, 0, 0) : Float32Array.of(0.6, 0, 0.8))),
  }
  const long = (s: string) => `${s} `.repeat(12)

  it('finds them by uid with passages to compare, and leaves out what is far behind the best', async () => {
    const { db } = await library({ 'a.md': `# Pets\n${long('kittens')}`, 'b.md': `# Cats\n${long('kitten care')}`, 'c.md': long('engines'), 'd.md': long('something else'), 'e.zip': 'x' })
    await indexAll(db, { embedder })
    const uid = (name: string) => row(db, name)!.uid as string
    const r = await similarFiles(db, [uid('a.md')], embedder)
    expect(r.results.map((x) => x.file.name)).toEqual(['b.md']) // d.md is above the floor (0.6) but far from the best
    expect(r.results[0].file).toMatchObject({ uid: uid('b.md'), reasons: ['semantic'], confidence: 'strong' })
    expect(r.results[0].pairs[0]).toMatchObject({ source: { heading: 'Pets' }, target: { heading: 'Cats' } })
    expect(r.results[0].pairs[0].target.text).toContain('kitten care')
    expect(await similarFiles(db, [uid('e.zip')], embedder)).toEqual({ results: [], reason: 'no-text' })
    expect(await similarFiles(db, [uid('a.md')], null)).toEqual({ results: [], reason: 'no-model' })
  })

  it('runs through the service: the newest request cancels the one before, and parameters are checked', async () => {
    const core = new Core(join(dir, 'similar-core'), embedder, { pool: null })
    open.push(core)
    const root = join(dir, 'similar-root')
    mkdirSync(root)
    for (let i = 0; i < 600; i++) writeFileSync(join(root, `${i}.txt`), long('kittens'))
    await core.handle('folders.add', { path: root })
    await vi.waitFor(() => expect(core.indexState().kind).toBe('ready'), 20000)
    const { uid } = core.db.prepare('select uid from documents limit 1').get() as { uid: string }
    const first = core.handle('files.similar', { uids: [uid] }).then(() => 'done', () => 'cancelled')
    const second = (await core.handle('files.similar', { uids: [uid] })) as { results: unknown[] }
    expect(await first).toBe('cancelled')
    expect(second.results).toHaveLength(10)
    for (const uids of [undefined, [], 'x', ['nope'], [5], Array(49).fill(uid)]) await expect(core.handle('files.similar', { uids })).rejects.toThrow(/Invalid parameter/)
  }, 30000)
})

describe('watching through the service', () => {
  it('finds new files on its own, forgets deleted ones, ignores its own writes, and stays stopped when told', async () => {
    const root = join(dir, 'watched')
    mkdirSync(root)
    writeFileSync(join(root, 'first.zip'), 'x')
    const core = new Core(join(root, 'data'), undefined, { pool: null }) // its data folder is inside the watched one
    open.push(core)
    core.watchFolders()
    await core.handle('folders.add', { path: root })
    const found = async (q: string) => ((await core.handle('files.search', { query: q })) as { results: FileResult[] }).results.map((r) => r.name)
    const scannedAt = () => core.status().folders[0].lastScanAt
    await vi.waitFor(() => expect(core.indexState().kind).toBe('ready'))
    await new Promise((r) => setTimeout(r, 2500)) // let the first run's own events settle
    const quiet = scannedAt()
    await new Promise((r) => setTimeout(r, 2500))
    expect(scannedAt()).toBe(quiet) // writing the index did not trigger another run

    writeFileSync(join(root, 'second.zip'), 'x')
    await vi.waitFor(async () => expect(await found('second')).toEqual(['second.zip']), 8000)
    unlinkSync(join(root, 'second.zip'))
    await vi.waitFor(async () => expect(await found('second')).toEqual([]), 8000)

    core.cancelIndex()
    writeFileSync(join(root, 'third.zip'), 'x')
    await new Promise((r) => setTimeout(r, 2000))
    expect(await found('third')).toEqual([])
    core.startIndex()
    await vi.waitFor(async () => expect(await found('third')).toEqual(['third.zip']))
    expect(await found('deaddrop')).toEqual([])
  }, 30000)
})

describe('query parsing', () => {
  const now = new Date(2026, 10, 29, 15) // Sunday 29 November 2026
  const at = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime()
  const parse = (q: string, literal?: string[]) => parseQuery(q, { now, literal, folderExists: (f) => ['maths', 'semester 3'].includes(f.toLowerCase()) })
  const brief = (q: string) => {
    const p = parse(q)
    return [p.text, ...p.filters.map((f) => (f.kind === 'date' ? `${f.field ?? ''}${f.after ?? ''}-${f.before ?? ''}` : `${f.kind}:${f.value}`))]
  }
  it.each([
    ['PDFs from last month', ['', `${at(2026, 10, 1)}-${at(2026, 11, 1)}`, 'type:pdf']],
    ['Images modified this week', ['', `${at(2026, 11, 23)}-`, 'type:image']],
    ['Code files in Semester 3 folder', ['', 'folder:Semester 3', 'type:code']],
    ['python files in maths', ['', 'folder:maths', 'ext:py']],
    ['Presentations about a project', ['project', 'type:presentation']],
    ['Screenshots containing an error', ['screenshot containing an error', 'type:image']],
    ['budget spreadsheets from 2024', ['budget', `${at(2024, 1, 1)}-${at(2025, 1, 1)}`, 'type:data']],
    ['notes created yesterday', ['notes', `created${at(2026, 11, 28)}-${at(2026, 11, 29)}`]],
    ['report last 7 days', ['report', `${at(2026, 11, 22)}-`]],
    ['report since last week', ['report', `${at(2026, 11, 16)}-`]],
    ['report before 2024-03-01', ['report', `-${at(2024, 3, 1)}`]],
    ['report after 2024-03-01', ['report', `${at(2024, 3, 2)}-`]],
    ['report from March 2025', ['report', `${at(2025, 3, 1)}-${at(2025, 4, 1)}`]],
    ['report from december', ['report', `${at(2025, 12, 1)}-${at(2026, 1, 1)}`]],
    ['.csv files', ['', 'ext:csv']],
    ['show me my photos', ['', 'type:image']],
  ])('%s', (q, expected) => expect(brief(q)).toEqual(expected))

  it.each(['lecture on images', 'how images are compressed', 'tax 2024', 'today show transcript', 'notes in history folder', 'marching band', 'my files', 'pdf', 'report from 2024-02-31', 'phone numbers and 5 files'])(
    'leaves "%s" as text',
    (q) => expect(parse(q)).toEqual({ text: q, phrases: [], filters: [] }),
  )

  it('keeps quoted wording whole and out of the filters', () => {
    expect(parse('"images from last month" notes')).toEqual({ text: 'notes', phrases: ['images from last month'], filters: [] })
    expect(parse('in "semester 3" notes')).toMatchObject({ text: 'notes', phrases: [], filters: [{ kind: 'folder', value: 'semester 3' }] })
  })

  it('records the wording of each filter, and leaves dismissed wording as text', () => {
    expect(parse('PDFs from last month').filters.map((f) => f.source)).toEqual(['from last month', 'PDFs'])
    expect(parse('PDFs from last month', ['from last month'])).toMatchObject({ text: 'last month', filters: [{ kind: 'type', value: 'pdf' }] })
  })
})
