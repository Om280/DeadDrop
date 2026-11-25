export type Range = readonly [start: number, end: number]
export interface Segment {
  text: string
  match: boolean
}

/**
 * Splits text into plain and matched segments. Ranges come from the search engine
 * (FTS5 offsets), may overlap or be unsorted, and are clamped to the text.
 */
export function segments(text: string, ranges: readonly Range[]): Segment[] {
  const clean = ranges
    .map(([s, e]) => [Math.max(0, s), Math.min(text.length, e)] as const)
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const [s, e] of clean) {
    const last = merged[merged.length - 1]
    if (last && s <= last[1]) last[1] = Math.max(last[1], e)
    else merged.push([s, e])
  }
  const out: Segment[] = []
  let at = 0
  for (const [s, e] of merged) {
    if (s > at) out.push({ text: text.slice(at, s), match: false })
    out.push({ text: text.slice(s, e), match: true })
    at = e
  }
  if (at < text.length) out.push({ text: text.slice(at), match: false })
  return out
}
