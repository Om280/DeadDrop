import { describe, expect, it } from 'vitest'
import { previewLayout } from './usePreviewLayout'

describe('preview layout', () => {
  it('docks beside a reading column of at least 640 px, shrinking the preview first', () => {
    expect(previewLayout(1688, 400)).toEqual({ width: 400, docked: true }) // 1920 window
    expect(previewLayout(1048, 400)).toEqual({ width: 400, docked: true }) // 1280 window
    expect(previewLayout(1048, 560)).toEqual({ width: 408, docked: true }) // wide preview yields to the text
  })

  it('overlays when even the narrowest preview would squeeze the text', () => {
    expect(previewLayout(900, 400)).toEqual({ width: 400, docked: false })
  })

  it('never goes outside 320–560 px', () => {
    expect(previewLayout(3000, 900).width).toBe(560)
    expect(previewLayout(3000, 100).width).toBe(320)
  })
})
