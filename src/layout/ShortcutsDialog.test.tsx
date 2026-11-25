// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SHORTCUTS } from '../lib/shortcuts'
import { ShortcutsDialog } from './ShortcutsDialog'

afterEach(cleanup)

describe('ShortcutsDialog', () => {
  it('lists every shortcut under a labelled heading and closes from its button', () => {
    const onClose = vi.fn()
    render(<ShortcutsDialog open onClose={onClose} />)
    expect(screen.getByText('Keyboard', { selector: 'h2' })).toBeTruthy()
    for (const [, what] of SHORTCUTS) expect(screen.getByText(what, { selector: 'dd' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close', hidden: true }))
    expect(onClose).toHaveBeenCalled()
  })
})
