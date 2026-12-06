// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileFilter, FileResult, FileSearchParams, FileSearchResponse } from '../../backend/types'

const b = vi.hoisted(() => ({
  desktop: true,
  openCheck: { ok: true } as { ok: true } | { ok: false; reason: string },
  searchFiles: vi.fn(),
  searchFilesByMeaning: vi.fn(),
  findDropped: vi.fn(),
  cancelDropped: vi.fn(async () => {}),
  pickFiles: vi.fn(async (): Promise<string[]> => []),
  drops: [] as ((e: { type: string; paths?: string[] }) => void)[],
  findSimilarFiles: vi.fn(),
  findPictures: vi.fn(),
  findLookalikes: vi.fn(),
  thumbnail: vi.fn(),
  sourcePreview: vi.fn(),
  readerLayout: vi.fn(async () => ({ pages: [[595, 842], [595, 842], [595, 842]] as [number, number][] })),
  readerPage: vi.fn(async () => ({ data: 'x', width: 10, height: 14, scale: 1 })),
  readerText: vi.fn(async () => ({ text: '<b>not markup</b>', truncated: true })),
  search: vi.fn(),
  openFile: vi.fn(async () => {}),
  revealInFolder: vi.fn(async () => {}),
}))
vi.mock('../../backend', () => ({
  get isDesktop() {
    return b.desktop
  },
  checkOpen: () => b.openCheck,
  searchFiles: b.searchFiles,
  searchFilesByMeaning: b.searchFilesByMeaning,
  findDropped: b.findDropped,
  cancelDropped: b.cancelDropped,
  pickFiles: b.pickFiles,
  watchFileDrops: (on: (e: { type: string; paths?: string[] }) => void) => {
    b.drops.push(on)
    return () => b.drops.splice(b.drops.indexOf(on), 1)
  },
  findSimilarFiles: b.findSimilarFiles,
  findPictures: b.findPictures,
  findLookalikes: b.findLookalikes,
  thumbnail: b.thumbnail,
  findRegions: async () => [],
  sourcePreview: b.sourcePreview,
  readerLayout: b.readerLayout,
  readerPage: b.readerPage,
  readerText: b.readerText,
  search: b.search,
  answer: async () => ({ status: 'unavailable', reason: 'browser' }),
  openFile: b.openFile,
  revealInFolder: b.revealInFolder,
  getBackendInfo: async () => null,
  call: async (method: string) => (method === 'status' ? { folders: [{ path: 'C:\\docs', files: 3, lastScanAt: 1 }, { path: 'D:\\work', files: 1, lastScanAt: 1 }] } : []),
}))
const { FilesSearch } = await import('./FilesSearch')
const { SearchWorkspace } = await import('../search/SearchWorkspace')
const { modeStore } = await import('./mode')
const { refreshStatus } = await import('../library/folders')
const { filterLabel, reasonLine, relativeDir } = await import('./fileSearch')

const file = (name: string, o: Partial<FileResult> = {}): FileResult => ({
  documentId: name,
  uid: name,
  path: `C:\\docs\\${name}`,
  name,
  ext: 'pdf',
  family: 'pdf',
  sizeBytes: 2048,
  modifiedAt: Date.now(),
  createdAt: null,
  content: 'indexed',
  reasons: ['name'],
  confidence: 'strong',
  ...o,
})
const ok = (results: FileResult[], filters: FileFilter[] = [], text = ''): FileSearchResponse => ({ status: 'ok', filters, text, results, truncated: false, tookMs: 3 })
const lastCall = () => b.searchFiles.mock.calls.at(-1)![0] as FileSearchParams
const typeInto = (v: string) => fireEvent.change(screen.getByLabelText('Search your files'), { target: { value: v } })

function Controlled() {
  const [input, setInput] = useState('')
  return <FilesSearch input={input} setInput={setInput} />
}

beforeEach(async () => {
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia
  b.desktop = true
  b.openCheck = { ok: true }
  b.searchFiles.mockReset().mockImplementation(async () => ok([]))
  b.searchFilesByMeaning.mockReset().mockResolvedValue([])
  b.search.mockReset().mockResolvedValue({ status: 'ok', results: [], tookMs: 1 })
  b.findSimilarFiles.mockReset()
  b.findPictures.mockReset().mockResolvedValue([])
  b.findLookalikes.mockReset()
  b.thumbnail.mockReset().mockResolvedValue({ data: 'AAAA', width: 120, height: 80, scale: 0.1 })
  b.sourcePreview.mockReset().mockRejectedValue(new Error('none'))
  b.openFile.mockClear()
  b.revealInFolder.mockClear()
  modeStore.set('files')
  await refreshStatus()
})
afterEach(cleanup)

