// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const thumbnail = vi.hoisted(() => vi.fn())
vi.mock('../../backend', () => ({ thumbnail }))
const { Thumbnail } = await import('./Thumbnail')

const observers: { fire: (on: boolean) => void }[] = []
const watch = () => {
  globalThis.IntersectionObserver = class {
    constructor(cb: (e: { isIntersecting: boolean }[]) => void) {
      observers.push({ fire: (on) => cb([{ isIntersecting: on }]) })
    }
    observe() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver
}
afterEach(() => {
  cleanup()
  thumbnail.mockReset()
  observers.length = 0
  // @ts-expect-error restore the jsdom default: no observer
  delete globalThis.IntersectionObserver
})

describe('Thumbnail', () => {
  it('loads once, only when it is near the screen, in a hidden box that is there before the picture', async () => {
    watch()
    thumbnail.mockResolvedValue({ data: 'AAAA', width: 90, height: 60, scale: 0.1 })
    const { container } = render(<Thumbnail uid="near-1" version={1} />)
    const box = container.querySelector('.fs-thumb')!
    expect(box.getAttribute('aria-hidden')).toBe('true')
    expect(thumbnail).not.toHaveBeenCalled()
    await act(async () => observers[0].fire(false))
    expect(thumbnail).not.toHaveBeenCalled()
    await act(async () => observers[0].fire(true))
    await act(async () => observers[0].fire(true))
    expect(thumbnail).toHaveBeenCalledExactlyOnceWith('near-1')
    const img = box.querySelector('img')!
    expect(img.getAttribute('alt')).toBe('')
    expect(img.getAttribute('width')).toBe('90')
    expect(img.getAttribute('height')).toBe('60')
    expect(img.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA')
  })

  it('loads straight away where there is no observer, and asks again for the same file only after a failure', async () => {
    thumbnail.mockRejectedValueOnce(new Error('no')).mockResolvedValue({ data: 'BBBB', width: 1, height: 1, scale: 1 })
    const first = render(<Thumbnail uid="plain-1" version={1} />)
    await act(async () => {})
    expect(first.container.querySelector('img')).toBeNull() // nothing drawn
    expect(first.container.querySelector('.fs-thumb')).toBeNull() // and no empty box left behind
    first.unmount()
    const second = render(<Thumbnail uid="plain-1" version={1} />)
    await act(async () => {})
    expect(second.container.querySelector('img')).toBeTruthy()
    second.unmount()
    render(<Thumbnail uid="plain-1" version={1} />)
    await act(async () => {})
    expect(thumbnail).toHaveBeenCalledTimes(2)
  })
})
