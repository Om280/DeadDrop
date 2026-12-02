// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const s = vi.hoisted(() => ({ ocr: {} as Record<string, unknown>, visual: undefined as Record<string, unknown> | undefined, call: vi.fn(async () => true) }))
vi.mock('../../backend', () => ({ call: s.call }))
vi.mock('./ModelManager', () => ({ ModelManager: () => null }))
vi.mock('../library/folders', () => ({
  useFolders: () => [],
  refreshStatus: async () => {},
  removeFolder: () => {},
  useCoreStatus: () => ({ model: { state: 'ready', approxMB: 34 }, counts: { embedded: 0, chunks: 0 }, ocr: { approxMB: 31, pending: 0, current: '', ...s.ocr }, visual: s.visual && { approxMB: 316, pending: 0, current: '', ...s.visual } }),
}))
vi.mock('../search/history', () => ({ clearHistory: async () => {}, useHistory: () => [] }))
vi.mock('../library/useAddFolder', () => ({ addFolderFlow: () => {} }))
const { SettingsView } = await import('./SettingsView')

const show = (ocr: Record<string, unknown>) => {
  s.ocr = ocr
  return render(<SettingsView info={null} />)
}
const button = () => screen.queryByRole('button', { name: /text recognition/ })

describe('text recognition in Settings', () => {
  afterEach(() => {
    cleanup()
    s.call.mockClear()
    s.visual = undefined
  })
  it('downloads only when asked, then keeps the button in place without starting twice', () => {
    const view = show({ state: 'missing' })
    expect(s.call).not.toHaveBeenCalled()
    fireEvent.click(button()!)
    expect(s.call).toHaveBeenCalledExactlyOnceWith('ocr.install')
    s.ocr = { state: 'downloading', progress: 40 }
    view.rerender(<SettingsView info={null} />)
    fireEvent.click(button()!)
    expect(s.call).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Downloading 40%')).toBeTruthy()
    expect(screen.getAllByRole('status')[0].textContent).toBe('Downloading text recognition')
  })
  it('says what is left to read, and offers another try after a failure', () => {
    show({ state: 'ready', pending: 2 })
    expect(screen.getByText('Installed · 2 files left to read')).toBeTruthy()
    expect(button()).toBeNull()
    cleanup()
    show({ state: 'error', error: 'engine missing' })
    expect(screen.getByText('engine missing')).toBeTruthy()
    fireEvent.click(button()!)
    expect(s.call).toHaveBeenCalledWith('index.start')
  })
})

describe('visual search in Settings', () => {
  afterEach(() => {
    cleanup()
    s.call.mockClear()
    s.visual = undefined
  })
  const visual = () => screen.queryByRole('button', { name: /visual search/i })
  const render_ = (v?: Record<string, unknown>) => {
    s.visual = v
    return render(<SettingsView info={null} />)
  }
  it('says what it is and that it needs the desktop app when the core does not report it', () => {
    render_()
    expect(screen.getByRole('heading', { name: 'Visual search' })).toBeTruthy()
    expect(screen.getByText('Finds pictures by what they show, and pictures that look alike. Optional.')).toBeTruthy()
    expect(screen.getByText('EmbeddingGemma 2 · ~316 MB')).toBeTruthy()
    expect(visual()).toBeNull()
  })
  it('downloads only when asked, keeps the button in place, and says where pictures are looked at', () => {
    const view = render_({ state: 'missing' })
    expect(screen.getByText(/Pictures are looked at on this computer, in the background\./)).toBeTruthy()
    fireEvent.click(visual()!)
    expect(s.call).toHaveBeenCalledExactlyOnceWith('visual.install')
    s.visual = { state: 'downloading', progress: 25 }
    view.rerender(<SettingsView info={null} />)
    fireEvent.click(visual()!)
    expect(s.call).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Downloading 25%')).toBeTruthy()
    expect(screen.getAllByRole('status').map((n) => n.textContent)).toContain('Downloading visual search')
  })
  it('counts what is left, and tries again through the indexer after a failure', () => {
    render_({ state: 'ready', pending: 1 })
    expect(screen.getByText('Installed · 1 file left to look at')).toBeTruthy()
    cleanup()
    render_({ state: 'error', error: 'out of memory' })
    expect(screen.getByText('out of memory')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again (visual search)' }))
    expect(s.call).toHaveBeenCalledWith('index.start')
  })
})