describe('Files mode', () => {
  it('searches live while typing and shows results with a plain reason', async () => {
    b.searchFiles.mockImplementation(async (p: FileSearchParams) => ok(p.query ? [file('invoice.pdf', { reasons: ['name-prefix'] })] : []))
    render(<Controlled />)
    typeInto('inv')
    expect(await screen.findByText('invoice.pdf')).toBeTruthy()
    expect(lastCall().query).toBe('inv')
    expect(screen.getByText('Name starts with your words')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('One file')
  })

  it('ignores a stale response that arrives late', async () => {
    let late!: (r: FileSearchResponse) => void
    b.searchFiles.mockImplementation((p: FileSearchParams) => (p.query === 'a' ? new Promise<FileSearchResponse>((r) => (late = r)) : Promise.resolve(ok(p.query ? [file('ab-file.pdf')] : []))))
    render(<Controlled />)
    typeInto('a')
    await waitFor(() => expect(late).toBeTypeOf('function'))
    typeInto('ab')
    await screen.findByText('ab-file.pdf')
    await act(async () => late(ok([file('a-file.pdf')])))
    expect(screen.queryByText('a-file.pdf')).toBeNull()
    expect(screen.getByText('ab-file.pdf')).toBeTruthy()
  })

  it('removing a parsed token resends its wording as literal text', async () => {
    const parsed: FileFilter = { kind: 'date', after: 1_700_000_000_000, source: 'last month' }
    b.searchFiles.mockImplementation(async (p: FileSearchParams) => ok([file('report.pdf')], p.literal?.includes('last month') ? [] : [parsed]))
    render(<Controlled />)
    typeInto('report last month')
    fireEvent.click(await screen.findByRole('button', { name: 'Remove filter Modified: last month' }))
    await waitFor(() => expect(lastCall().literal).toEqual(['last month']))
    await waitFor(() => expect(screen.queryByText('Modified: last month')).toBeNull())
  })

  it('a manual filter overrides a parsed one of the same kind', async () => {
    b.searchFiles.mockImplementation(async () => ok([file('a.pdf')], [{ kind: 'type', value: 'pdf', source: 'pdf' }]))
    render(<Controlled />)
    typeInto('a pdf')
    await screen.findByText('Type: PDF')
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'image' } })
    await waitFor(() => expect(lastCall().filters).toEqual([{ kind: 'type', value: 'image' }]))
    const tokens = within(screen.getByRole('list', { name: 'Active filters' })).getAllByRole('listitem')
    expect(tokens.map((t) => t.textContent)).toEqual(['Type: Image'])
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter Type: Image' }))
    await waitFor(() => expect(lastCall().filters).toEqual([]))
  })

  it('derives the select from the active token; Any removes it as literal text', async () => {
    b.searchFiles.mockImplementation(async (p: FileSearchParams) => ok([file('a.pdf')], p.literal?.includes('pdf') ? [] : [{ kind: 'type', value: 'pdf', source: 'pdf' }]))
    render(<Controlled />)
    typeInto('a pdf')
    await screen.findByText('Type: PDF')
    expect((screen.getByLabelText('Type') as HTMLSelectElement).value).toBe('pdf')
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: '' } })
    await waitFor(() => expect(lastCall().literal).toEqual(['pdf']))
    await waitFor(() => expect(screen.queryByText('Type: PDF')).toBeNull())
  })

  it('offers a temporary date option for a parsed date', async () => {
    b.searchFiles.mockImplementation(async () => ok([file('a.pdf')], [{ kind: 'date', after: 1, source: 'last month' }]))
    render(<Controlled />)
    typeInto('a last month')
    await screen.findByText('Modified: last month')
    const date = screen.getByLabelText('Date') as HTMLSelectElement
    expect(date.selectedOptions[0].textContent).toBe('last month')
  })

  it('moves focus to the neighbouring token when one is removed, else the field', async () => {
    b.searchFiles.mockImplementation(async () => ok([file('a.pdf')], [{ kind: 'ext', value: 'py', source: '.py' }, { kind: 'type', value: 'code', source: 'code' }]))
    render(<Controlled />)
    typeInto('a .py code')
    fireEvent.click(await screen.findByRole('button', { name: 'Remove filter .py' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove filter Type: Source code' })))
    fireEvent.click(document.activeElement!)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Search your files')))
  })

  it('scrolls the active option into view', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    b.searchFiles.mockImplementation(async () => ok([file('one.pdf'), file('two.pdf')]))
    render(<Controlled />)
    typeInto('o')
    await screen.findByText('one.pdf')
    fireEvent.keyDown(screen.getByLabelText('Search your files'), { key: 'ArrowDown' })
    await waitFor(() => expect(scroll).toHaveBeenCalledWith({ block: 'nearest' }))
  })

  it('announces an empty result in the single status region', async () => {
    render(<Controlled />)
    typeInto('zzz')
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('No files found'))
  })

  it('lists strong matches first, then a Weaker matches heading', async () => {
    b.searchFiles.mockImplementation(async () => ok([file('weak.pdf', { confidence: 'weak' }), file('strong.pdf')]))
    render(<Controlled />)
    typeInto('x')
    await screen.findByText('strong.pdf')
    const text = screen.getByRole('listbox').textContent!
    expect(text.indexOf('strong.pdf')).toBeLessThan(text.indexOf('Weaker matches'))
    expect(text.indexOf('Weaker matches')).toBeLessThan(text.indexOf('weak.pdf'))
    expect(within(screen.getByRole('group', { name: 'Weaker matches' })).getByText('weak.pdf')).toBeTruthy()
  })

  it('appends meaning matches later without delaying the fast results', async () => {
    let resolveMeaning!: (r: FileResult[]) => void
    b.searchFiles.mockImplementation(async (p: FileSearchParams) => ok([file('fast.pdf')], [], p.query))
    b.searchFilesByMeaning.mockImplementation(() => new Promise<FileResult[]>((r) => (resolveMeaning = r)))
    render(<Controlled />)
    typeInto('budget')
    await screen.findByText('fast.pdf')
    expect(screen.queryByText('Also likely')).toBeNull()
    await waitFor(() => expect(resolveMeaning).toBeTypeOf('function'), { timeout: 2000 })
    expect(screen.getByText('fast.pdf')).toBeTruthy()
    await act(async () => resolveMeaning([file('fast.pdf'), file('cousin.pdf', { reasons: ['semantic'], confidence: 'weak' })]))
    expect(await screen.findByText('Also likely')).toBeTruthy()
    expect(screen.getByText('cousin.pdf')).toBeTruthy()
    expect(screen.getAllByText('fast.pdf')).toHaveLength(1)
    expect(screen.getByText('Similar in meaning')).toBeTruthy() // the list mixes kinds, so the row says which
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status').textContent).toBe('One file · One also likely')
  })

  it('lists files found only by meaning instead of saying nothing matches', async () => {
    b.searchFiles.mockImplementation(async (p: FileSearchParams) => ok([], [], p.query))
    let resolveMeaning!: (r: FileResult[]) => void
    b.searchFilesByMeaning.mockImplementation(() => new Promise<FileResult[]>((r) => (resolveMeaning = r)))
    render(<Controlled />)
    typeInto('semiconductor physics')
    expect(await screen.findByText('Looking for related files…')).toBeTruthy()
    expect(screen.queryByText(/No files match/)).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('')
    await waitFor(() => expect(resolveMeaning).toBeTypeOf('function'), { timeout: 2000 })
    await act(async () => resolveMeaning([file('pn-junction.md', { reasons: ['semantic'] })]))
    expect(within(screen.getByRole('group', { name: 'Also likely' })).getByText('pn-junction.md')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('No exact matches · One also likely')
  })

  it('says nothing matches once the meaning search finds nothing too', async () => {
    b.searchFiles.mockImplementation(async (p: FileSearchParams) => ok([], [], p.query))
    render(<Controlled />)
    typeInto('zzz')
    expect(await screen.findByText('No files match “zzz”', undefined, { timeout: 2000 })).toBeTruthy()
    expect(screen.getByText('Try fewer or different words.')).toBeTruthy()
  })

  it('does not wait for meaning on an empty or filters-only query', async () => {
    b.searchFiles.mockImplementation(async () => ok([], [{ kind: 'type', value: 'pdf', source: 'pdf' }]))
    render(<Controlled />)
    typeInto('pdf')
    expect(await screen.findByText('No files match “pdf”', undefined, { timeout: 300 })).toBeTruthy()
    expect(b.searchFilesByMeaning).not.toHaveBeenCalled()
  })

  it('keeps listed files up while a later query waits for the meaning search', async () => {
    b.searchFiles.mockImplementation(async (p: FileSearchParams) => ok(p.query === 'a' ? [file('a.pdf')] : [], [], p.query))
    render(<Controlled />)
    typeInto('a')
    await screen.findByText('a.pdf')
    let resolveMeaning!: (r: FileResult[]) => void
    b.searchFilesByMeaning.mockImplementation((p: FileSearchParams) => new Promise<FileResult[]>((r) => (p.query === 'ab' ? (resolveMeaning = r) : r([]))))
    typeInto('ab')
    await waitFor(() => expect(resolveMeaning).toBeTypeOf('function'), { timeout: 2000 })
    expect(screen.getByText('a.pdf')).toBeTruthy()
    expect(screen.queryByText('Looking for related files…')).toBeNull()
    fireEvent.keyDown(screen.getByLabelText('Search your files'), { key: 'Enter' }) // the list answers “a”, not “ab”
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(await screen.findByText('Looking for related files…', undefined, { timeout: 2000 })).toBeTruthy() // slow: stop showing the old answer
    await act(async () => resolveMeaning([]))
    expect(screen.getByText('No files match “ab”')).toBeTruthy()
  })

  it('Enter in the field goes to the first file; Clear search empties it and keeps focus', async () => {
    b.searchFiles.mockImplementation(async () => ok([file('one.pdf'), file('two.pdf')]))
    render(<Controlled />)
    expect(screen.getByText('Ctrl K')).toBeTruthy()
    typeInto('o')
    await screen.findByText('one.pdf')
    const field = screen.getByLabelText('Search your files') as HTMLInputElement
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(document.activeElement).toBe(screen.getByRole('listbox'))
    expect(screen.getByRole('complementary', { name: 'Details of one.pdf' })).toBeTruthy()
    expect(b.openFile).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(field.value).toBe('')
    expect(document.activeElement).toBe(field)
  })

  it('keeps the detail panel mounted while the selection moves', async () => {
    b.searchFiles.mockImplementation(async () => ok([file('one.pdf'), file('two.pdf', { reasons: [] })]))
    render(<Controlled />)
    typeInto('o')
    fireEvent.click(await screen.findByRole('option', { name: /one\.pdf/ }))
    const panel = screen.getByRole('complementary')
    expect(within(panel).getByText('Why it matched')).toBeTruthy()
    fireEvent.click(screen.getByRole('option', { name: /two\.pdf/ }))
    expect(screen.getByRole('complementary', { name: 'Details of two.pdf' })).toBe(panel)
    expect(within(panel).queryByText('Why it matched')).toBeNull()
  })

  it('shows Open disabled with the reason when the file cannot be opened', async () => {
    b.openCheck = { ok: false, reason: 'Files of this type are not opened from here' }
    b.searchFiles.mockImplementation(async () => ok([file('run.exe', { ext: 'exe', family: 'other' })]))
    render(<Controlled />)
    typeInto('run')
    fireEvent.click(await screen.findByRole('option', { name: /run\.exe/ }))
    const open = screen.getByRole('button', { name: 'Open' }) as HTMLButtonElement
    expect(open.disabled).toBe(true)
    expect(screen.getByText('Files of this type are not opened from here').textContent).toBe('Files of this type are not opened from here')
    expect(open.getAttribute('aria-describedby')).toBeTruthy()
  })

  it('moves the selection with the keyboard, opens, reveals and copies', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    b.searchFiles.mockImplementation(async () => ok([file('one.pdf'), file('two.pdf'), file('three.pdf')]))
    render(<Controlled />)
    typeInto('o')
    await screen.findByText('one.pdf')
    const field = screen.getByLabelText('Search your files')
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    const list = screen.getByRole('listbox')
    expect(document.activeElement).toBe(list)
    const selectedName = () => within(list).getAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true')?.textContent ?? ''
    expect(selectedName()).toContain('one.pdf')
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(selectedName()).toContain('two.pdf')
    fireEvent.keyDown(list, { key: 'End' })
    expect(selectedName()).toContain('three.pdf')
    fireEvent.keyDown(list, { key: 'Home' })
    expect(selectedName()).toContain('one.pdf')
    fireEvent.keyDown(list, { key: 'Enter' })
    await waitFor(() => expect(b.openFile).toHaveBeenCalledWith('C:\\docs\\one.pdf'))
    fireEvent.keyDown(list, { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(b.revealInFolder).toHaveBeenCalledWith('C:\\docs\\one.pdf'))
    fireEvent.keyDown(list, { key: 'c', ctrlKey: true })
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('C:\\docs\\one.pdf'))
    fireEvent.click(screen.getByRole('button', { name: 'Copy path' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2))
    fireEvent.keyDown(list, { key: 'Escape' })
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(document.activeElement).toBe(field)
  })

  it('says images are searched by name only when nothing is found for an image filter', async () => {
    b.searchFiles.mockImplementation(async () => ok([], [{ kind: 'type', value: 'image' }]))
    render(<Controlled />)
    typeInto('receipt')
    expect(await screen.findByText(/searched by name only/)).toBeTruthy()
  })
})

