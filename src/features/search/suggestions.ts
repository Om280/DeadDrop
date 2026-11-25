import type { HistoryEntry } from './history'

export type Suggestion =
  | { kind: 'history'; query: string; at: number }
  | { kind: 'prompt'; query: string }
  | { kind: 'submit'; query: string }

/** Phrasing prompts: examples of how to ask, never presented as results. */
export const PROMPTS = [
  'notes where I studied partial differential equations',
  'that screenshot with a Zener diode circuit',
  'the PDF where I read about memory management',
  'the Python file I wrote for sorting',
]

/**
 * Empty input: recent searches, then phrasing prompts.
 * Typed input: an explicit "search for" row, then history matches (prefix matches first).
 */
export function buildSuggestions(input: string, history: readonly HistoryEntry[], max = 6): Suggestion[] {
  const q = input.trim().toLowerCase()
  if (!q) {
    const recent = history.slice(0, 4).map((h) => ({ kind: 'history' as const, query: h.query, at: h.at }))
    const seen = new Set(recent.map((r) => r.query.toLowerCase()))
    const prompts = PROMPTS.filter((p) => !seen.has(p.toLowerCase()))
      .slice(0, Math.max(0, max - recent.length))
      .map((query) => ({ kind: 'prompt' as const, query }))
    return [...recent, ...prompts]
  }
  const starts = (h: HistoryEntry) => Number(h.query.toLowerCase().startsWith(q))
  const matches = history
    .filter((h) => h.query.toLowerCase().includes(q) && h.query.toLowerCase() !== q)
    .sort((a, b) => starts(b) - starts(a))
    .slice(0, max - 1)
    .map((h) => ({ kind: 'history' as const, query: h.query, at: h.at }))
  return [{ kind: 'submit', query: input.trim() }, ...matches]
}
