import { useLayoutEffect, useRef } from 'react'

// The scripted half of the motion foundation; the rules are in motion.css.
const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)'
export const DUR = { fast: 120, base: 180, slow: 240 }
export type Box = Pick<DOMRect, 'x' | 'y' | 'width' | 'height'>

const unsupported = () => !Element.prototype.animate // jsdom
const reduced = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Fades and lifts newly listed elements: the first 8, in order. The rest just appear. */
export function enter(els: Element[]) {
  if (unsupported()) return
  const calm = reduced()
  els.slice(0, 8).forEach((el, i) =>
    el.animate(calm ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], {
      duration: calm ? DUR.fast : DUR.base,
      delay: calm ? 0 : i * 14,
      easing: EASE,
      fill: 'backwards',
    }),
  )
}

/** Slides an element from where it was drawn (`from`, measured before the change) to where it is now. */
export function glide(el: Element, from: Box, duration = DUR.base): Animation | undefined {
  if (unsupported() || reduced()) return
  el.getAnimations().forEach((a) => a.cancel())
  const to = el.getBoundingClientRect()
  const same = (['x', 'y', 'width'] as const).every((k) => Math.abs(from[k] - to[k]) < 1)
  if (!to.width || same) return
  return el.animate(
    [
      { transformOrigin: '0 0', transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width}, ${from.height / to.height})` },
      { transformOrigin: '0 0', transform: 'none' },
    ],
    { duration, easing: EASE },
  )
}

/** Fades a copy of a removed element out where it stood, outside the flow and out of reach. */
export function leave(node: HTMLElement, at: Box, host: HTMLElement, to = 'scale(0.96)', duration = DUR.base) {
  if (unsupported() || reduced()) return
  const copy = node.cloneNode(true) as HTMLElement
  const base = host.getBoundingClientRect()
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  copy.dataset.leaving = ''
  for (const e of [copy, ...copy.querySelectorAll('[id]')]) e.removeAttribute('id')
  Object.assign(copy.style, { position: 'absolute', left: `${at.x - base.x}px`, top: `${at.y - base.y}px`, width: `${at.width}px`, height: `${at.height}px` })
  host.append(copy)
  const out = copy.animate([{ opacity: 1 }, { opacity: 0, transform: to }], { duration: duration * 0.75, easing: EASE, fill: 'forwards' })
  out.onfinish = out.oncancel = () => copy.remove()
  return copy
}

/**
 * On unmount, fades a still copy of the element out towards `to`. The element itself is already gone, so focus,
 * layout and the accessibility tree never wait for it. `alone`: a copy still leaving goes when the next one opens.
 */
export function useLeave<T extends HTMLElement>(to: string, duration: number, alone = false) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    const host = el.parentElement!
    if (alone) host.querySelectorAll(':scope > [data-leaving]').forEach((e) => e.remove())
    return () => {
      const at = el.getBoundingClientRect()
      const keeps = '.preview-scroll, [data-keep-scroll]'
      const scrolled = el.querySelector(keeps)?.scrollTop ?? 0
      // Still connected: React is only re-running effects (StrictMode). Host gone: the whole view went.
      queueMicrotask(() => {
        if (el.isConnected || !host.isConnected) return
        const copy = leave(el, at, host, to, duration)
        copy?.querySelector(keeps)?.scrollTo?.(0, scrolled)
      })
    }
  }, [to, duration, alone])
  return ref
}

/** Brings replaced content in from the side it was reached from: 1 further in, -1 back. */
export function turn(el: Element | null, direction: number) {
  if (!el || !direction || unsupported() || reduced()) return
  el.animate([{ opacity: 0, transform: `translateX(${direction * 16}px)` }, { opacity: 1, transform: 'none' }], { duration: DUR.base, easing: EASE })
}

/** One marker for a group: an absolutely placed child that glides to the element matching `target` when `active` changes. */
export function useIndicator(target: string, active: string) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    const box = el?.parentElement
    if (!el || !box) return
    const place = () => {
      const t = box.querySelector<HTMLElement>(target)
      el.hidden = !t
      if (t) Object.assign(el.style, { left: `${t.offsetLeft}px`, top: `${t.offsetTop}px`, width: `${t.offsetWidth}px`, height: `${t.offsetHeight}px` })
    }
    const from = el.getBoundingClientRect()
    place()
    if (from.width) glide(el, from)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(place)
    for (const e of [box, ...box.children]) if (e !== el) ro.observe(e)
    return () => ro.disconnect()
  }, [target, active])
  return ref
}