describe('rows', () => {
  it('offers pointer actions on the row in hand, outside the tab order and the accessible tree', async () => {
    b.searchFiles.mockImplementation(async () => ok([file('one.pdf'), file('two.pdf')]))
    render(<Controlled />)
    typeInto('o')
    const row = await screen.findByRole('option', { name: /two\.pdf/ })
    expect(row.querySelector('button')).toBeNull()
    fireEvent.pointerEnter(row)
    const acts = [...row.querySelectorAll('button')]
    expect(acts.map((a) => a.title)).toEqual(['Open (Enter)', 'Show in Explorer (Ctrl Enter)', 'Copy path (Ctrl C)'])
    expect(acts.every((a) => a.tabIndex === -1 && a.closest('[aria-hidden="true"]'))).toBe(true)
    expect(row.textContent).not.toContain('Open')
    expect(fireEvent.mouseDown(acts[0])).toBe(false) // focus stays where it was
    fireEvent.click(acts[0])
    await waitFor(() => expect(b.openFile).toHaveBeenCalledWith('C:\\docs\\two.pdf'))
    expect(row.getAttribute('aria-selected')).toBe('false')
    fireEvent.pointerLeave(row)
    expect(row.querySelector('button')).toBeNull()
  })

  it('applies the open policy to the row action', async () => {
    b.openCheck = { ok: false, reason: 'Files of this type are not opened from here' }
    b.searchFiles.mockImplementation(async () => ok([file('run.exe')]))
    render(<Controlled />)
    typeInto('run')
    const row = await screen.findByRole('option', { name: /run\.exe/ })
    fireEvent.pointerEnter(row)
    const open = row.querySelector('button')!
    expect(open.disabled).toBe(true)
    expect(open.title).toBe('Files of this type are not opened from here')
  })

  it('marks the searched words in a name and shows every date', async () => {
    b.searchFiles.mockImplementation(async (p: FileSearchParams) => ok([file('budget.pdf'), file('budget-2.pdf')], [], p.query))
    render(<Controlled />)
    const second = await screen.findByRole('option', { name: /budget-2/ })
    expect(second.querySelector('.fs-meta span')!.textContent).toBeTruthy()
    typeInto('budg')
    await waitFor(() => expect(screen.getAllByText('Budg', { exact: false, selector: 'mark' })).toHaveLength(2))
  })

  it('words a single file as One file, and larger counts in digits', async () => {
    b.searchFiles.mockImplementation(async (p: FileSearchParams) => ok([file('a.pdf')], [], p.query))
    render(<Controlled />)
    typeInto('a')
    await waitFor(() => expect(screen.getAllByText('One file').length).toBeGreaterThan(0))
    cleanup()
    b.searchFiles.mockImplementation(async (p: FileSearchParams) => ok([file('a.pdf'), file('b.pdf')], [], p.query))
    render(<Controlled />)
    typeInto('a')
    await waitFor(() => expect(screen.getAllByText('2 files').length).toBeGreaterThan(0))
  })

  it('moves in only rows that were not listed, and at most 8', async () => {
    const animate = vi.fn(() => ({}) as Animation)
    const moved = () => animate.mock.instances.map((e) => (e as unknown as Element).id).filter((id) => id.startsWith('file-'))
    Element.prototype.animate = animate as unknown as typeof Element.prototype.animate
    try {
      b.searchFiles.mockImplementation(async (p: FileSearchParams) => ok(p.query ? [file('f0'), file('new')] : Array.from({ length: 12 }, (_, i) => file(`f${i}`))))
      render(<Controlled />)
      await screen.findByText('f0')
      expect(moved()).toHaveLength(8)
      animate.mockClear()
      typeInto('new')
      await screen.findByText('new')
      expect(moved()).toEqual(['file-new'])
    } finally {
      delete (Element.prototype as Partial<Element>).animate
    }
  })

  it('says what happened in one headline and keeps the status region in place', async () => {
    b.searchFiles.mockImplementation(async (p: FileSearchParams) => ok(p.query === 'zzz' ? [] : [file('a.pdf')]))
    render(<Controlled />)
    const status = screen.getByRole('status')
    expect(await screen.findByRole('heading', { level: 1, name: 'What are you looking for?' })).toBeTruthy()
    typeInto('a')
    expect(await screen.findByRole('heading', { level: 1, name: 'One file' })).toBeTruthy()
    typeInto('zzz')
    expect(await screen.findByRole('heading', { level: 1, name: 'No files match “zzz”' })).toBeTruthy()
    expect(screen.getByRole('status')).toBe(status)
  })
})

