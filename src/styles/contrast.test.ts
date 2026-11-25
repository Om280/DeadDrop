import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Reads the shipped tokens.css, so a colour change that breaks contrast fails here (acceptance criterion AC-A1).
const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8')

function block(selector: string): Record<string, string> {
  const start = css.indexOf(selector)
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start))
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]))
}

const lum = (hex: string) => {
  const [r, g, b] = (hex.slice(1).match(/../g) ?? []).map((h) => parseInt(h, 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const themes = {
  light: block(":root[data-theme='light']"),
  dark: block(":root[data-theme='dark']"),
  system: block(':root:not([data-theme])'),
}

describe('theme contrast (WCAG 2.x)', () => {
  it('the System dark block is identical to Graphite dark', () => {
    expect(themes.system).toEqual(themes.dark)
  })

  for (const [name, t] of Object.entries(themes).filter(([n]) => n !== 'system')) {
    it(`${name}: body text ≥ 4.5:1 on every reading surface`, () => {
      for (const fg of ['ink', 'ink-2', 'ash', 'mineral', 'success', 'warning', 'error'])
        for (const bg of ['bg', 'surface', 'paper', 'input']) expect(ratio(t[fg], t[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5)
      // Coral is a signal, never body text: as text it must pass on the canvas and sidebar where it appears.
      for (const bg of ['bg', 'surface']) expect(ratio(t.signal, t[bg]), `signal on ${bg}`).toBeGreaterThanOrEqual(4.5)
      expect(ratio(t.ink, t.marker), 'ink on marker').toBeGreaterThanOrEqual(4.5)
      expect(ratio(t.ink, t['signal-wash']), 'ink on signal-wash').toBeGreaterThanOrEqual(4.5)
      expect(ratio(t['signal-ink'], t['signal-fill']), 'text on a primary button').toBeGreaterThanOrEqual(4.5)
      expect(ratio(t['signal-ink'], t['signal-hover']), 'text on a hovered primary button').toBeGreaterThanOrEqual(4.5)
      expect(ratio(t.ink, t.sunken), 'ink on sunken controls').toBeGreaterThanOrEqual(4.5)
    })

    it(`${name}: control boundaries and focus ≥ 3:1`, () => {
      for (const bg of ['bg', 'surface', 'paper']) {
        expect(ratio(t['rule-strong'], bg === 'bg' ? t.bg : t[bg]), `rule-strong on ${bg}`).toBeGreaterThanOrEqual(3)
        expect(ratio(t.signal, t[bg]), `focus ring on ${bg}`).toBeGreaterThanOrEqual(3)
      }
      expect(ratio(t.signal, t.sunken), 'focus ring on sunken').toBeGreaterThanOrEqual(3)
    })
  }
})
