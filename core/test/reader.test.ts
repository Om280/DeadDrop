import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas } from '@napi-rs/canvas'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Core } from '../src/service.ts'
import type { FileSearchOk } from '../src/types.ts'
import { makePdf } from './corpus.ts'

// Reading a file inside the app, with the real drawing child (no models needed).
describe('reading a file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dd-reader-'))
  const root = join(dir, 'files')
  let core: Core
  const uid = async (name: string) => ((await core.handle('files.search', { query: name })) as FileSearchOk).results.find((f) => f.name === name)!.uid

  beforeAll(async () => {
    mkdirSync(root)
    writeFileSync(join(root, 'book.pdf'), makePdf(['first page', 'second page']))
    writeFileSync(join(root, 'notes.md'), '# Title\r\n\r\n<b>kept as text</b>\r\n')
    writeFileSync(join(root, 'photo.png'), createCanvas(40, 20).toBuffer('image/png'))
    core = new Core(join(dir, 'data'), undefined, { pool: null })
    await core.handle('folders.add', { path: root })
    await vi.waitFor(() => expect(core.indexState().kind).toBe('ready'), { timeout: 20_000 })
  }, 60_000)
  afterAll(async () => {
    await core.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })

  it('lists page sizes and draws each page, refusing pages that do not exist', async () => {
    const id = await uid('book.pdf')
    const { pages } = (await core.handle('files.pages', { uid: id })) as { pages: [number, number][] }
    expect(pages).toHaveLength(2)
    for (const page of [1, 2]) expect(await core.handle('files.page', { uid: id, page, maxSide: 300 })).toMatchObject({ height: 300 })
    await expect(core.handle('files.page', { uid: id, page: 3 })).rejects.toThrow('No such page')
    for (const page of [0, 1.5, '2']) await expect(core.handle('files.page', { uid: id, page })).rejects.toThrow('Invalid parameter')
  }, 60_000)

  it('reads the file again once it has changed', async () => {
    const id = await uid('book.pdf')
    const path = join(root, 'book.pdf')
    writeFileSync(path, makePdf(['a', 'b', 'c']))
    utimesSync(path, new Date(), new Date(Date.now() + 5000))
    expect(((await core.handle('files.pages', { uid: id })) as { pages: unknown[] }).pages).toHaveLength(3)
  }, 60_000)

  it('gives text as written, draws pictures, and refuses what it cannot show or does not know', async () => {
    expect(await core.handle('files.text', { uid: await uid('notes.md') })).toEqual({ text: '# Title\n\n<b>kept as text</b>\n', truncated: false })
    const photo = await uid('photo.png')
    expect(await core.handle('files.page', { uid: photo, maxSide: 2000 })).toMatchObject({ width: 40, height: 20 })
    await expect(core.handle('files.pages', { uid: photo })).rejects.toThrow('no pages')
    await expect(core.handle('files.text', { uid: photo })).rejects.toThrow('cannot be read')
    await expect(core.handle('files.text', { uid: '0'.repeat(32) })).rejects.toThrow('no longer indexed')
    await expect(core.handle('files.text', { path: 'C:\\Windows\\win.ini' })).rejects.toThrow('Invalid parameter')
  }, 60_000)
})