describe('closing the panel', () => {
  // Every animation is recorded; none finishes until the test says so.
  const withMotion = async (fn: (finish: () => void) => Promise<void>) => {
    const running: { onfinish?: () => void }[] = []
    Element.prototype.animate = vi.fn(() => {
      const a = {}
      running.push(a)
      return a as Animation
    }) as unknown as typeof Element.prototype.animate
    Element.prototype.getAnimations = () => []
    globalThis.matchMedia = (() => ({ matches: false })) as unknown as typeof matchMedia
    try {
      await fn(() => running.splice(0).forEach((a) => a.onfinish?.()))
    } finally {
      delete (Element.prototype as Partial<Element>).animate
      delete (Element.prototype as Partial<Element>).getAnimations
    }
  }
  const panes = () => document.querySelectorAll('.preview')

  it('is closed at once: the fading copy is inert, unnamed, without ids, and gone when it has faded', () =>
    withMotion(async (finish) => {
      b.searchFiles.mockImplementation(async () => ok([file('one.pdf'), file('two.pdf')]))
      render(<Controlled />)
      fireEvent.click(await screen.findByRole('option', { name: /one\.pdf/ }))
      screen.getByRole('button', { name: 'Find similar files' }).focus()
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Close details (Esc)' })))
      expect(screen.queryByRole('complementary')).toBeNull()
      expect(document.activeElement).toBe(screen.getByLabelText('Search your files'))
      expect(panes()).toHaveLength(1)
      expect(panes()[0].hasAttribute('aria-hidden')).toBe(true)
      expect((panes()[0] as HTMLElement).inert).toBe(true)
      expect(panes()[0].querySelector('[id]')).toBeNull()
      finish()
      expect(panes()).toHaveLength(0)
    }))

  it('opening another file while it fades leaves only the new panel; moving between files never leaves a copy', () =>
    withMotion(async () => {
      b.searchFiles.mockImplementation(async () => ok([file('one.pdf'), file('two.pdf')]))
      render(<Controlled />)
      fireEvent.click(await screen.findByRole('option', { name: /one\.pdf/ }))
      const list = screen.getByRole('listbox')
      list.focus()
      await act(async () => fireEvent.keyDown(list, { key: 'ArrowDown' }))
      expect(panes()).toHaveLength(1)
      expect(document.activeElement).toBe(list)
      await act(async () => fireEvent.keyDown(list, { key: 'Escape' }))
      expect(panes()).toHaveLength(1)
      await act(async () => fireEvent.click(screen.getByRole('option', { name: /two\.pdf/ })))
      expect(panes()).toHaveLength(1)
      expect(screen.getByRole('complementary', { name: 'Details of two.pdf' })).toBe(panes()[0])
    }))
})

describe('copying a path', () => {
  it('says so on the button for a moment, keeping its name; a failure does not', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    b.searchFiles.mockImplementation(async () => ok([file('one.pdf')]))
    render(<Controlled />)
    fireEvent.click(await screen.findByRole('option', { name: /one\.pdf/ }))
    const copy = screen.getByRole('button', { name: 'Copy path' })
    const swap = copy.querySelector('.swap')!
    writeText.mockRejectedValueOnce(new Error('denied'))
    await act(async () => fireEvent.click(copy))
    expect(swap.classList.contains('is-on')).toBe(false)
    await act(async () => fireEvent.click(copy))
    expect(swap.classList.contains('is-on')).toBe(true)
    expect(screen.getByRole('button', { name: 'Copy path' })).toBe(copy)
    await waitFor(() => expect(swap.classList.contains('is-on')).toBe(false), { timeout: 2500 })
  })
})

