import { describe, expect, it } from 'vitest'
import { previewLayout } from './usePreviewLayout'

describe('preview layout', () => {
  it('docks beside a reading column of at least 720 px, shrinking the preview first', () => {
    expect(previewLayout(1688, 400)).toEqual({ width: 400, docked: true }) // 1920 window
    expect(previewLayout(1048, 400)).toEqual({ width: 328, docked: true }) // 1280 window: the preview yields
    expect(previewLayout(1208, 560)).toEqual({ width: 488, docked: true }) // 1440 window, wide preview
  })

  it('overlays when even the narrowest preview would squeeze the text', () => {
    expect(previewLayout(1000, 400)).toEqual({ width: 400, docked: false })
  })

  it('never goes outside 320–560 px', () => {
    expect(previewLayout(3000, 900).width).toBe(560)
    expect(previewLayout(3000, 100).width).toBe(320)
  })
})
