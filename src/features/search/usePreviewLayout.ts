import { useEffect, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { createPersistedStore, useStore } from '../../lib/store'

export const PREVIEW_MIN = 320
export const PREVIEW_MAX = 560
/** The results column (answer, list) never gets narrower than this; below it the preview overlays instead. */
export const READING_MIN = 720 // ≥ 600 px of answer text after the results column's padding and rank gutter (measured at 1280)

const widthStore = createPersistedStore<number>('deaddrop.previewWidth', 400, (v): v is number => typeof v === 'number' && v >= PREVIEW_MIN && v <= PREVIEW_MAX)

/** Preview width the space allows: the stored choice, clamped so the reading column keeps READING_MIN. */
export function previewLayout(container: number, wanted: number): { width: number; docked: boolean } {
  const room = container - READING_MIN
  if (room < PREVIEW_MIN) return { width: Math.min(wanted, PREVIEW_MAX), docked: false }
  return { width: Math.max(PREVIEW_MIN, Math.min(wanted, PREVIEW_MAX, room)), docked: true }
}

/**
 * Docked or overlaid, and resizable from its left edge by pointer or keyboard (arrows ±16 px,
 * Home/End for the limits). The width is remembered per user.
 */
export function usePreviewLayout() {
  const [el, ref] = useState<HTMLDivElement | null>(null)
  const [container, setContainer] = useState(0)
  const wanted = useStore(widthStore)
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setContainer(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  const { width, docked } = previewLayout(container || innerWidth - 232, wanted) // before the results mount: window minus the sidebar
  const max = docked ? Math.min(PREVIEW_MAX, container - READING_MIN) : PREVIEW_MAX
  const set = (w: number) => widthStore.set(Math.round(Math.max(PREVIEW_MIN, Math.min(max, w))))

  const handle = {
    role: 'separator',
    'aria-orientation': 'vertical' as const,
    'aria-label': 'Resize preview',
    'aria-valuemin': PREVIEW_MIN,
    'aria-valuemax': max,
    'aria-valuenow': width,
    tabIndex: 0,
    onKeyDown: (e: KeyboardEvent) => {
      const step = { ArrowLeft: 16, ArrowRight: -16 }[e.key]
      if (step) set(width + step)
      else if (e.key === 'Home') set(PREVIEW_MIN)
      else if (e.key === 'End') set(max)
      else return
      e.preventDefault()
    },
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      e.preventDefault()
      const right = el!.getBoundingClientRect().right
      const target = e.currentTarget
      target.setPointerCapture(e.pointerId)
      const move = (m: globalThis.PointerEvent) => set(right - m.clientX)
      const up = () => {
        target.removeEventListener('pointermove', move)
        target.removeEventListener('pointerup', up)
      }
      target.addEventListener('pointermove', move)
      target.addEventListener('pointerup', up)
    },
  }
  return { ref, width, docked, handle }
}