describe('helpers', () => {
  it('words filters and reasons for people', () => {
    expect(filterLabel({ kind: 'ext', value: 'py' }).text).toBe('.py')
    expect(filterLabel({ kind: 'folder', value: 'C:\\Users\\me\\Documents' })).toEqual({ text: 'Folder: Documents', title: 'C:\\Users\\me\\Documents' })
    expect(filterLabel({ kind: 'date', after: 1, source: 'from this month' }).text).toBe('Modified: this month')
    expect(reasonLine(file('x', { reasons: ['name-fuzzy'], resembles: 'invoice' }))).toBe('Name has a similar word: “invoice”')
    expect(reasonLine(file('x', { reasons: ['name'], content: 'listed' }))).toBe('Name contains your words · Found by name and details only')
    expect(reasonLine(file('x', { reasons: ['path'], content: 'pending' }))).toBe('Folder name matches · Contents not read yet')
  })

  it('shortens a folder to start at its indexed folder', () => {
    expect(relativeDir('D:\\work\\a\\x.pdf', ['D:\\work'])).toBe('work\\a')
    expect(relativeDir('d:\\WORK\\x.pdf', ['D:\\work\\'])).toBe('work')
    expect(relativeDir('D:\\work\\a\\b\\x.pdf', ['D:\\work', 'D:\\work\\a'])).toBe('a\\b')
    expect(relativeDir('D:\\workshop\\x.pdf', ['D:\\work'])).toBe('D:\\workshop')
    expect(relativeDir('D:\\a\\x.pdf', ['D:\\'])).toBe('D:\\a')
    expect(relativeDir('C:\\docs\\a\\x.pdf', ['C:\\docs', 'D:\\docs'])).toBe('C:\\docs\\a')
  })
})

describe('mode switch', () => {
  it('keeps the text and leaves Research working', async () => {
    render(<SearchWorkspace info={null} />)
    expect(screen.getByRole('radio', { name: 'Files' }).getAttribute('aria-checked')).toBe('true')
    typeInto('thermal drift')
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Files' }), { key: 'ArrowRight' })
    expect(screen.getByRole('radio', { name: 'Research' }).getAttribute('aria-checked')).toBe('true')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Research' })))
    const field = (await screen.findByRole('combobox')) as HTMLInputElement
    expect(field.value).toBe('thermal drift')
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(b.search).toHaveBeenCalledWith('thermal drift'))
    expect(modeStore.get()).toBe('research')
  })
})

describe('Research focus and suggestions', () => {
  it('opens no suggestions from arrival alone, and focus follows a submit into the docked field', async () => {
    modeStore.set('research')
    render(<SearchWorkspace info={null} />)
    const hero = (await screen.findByRole('combobox')) as HTMLInputElement
    expect(document.activeElement).toBe(hero)
    expect(hero.getAttribute('aria-expanded')).toBe('false')
    fireEvent.keyDown(hero, { key: 'ArrowDown' })
    expect(hero.getAttribute('aria-expanded')).toBe('true')
    fireEvent.change(hero, { target: { value: 'thermal' } })
    fireEvent.keyDown(hero, { key: 'Enter' })
    await waitFor(() => expect(b.search).toHaveBeenCalledWith('thermal'))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')))
    expect(screen.getByRole('combobox')).not.toBe(hero)
  })
})

