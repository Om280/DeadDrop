// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'

// The desktop branch of watchFileDrops: the only drop code that runs in the real app.
const t = vi.hoisted(() => {
  const state = { handler: undefined as undefined | ((e: { payload: Record<string, unknown> }) => void), unlisten: vi.fn(), resolve: undefined as undefined | (() => void) }
  Object.assign(globalThis, { __TAURI_INTERNALS__: {} })
  return state
})
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: (h: (e: { payload: Record<string, unknown> }) => void) => {
      t.handler = h
      return new Promise((resolve) => (t.resolve = () => resolve(t.unlisten)))
    },
  }),
}))
const { watchFileDrops } = await import('./index')
const settle = () => new Promise((r) => setTimeout(r, 0))

describe('watchFileDrops in the desktop app', () => {
  it('maps dragging to the overlay and passes the dropped paths, until stopped', async () => {
    const seen: unknown[] = []
    const stop = watchFileDrops((e) => seen.push(e))
    await vi.waitFor(() => expect(t.resolve).toBeDefined())
    t.resolve!()
    await settle()
    for (const payload of [{ type: 'enter', paths: ['C:\\a'] }, { type: 'over' }, { type: 'leave' }, { type: 'drop', paths: ['C:\\a.pdf'] }]) t.handler!({ payload })
    expect(seen).toEqual([{ type: 'over' }, { type: 'over' }, { type: 'leave' }, { type: 'drop', paths: ['C:\\a.pdf'] }])
    stop()
    expect(t.unlisten).toHaveBeenCalledTimes(1)
    t.handler!({ payload: { type: 'over' } })
    expect(seen).toHaveLength(4) // nothing after cleanup
  })

  it('still unsubscribes when cleaned up before the subscription resolves', async () => {
    t.unlisten.mockClear()
    t.resolve = undefined
    watchFileDrops(() => {})()
    await vi.waitFor(() => expect(t.resolve).toBeDefined())
    expect(t.unlisten).not.toHaveBeenCalled()
    t.resolve!()
    await vi.waitFor(() => expect(t.unlisten).toHaveBeenCalledTimes(1))
  })
})
