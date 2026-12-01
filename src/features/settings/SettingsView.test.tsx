// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const s = vi.hoisted(() => ({ ocr: {} as Record<string, unknown>, call: vi.fn(async () => true) }))
vi.mock('../../backend', () => ({ call: s.call }))
vi.mock('./ModelManager', () => ({ ModelManager: () => null }))
vi.mock('../library/folders', () => ({
  useFolders: () => [],
  refreshStatus: async () => {},
  removeFolder: () => {},
  useCoreStatus: () => ({ model: { state: 'ready', approxMB: 34 }, counts: { embedded: 0, chunks: 0 }, ocr: { approxMB: 31, pending: 0, current: '', ...s.ocr } }),
}))
vi.mock('../search/history', () => ({ clearHistory: async () => {}, useHistory: () => [] }))
vi.mock('../library/useAddFolder', () => ({ addFolderFlow: () => {} }))
const { SettingsView } = await import('./SettingsView')

const show = (ocr: Record<string, unknown>) => {
  s.ocr = ocr
  return render(<SettingsView info={null} />)
}
const button = () => screen.queryByRole('button', { name: /text recognition|Try again/ })

describe('text recognition in Settings', () => {
  afterEach(() => {
    cleanup()
    s.call.mockClear()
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
    expect(screen.getByRole('status').textContent).toBe('Downloading text recognition')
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
