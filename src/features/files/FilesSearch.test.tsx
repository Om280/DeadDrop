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
const { filterLabel, reasonLine } = await import('./fileSearch')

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
const ok = (results: FileResult[], filters: FileFilter[] = []): FileSearchResponse => ({ status: 'ok', filters, text: '', results, truncated: false, tookMs: 3 })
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
    expect(screen.getByRole('status').textContent).toBe('1 file')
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
    b.searchFiles.mockImplementation(async () => ok([file('fast.pdf')]))
    b.searchFilesByMeaning.mockImplementation(() => new Promise<FileResult[]>((r) => (resolveMeaning = r)))
    render(<Controlled />)
    typeInto('budget')
    await screen.findByText('fast.pdf')
    expect(screen.queryByText('Related by meaning')).toBeNull()
    await waitFor(() => expect(resolveMeaning).toBeTypeOf('function'), { timeout: 2000 })
    expect(screen.getByText('fast.pdf')).toBeTruthy()
    await act(async () => resolveMeaning([file('fast.pdf'), file('cousin.pdf', { reasons: ['semantic'], confidence: 'weak' })]))
    expect(await screen.findByText('Related by meaning')).toBeTruthy()
    expect(screen.getByText('cousin.pdf')).toBeTruthy()
    expect(screen.getAllByText('fast.pdf')).toHaveLength(1)
    expect(screen.getByText('Similar in meaning')).toBeTruthy()
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status').textContent).toBe('1 file · 1 related by meaning')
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

describe('helpers', () => {
  it('words filters and reasons for people', () => {
    expect(filterLabel({ kind: 'ext', value: 'py' }).text).toBe('.py')
    expect(filterLabel({ kind: 'folder', value: 'C:\\Users\\me\\Documents' })).toEqual({ text: 'Folder: Documents', title: 'C:\\Users\\me\\Documents' })
    expect(reasonLine(file('x', { reasons: ['name-fuzzy'], resembles: 'invoice' }))).toBe('Name has a similar word: “invoice”')
    expect(reasonLine(file('x', { reasons: ['name'], content: 'listed' }))).toBe('Name contains your words · Found by name and details only')
    expect(reasonLine(file('x', { reasons: ['path'], content: 'pending' }))).toBe('Folder name matches · Contents not read yet')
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