describe('similar files', () => {
  const open = async (o: Partial<FileResult> = {}) => {
    b.searchFiles.mockResolvedValue(ok([file('notes.pdf', o)], [], 'notes'))
    render(<Controlled />)
    typeInto('notes')
    fireEvent.click(await screen.findByRole('option', { name: /notes\.pdf/ }))
  }
  const press = () => fireEvent.click(screen.getByRole('button', { name: 'Find similar files' }))

  it('shows passages to compare, follows a file and comes back, keeping focus in the panel', async () => {
    b.findSimilarFiles.mockResolvedValue({
      results: [{ file: file('other.pdf', { confidence: 'weak' }), explanation: 'Similar in meaning to 1 of 2 passages.', pairs: [{ source: { text: 'my words', page: 2 }, target: { text: 'their words', heading: 'Intro' } }] }],
    })
    await open()
    expect(b.findSimilarFiles).not.toHaveBeenCalled() // only when asked
    const find = screen.getByRole('button', { name: 'Find similar files' })
    find.focus()
    press()
    const other = await screen.findByRole('button', { name: 'other.pdf' })
    expect(b.findSimilarFiles).toHaveBeenCalledWith(['notes.pdf'])
    expect(document.activeElement).toBe(find)
    expect(screen.getByText('This file, page 2')).toBeTruthy()
    expect(screen.getByText('Similar file, Intro')).toBeTruthy()
    expect(screen.getByText('Loose match.')).toBeTruthy()
    expect(screen.getByText(/^1 file alike.*does not mean one supports the other/)).toBeTruthy()
    other.focus()
    fireEvent.click(other)
    const title = screen.getByRole('heading', { name: 'other.pdf' })
    expect(document.activeElement).toBe(title)
    const back = screen.getByRole('button', { name: 'Back to notes.pdf' })
    back.focus()
    fireEvent.click(back)
    expect(screen.getByRole('heading', { name: 'notes.pdf' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'other.pdf' })) // where the reader left off
    expect(b.findSimilarFiles).toHaveBeenCalledTimes(1)
  })

  it('arrow keys return the pane to the list, so Enter opens the file that is shown', async () => {
    b.findSimilarFiles.mockResolvedValue({ results: [{ file: file('other.pdf'), explanation: 'x', pairs: [] }] })
    await open()
    press()
    fireEvent.click(await screen.findByRole('button', { name: 'other.pdf' }))
    expect(screen.getByRole('heading', { name: 'other.pdf' })).toBeTruthy()
    const list = screen.getByRole('listbox')
    fireEvent.keyDown(list, { key: 'ArrowDown' }) // already at the end: the selection stays on the same row
    expect(screen.getByRole('heading', { name: 'notes.pdf' })).toBeTruthy()
    fireEvent.keyDown(list, { key: 'Enter' })
    await waitFor(() => expect(b.openFile).toHaveBeenCalledWith('C:\\docs\\notes.pdf'))
  })

  it('shows a repeated passage once, and paths only for files that share a name', async () => {
    const pair = { source: { text: 'my words' }, target: { text: 'their words' } }
    const same = (path: string) => ({ file: file('copy.pdf', { uid: path, documentId: path, path }), explanation: 'x', pairs: [pair] })
    b.findSimilarFiles.mockResolvedValue({ results: [same('C:\\a\\copy.pdf'), same('C:\\b\\copy.pdf'), { ...same('C:\\c.pdf'), file: file('only.pdf') }] })
    await open()
    press()
    expect(await screen.findByText('C:\\a\\copy.pdf')).toBeTruthy()
    expect(screen.getByText('C:\\b\\copy.pdf')).toBeTruthy()
    expect(screen.queryByText('C:\\docs\\only.pdf')).toBeNull()
    expect(screen.getAllByText('my words')).toHaveLength(1)
    expect(screen.getAllByText('Same passage as above.')).toHaveLength(2)
    expect(screen.getByRole('heading', { name: 'only.pdf', level: 4 })).toBeTruthy()
  })

  it.each([
    [{ results: [], reason: 'no-model' }, /Install it in Settings/],
    [{ results: [], reason: 'no-text' }, /no passages to compare/],
    [{ results: [] }, /No similar files found/],
  ])('explains an empty answer %#', async (answer, text) => {
    b.findSimilarFiles.mockResolvedValue(answer)
    await open()
    press()
    expect(await screen.findByText(text)).toBeTruthy()
  })

  it('reports a failure and can be tried again; files without read text do not offer it', async () => {
    b.findSimilarFiles.mockRejectedValue(new Error('x'))
    await open()
    press()
    expect(await screen.findByText(/could not be searched/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Find similar files' })).toBeTruthy()
    cleanup()
    await open({ content: 'listed' })
    expect(screen.queryByRole('button', { name: 'Find similar files' })).toBeNull()
  })
})

describe('pictures', () => {
  const pic = (name: string, o: Partial<FileResult> = {}) => file(name, { ext: 'jpg', family: 'image', reasons: ['visual'], confidence: 'weak', content: 'listed', ...o })
  const search = async (query = 'red barn') => {
    b.searchFiles.mockImplementation(async (p: FileSearchParams) => ok([], [], p.query))
    render(<Controlled />)
    typeInto(query)
  }

  it('lists meaning and picture guesses as one list, each saying how it was found', async () => {
    b.searchFiles.mockImplementation(async (p: FileSearchParams) => ok([file('fast.jpg', { ext: 'jpg', family: 'image' })], [], p.query))
    b.searchFilesByMeaning.mockResolvedValue([file('cousin.jpg', { ext: 'jpg', family: 'image', reasons: ['semantic'], confidence: 'weak' })])
    b.findPictures.mockResolvedValue([pic('fast.jpg'), pic('barn.jpg'), pic('cousin.jpg')])
    render(<Controlled />)
    typeInto('meadow')
    const group = await screen.findByRole('group', { name: 'Also likely' }, { timeout: 2000 })
    const rows = within(group).getAllByRole('option')
    expect(rows).toHaveLength(2) // fast.jpg is already listed above; cousin.jpg is one row though found both ways
    expect(rows[0].textContent).toContain('cousin.jpg')
    expect(rows[0].textContent).toContain('Similar in meaningMatched by what it shows') // two reasons, drawn apart
    expect(rows[1].textContent).toContain('barn.jpg')
    expect(b.findPictures).toHaveBeenCalledWith({ query: 'meadow', filters: [], literal: [] })
    expect(screen.getByRole('status').textContent).toBe('One file · 2 also likely')
    await waitFor(() => expect(b.thumbnail).toHaveBeenCalledWith('barn.jpg'))
    await waitFor(() => expect(b.thumbnail).toHaveBeenCalledTimes(3)) // pictures listed higher up show one too
  })

  it('gives a listed picture its thumbnail room before the picture search answers', async () => {
    b.searchFiles.mockImplementation(async (p: FileSearchParams) => ok([file('barn.jpg', { ext: 'jpg', family: 'image' }), file('barn.pdf')], [], p.query))
    b.findPictures.mockReturnValue(new Promise(() => {}))
    render(<Controlled />)
    typeInto('barn')
    const list = await screen.findByRole('listbox', { name: 'Files' }, { timeout: 2000 })
    const rows = within(list).getAllByRole('option')
    expect(rows.map((r) => !!r.querySelector('.fs-thumb'))).toEqual([true, false])
  })

  it('puts guesses that arrive late below the rows already listed, however sure they are', async () => {
    let resolveMeaning!: (r: FileResult[]) => void
    b.searchFilesByMeaning.mockImplementation(() => new Promise<FileResult[]>((r) => (resolveMeaning = r)))
    b.findPictures.mockResolvedValue([pic('weak.jpg')])
    await search()
    fireEvent.click(await screen.findByRole('option', { name: /weak\.jpg/ }, { timeout: 2000 }))
    await act(async () => resolveMeaning([file('sure.pdf', { reasons: ['semantic'], confidence: 'strong' })]))
    const rows = within(screen.getByRole('group', { name: 'Also likely' })).getAllByRole('option')
    expect(rows.map((r) => r.id)).toEqual(['file-weak.jpg', 'file-sure.pdf'])
    expect(rows[0].getAttribute('aria-selected')).toBe('true')
  })

  it('does not wait for pictures to show related files, nor for related files to show pictures', async () => {
    let resolvePictures!: (r: FileResult[]) => void
    b.searchFiles.mockImplementation(async (p: FileSearchParams) => ok([file('fast.pdf')], [], p.query))
    b.searchFilesByMeaning.mockResolvedValue([file('cousin.pdf', { reasons: ['semantic'] })])
    b.findPictures.mockImplementation(() => new Promise<FileResult[]>((r) => (resolvePictures = r)))
    render(<Controlled />)
    typeInto('meadow')
    await screen.findByText('cousin.pdf', undefined, { timeout: 2000 })
    expect(screen.queryByText('barn.jpg')).toBeNull()
    await act(async () => resolvePictures([pic('barn.jpg')]))
    expect(screen.getByText('barn.jpg')).toBeTruthy()
    expect(screen.getByText('cousin.pdf')).toBeTruthy()
  })

  it('with nothing else listed, says nothing matches only once the pictures have answered', async () => {
    let answer!: (p: FileResult[]) => void
    b.findPictures.mockImplementation(() => new Promise<FileResult[]>((r) => (answer = r)))
    await search('zzz')
    await screen.findAllByText('Looking at pictures…', undefined, { timeout: 2000 })
    expect(screen.getByRole('status').textContent).toBe('Looking at pictures…') // announced, not only shown
    await new Promise((r) => setTimeout(r, 900)) // a cold model takes seconds: no false "no match" meanwhile
    expect(screen.queryByText('No files match “zzz”')).toBeNull()
    await act(async () => answer([]))
    expect(screen.getByText('No files match “zzz”')).toBeTruthy()
  })

  it('names what is already listed while the pictures are still being looked at', async () => {
    b.searchFilesByMeaning.mockResolvedValue([file('cousin.pdf', { reasons: ['semantic'] })])
    b.findPictures.mockImplementation(() => new Promise<FileResult[]>(() => {}))
    await search('zzz')
    await screen.findByText('cousin.pdf', undefined, { timeout: 2000 })
    expect(screen.getByRole('status').textContent).toBe('No exact matches · One also likely')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('No exact matches')
  })

  it('never lists the previous query’s pictures under new words, while its own are still pending', async () => {
    b.searchFiles.mockImplementation(async (p: FileSearchParams) => ok([], [], p.query))
    b.findPictures.mockImplementation(async (p: FileSearchParams) => (p.query === 'beach' ? [pic('barn.jpg')] : new Promise<FileResult[]>(() => {})))
    render(<Controlled />)
    typeInto('beach')
    await screen.findByText('barn.jpg', undefined, { timeout: 3000 })
    typeInto('zzz')
    await waitFor(() => expect(screen.queryByText('barn.jpg')).toBeNull(), { timeout: 3000 })
  })

  it('lists pictures alone instead of saying nothing matches', async () => {
    b.findPictures.mockResolvedValue([pic('a.jpg'), pic('b.jpg')])
    await search()
    expect(await screen.findByRole('group', { name: 'Also likely' }, { timeout: 2000 })).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('No exact matches · 2 also likely')
  })

  it('shows what looks like the words as the reason in the detail, not as proof', async () => {
    b.findPictures.mockResolvedValue([pic('a.jpg')])
    await search()
    fireEvent.click(await screen.findByRole('option', { name: /a\.jpg/ }, { timeout: 2000 }))
    expect(screen.getAllByText('Matched by what it shows')).toHaveLength(2) // the row and the detail
  })

  it('arrow keys move through pictures like any other row', async () => {
    b.findPictures.mockResolvedValue([pic('a.jpg'), pic('b.jpg')])
    await search()
    await screen.findByRole('group', { name: 'Also likely' }, { timeout: 2000 })
    fireEvent.keyDown(screen.getByLabelText('Search your files'), { key: 'ArrowDown' })
    expect(screen.getByRole('option', { name: /a\.jpg/ }).getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'ArrowDown' })
    expect(screen.getByRole('option', { name: /b\.jpg/ }).getAttribute('aria-selected')).toBe('true')
  })
})

describe('similar pictures', () => {
  const open = async (o: Partial<FileResult> = {}) => {
    b.searchFiles.mockResolvedValue(ok([file('shot.png', { ext: 'png', family: 'image', ...o })], [], 'shot'))
    render(<Controlled />)
    typeInto('shot')
    fireEvent.click(await screen.findByRole('option', { name: /shot\.png/ }))
  }
  const press = () => fireEvent.click(screen.getByRole('button', { name: 'Find similar pictures' }))

  it('is offered for any image, beside similar files when its text was read', async () => {
    await open()
    expect(screen.getByRole('heading', { name: 'Similar pictures' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Find similar files' })).toBeTruthy()
    cleanup()
    await open({ content: 'skipped' })
    expect(screen.getByRole('button', { name: 'Find similar pictures' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Find similar files' })).toBeNull()
    cleanup()
    b.searchFiles.mockResolvedValue(ok([file('plain.pdf')], [], 'shot'))
    render(<Controlled />)
    typeInto('shot')
    fireEvent.click(await screen.findByRole('option', { name: /plain\.pdf/ }))
    expect(screen.queryByRole('button', { name: 'Find similar pictures' })).toBeNull()
  })

  it('lists them with a thumbnail, follows one and comes back without asking again', async () => {
    b.findLookalikes.mockResolvedValue({ results: [{ file: file('twin.png', { ext: 'png', family: 'image', confidence: 'weak' }), explanation: '', pairs: [] }] })
    await open()
    expect(b.findLookalikes).not.toHaveBeenCalled()
    press()
    const twin = await screen.findByRole('button', { name: 'twin.png' })
    expect(b.findLookalikes).toHaveBeenCalledWith('shot.png')
    expect(screen.getByText('1 picture. Looking alike does not mean they show the same thing.')).toBeTruthy()
    await waitFor(() => expect(b.thumbnail).toHaveBeenCalledWith('twin.png'))
    fireEvent.click(twin)
    fireEvent.click(screen.getByRole('button', { name: 'Back to shot.png' }))
    expect(screen.getByText(/^1 picture\./)).toBeTruthy()
    expect(b.findLookalikes).toHaveBeenCalledTimes(1)
  })

  it.each([
    [{ results: [], reason: 'no-model' }, 'Comparing pictures needs visual search. Install it in Settings.'],
    [{ results: [], reason: 'no-text' }, 'This picture has not been looked at yet.'],
    [{ results: [] }, 'No similar pictures found.'],
  ])('explains an empty answer %#', async (answer, text) => {
    b.findLookalikes.mockResolvedValue(answer)
    await open()
    press()
    expect(await screen.findByText(text)).toBeTruthy()
  })

  it('reports a failure', async () => {
    b.findLookalikes.mockRejectedValue(new Error('x'))
    await open()
    press()
    expect(await screen.findByText('Similar pictures could not be searched.')).toBeTruthy()
  })
})

describe('searching with a file', () => {
  const match = { file: file('close.pdf', { reasons: ['semantic'] }), explanation: 'x', pairs: [{ source: { text: 'mine' }, target: { text: 'their closest passage', page: 3 } }] }
  const answer = (o: Record<string, unknown> = {}) => ({ sources: [{ name: 'essay.docx' }], files: [match], pictures: [file('like.png', { ext: 'png', family: 'image', reasons: ['visual'] })], ...o })
  const send = (e: { type: string; paths?: string[] }) => act(async () => b.drops.forEach((on) => on(e)))
  beforeEach(() => {
    b.findDropped.mockReset().mockResolvedValue(answer())
    b.cancelDropped.mockClear()
    b.pickFiles.mockReset().mockResolvedValue([])
  })

  it('shows an overlay while dragging, then what is close, and goes back with the field focused', async () => {
    render(<Controlled />)
    await send({ type: 'over' })
    expect(screen.getByText('Drop to find files like these')).toBeTruthy()
    await send({ type: 'drop', paths: ['C:\\x\\essay.docx'] })
    expect(screen.queryByText('Drop to find files like these')).toBeNull()
    expect(b.findDropped).toHaveBeenCalledExactlyOnceWith(['C:\\x\\essay.docx'])
    expect(await screen.findByRole('heading', { level: 1, name: 'Like essay.docx' })).toBeTruthy()
    const near = screen.getByRole('group', { name: 'Close to what you chose' }).textContent
    expect(near).toContain('their closest passage')
    expect(near).toContain('like.png')
    expect(screen.getByText(/does not mean one supports the other.*not added to your library/)).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('Like essay.docx · 2 found')
    fireEvent.click(screen.getByRole('button', { name: 'Back to search' }))
    expect(screen.queryByRole('group', { name: 'Close to what you chose' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByLabelText('Search your files'))
    expect(b.cancelDropped).not.toHaveBeenCalled() // nothing was still running
  })

  it('can be chosen without dragging, cancelled while working, and a late answer is ignored', async () => {
    let late!: (v: unknown) => void
    b.findDropped.mockImplementation(() => new Promise((r) => (late = r)))
    b.pickFiles.mockResolvedValue(['C:\\a.pdf', 'C:\\b.pdf'])
    render(<Controlled />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Search with a file…' })))
    expect(screen.getByRole('status').textContent).toBe('Comparing 2 files…')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(b.cancelDropped).toHaveBeenCalledTimes(1)
    await act(async () => late(answer()))
    expect(screen.queryByRole('group', { name: 'Close to what you chose' })).toBeNull()
  })

  it('says why a file could not be used or is already here, and that nothing was close', async () => {
    b.findDropped.mockResolvedValue({ sources: [{ name: 'a.mp3', problem: 'This kind of file cannot be read' }, { name: 'b.pdf', indexedAs: 'old.pdf' }], files: [], pictures: [] })
    render(<Controlled />)
    await send({ type: 'drop', paths: ['C:\\a.mp3', 'C:\\b.pdf'] })
    expect(await screen.findByRole('heading', { level: 1, name: 'Nothing close to 2 files' })).toBeTruthy()
    expect(screen.getByText(/This kind of file cannot be read/)).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('1 not compared')
    expect(screen.getByText(/already in your library as old\.pdf/)).toBeTruthy()
  })

  it('keeps the typed words through Escape, takes focus, and says when nothing could be read', async () => {
    b.findDropped.mockResolvedValue({ sources: [{ name: 'a.mp3', problem: 'This kind of file cannot be read' }], files: [], pictures: [] })
    render(<Controlled />)
    typeInto('invoice')
    ;(document.activeElement as HTMLElement | null)?.blur()
    await send({ type: 'drop', paths: ['C:\\a.mp3'] })
    expect(await screen.findByRole('heading', { level: 1, name: 'Could not compare a.mp3' })).toBeTruthy()
    const field = screen.getByLabelText('Search your files') as HTMLInputElement
    expect(document.activeElement).toBe(field)
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.queryByRole('button', { name: 'Back to search' })).toBeNull()
    expect(field.value).toBe('invoice')
  })

  it('takes ten files at most and says so; typing or Escape leaves it', async () => {
    render(<Controlled />)
    await send({ type: 'drop', paths: Array.from({ length: 12 }, (_, i) => `C:\\f${i}.pdf`) })
    expect(b.findDropped.mock.calls[0][0]).toHaveLength(10)
    expect(await screen.findByText(/f11\.pdf/)).toBeTruthy()
    typeInto('notes')
    expect(screen.queryByRole('button', { name: 'Back to search' })).toBeNull()
    await send({ type: 'drop', paths: ['C:\\a.pdf'] })
    fireEvent.keyDown(await screen.findByRole('button', { name: 'Back to search' }), { key: 'Escape' })
    expect(screen.queryByRole('button', { name: 'Back to search' })).toBeNull()
  })
})

describe('the Library', () => {
  it('lists the files of a type with no words typed, and asks for more when there are more', async () => {
    const { LibraryView } = await import('../library/LibraryView')
    b.searchFiles.mockImplementation(async () => ({ ...ok([file('a.pdf'), file('b.docx', { ext: 'docx', family: 'document' })]), truncated: true }))
    render(<LibraryView filter="documents" />)
    expect(await screen.findByRole('option', { name: /a\.pdf/ })).toBeTruthy()
    const types = (lastCall().filters ?? []).map((f) => (f.kind === 'type' ? f.value : f.kind))
    expect(types).toEqual(['pdf', 'document', 'text', 'presentation'])
    expect(lastCall().query).toBe('')
    expect(lastCall().limit).toBe(100)
    fireEvent.click(screen.getByRole('button', { name: 'Show more files' }))
    await waitFor(() => expect(lastCall().limit).toBe(300))
  })
})

describe('reading a file in the app', () => {
  const choose = async (f: FileResult) => {
    b.searchFiles.mockImplementation(async (p: FileSearchParams) => ok([f], [], p.query))
    render(<Controlled />)
    typeInto('memory')
    fireEvent.click(await screen.findByRole('option', { name: new RegExp(f.name.replace('.', '\.')) }))
  }
  const read = () => {
    const button = screen.getByRole('button', { name: 'Read' })
    button.focus()
    fireEvent.click(button)
    return button
  }

  it('turns the pages of a PDF in the panel, without opening the reader', async () => {
    await choose(file('book.pdf', { snippet: { text: 'shared memory', highlights: [], page: 2 } }))
    expect(await screen.findByText('Page 2 of 3')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    await waitFor(() => expect(screen.getByText('Page 3 of 3')).toBeTruthy())
    expect(b.sourcePreview).toHaveBeenLastCalledWith('book.pdf', 3)
    expect(screen.getByRole('button', { name: 'Next page' })).toHaveProperty('disabled', true)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens at the matched page, and Escape closes it with the search and focus as they were', async () => {
    await choose(file('book.pdf', { snippet: { text: 'shared memory', highlights: [], page: 2 } }))
    const button = read()
    const reader = screen.getByRole('dialog', { name: 'Reading book.pdf' })
    await waitFor(() => expect(within(reader).getByRole('textbox', { name: 'Page' })).toHaveProperty('value', '2'))
    expect(within(reader).getByText('of 3')).toBeTruthy()
    await waitFor(() => expect(within(reader).getByRole('img', { name: 'book.pdf, page 2' })).toBeTruthy())
    expect((b.readerPage.mock.calls[0] as unknown[]).slice(0, 2)).toEqual(['book.pdf', 2]) // the page being read first
    await waitFor(() => expect(within(reader).getAllByRole('img')).toHaveLength(3)) // then its neighbours
    const searches = b.searchFiles.mock.calls.length
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByLabelText('Search your files')).toHaveProperty('value', 'memory')
    expect(screen.getByRole('option', { name: /book\.pdf/ }).getAttribute('aria-selected')).toBe('true')
    await waitFor(() => expect(document.activeElement).toBe(button))
    expect(b.searchFiles).toHaveBeenCalledTimes(searches)
  })

  it('shows a text file as written, never as markup', async () => {
    await choose(file('notes.md', { ext: 'md', family: 'text' }))
    read()
    const reader = screen.getByRole('dialog')
    expect(await within(reader).findByText('<b>not markup</b>')).toBeTruthy()
    expect(within(reader).getByText(/Only the beginning/)).toBeTruthy()
    expect(within(reader).queryByRole('textbox', { name: 'Page' })).toBeNull()
    fireEvent.click(within(reader).getByRole('button', { name: 'Back' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('is not offered for what it cannot show', async () => {
    await choose(file('song.mp3', { ext: 'mp3', family: 'audio', content: 'listed' }))
    expect(screen.queryByRole('button', { name: 'Read' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Open' })).toBeTruthy()
  })
})
