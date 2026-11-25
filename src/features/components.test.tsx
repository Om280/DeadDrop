// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SearchResult } from '../backend/types'

const backend = vi.hoisted(() => ({ runtime: 'dev-bridge' as 'dev-bridge' | 'browser', calls: [] as [string, unknown][] }))
vi.mock('../backend', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../backend')>()
  return {
    ...orig,
    isDesktop: true,
    getBackendInfo: async () => ({ runtime: backend.runtime, version: '0.1.0', indexer: 'available', search: 'available' }),
    call: async (method: string, params?: unknown) => {
      backend.calls.push([method, params])
      return 1
    },
  }
})

const { SearchField } = await import('./search/SearchField')
const { ResultsList } = await import('./search/Results')
const { PreviewPanel } = await import('./preview/PreviewPanel')
const { IndexStatus } = await import('./library/IndexStatus')
const history = await import('./search/history')

Element.prototype.scrollIntoView ??= () => {} // not implemented by jsdom

beforeEach(() => {
  backend.calls = []
  backend.runtime = 'dev-bridge'
  history.historyStore.set([])
})
afterEach(cleanup)

const result = (over: Partial<SearchResult> = {}): SearchResult => ({
  documentId: '1',
  path: 'D:\\Study\\Lecture 07.pdf',
  name: 'Lecture 07.pdf',
  ext: 'pdf',
  family: 'pdf',
  sizeBytes: 2048,
  modifiedAt: Date.now(),
  indexedAt: Date.now(),
  pageCount: 2,
  chunkCount: 3,
  retrievers: { semantic: true, keyword: true, filename: false },
  confidence: 'strong',
  passages: [{ text: 'Page replacement with LRU', highlights: [[0, 4]], page: 2, source: 'text' }],
  ...over,
})

describe('SearchField', () => {
  it('ArrowDown + Enter submits the highlighted suggestion; Escape closes the menu', () => {
    const onSubmit = vi.fn()
    let value = ''
    const { rerender } = render(<SearchField size="hero" value={value} onChange={(v) => (value = v)} onSubmit={onSubmit} />)
    const input = screen.getByRole('combobox')
    fireEvent.focus(input)
    expect(screen.getByRole('listbox')).toBeTruthy()
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSubmit).toHaveBeenCalledWith(expect.stringContaining('partial differential equations'))
    rerender(<SearchField size="hero" value="" onChange={() => {}} onSubmit={onSubmit} />)
    fireEvent.keyDown(input, { key: 'x' })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('a typed query offers "Search for" first and Enter submits the text', () => {
    const onSubmit = vi.fn()
    render(<SearchField size="docked" value="BACSE103" onChange={() => {}} onSubmit={onSubmit} />)
    const input = screen.getByRole('combobox')
    fireEvent.focus(input)
    expect(screen.getAllByRole('option')[0].textContent).toContain('Search for')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSubmit).toHaveBeenCalledWith('BACSE103')
  })
})

describe('ResultsList', () => {
  it('arrow keys move the selection; matches are marked', () => {
    const onSelect = vi.fn()
    render(<ResultsList results={[result(), result({ documentId: '2', name: 'b.md', ext: 'md', family: 'text' })]} selectedId="1" onSelect={onSelect} onOpen={() => {}} />)
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'ArrowDown' })
    expect(onSelect).toHaveBeenCalledWith('2')
    expect(screen.getAllByText('Page')[0].tagName).toBe('MARK')
  })
})

describe('PreviewPanel open restrictions (H1)', () => {
  it('Open is enabled for a PDF', () => {
    render(<PreviewPanel result={result()} onClose={() => {}} />)
    expect((screen.getByRole('button', { name: /^Open$/ }) as HTMLButtonElement).disabled).toBe(false)
  })
  it.each([
    ['sorting.py', 'py'],
    ['APP.JS', 'js'],
  ])('Open is disabled for %s, with the reason; Show in folder stays', (name, ext) => {
    render(<PreviewPanel result={result({ name, ext, family: 'code', path: `D:\\code\\${name}` })} onClose={() => {}} />)
    const open = screen.getByRole('button', { name: /^Open$/ }) as HTMLButtonElement
    expect(open.disabled).toBe(true)
    expect(open.title).toMatch(/not opened, to avoid running code/)
    expect((screen.getByRole('button', { name: /Show in folder/ }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('IndexStatus', () => {
  it.each([
    [{ kind: 'empty' } as const, 'Empty'],
    [{ kind: 'pending', folders: 1 } as const, 'Waiting'],
    [{ kind: 'running', phase: 'embed', folders: 1, done: 3, total: 9, current: 'a.pdf' } as const, 'Embedding'],
    [{ kind: 'ready', folders: 2, files: 3980 } as const, 'Up to date'],
    [{ kind: 'error', folders: 1, message: 'D:\\x is not readable' } as const, 'Error'],
  ])('renders %o', (state, label) => {
    render(<IndexStatus state={state} />)
    expect(screen.getByText(label)).toBeTruthy()
  })
})

describe('search history clearing (M1)', () => {
  it('clears localStorage and the core database', async () => {
    history.recordSearch('BACSE103')
    expect(localStorage.getItem(history.HISTORY_KEY)).toContain('BACSE103')
    await act(() => history.clearHistory())
    expect(JSON.parse(localStorage.getItem(history.HISTORY_KEY)!)).toEqual([])
    expect(backend.calls).toEqual([['history.clear', undefined]])
  })
  it('forgetting one query removes it from both places', async () => {
    history.recordSearch('a')
    history.recordSearch('b')
    await history.forgetSearch('a')
    expect(history.historyStore.get().map((h) => h.query)).toEqual(['b'])
    expect(backend.calls).toEqual([['history.remove', { query: 'a' }]])
  })
  it('in the browser preview there is no core to call', async () => {
    backend.runtime = 'browser'
    history.recordSearch('x')
    await history.clearHistory()
    expect(history.historyStore.get()).toEqual([])
    expect(backend.calls).toEqual([])
  })
})
