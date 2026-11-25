import type { Chunk, Section } from './types.ts'

export const TARGET_CHARS = 1400 // ~350 tokens for English prose
export const OVERLAP_CHARS = 200

/**
 * Document-aware chunking: chunks never cross a page or heading boundary; small neighbouring
 * sections on the same page merge so short paragraphs don't become hundreds of tiny chunks;
 * long sections split on paragraphs, then sentences, with overlap.
 */
export function chunkSections(sections: Section[], target = TARGET_CHARS, overlap = OVERLAP_CHARS): Chunk[] {
  const merged: Section[] = []
  for (const s of sections) {
    const last = merged[merged.length - 1]
    if (last && last.page === s.page && last.source === s.source && last.text.length + s.text.length < target / 2) {
      last.text += '\n\n' + s.text
      last.heading ??= s.heading
    } else merged.push({ ...s })
  }
  const out: Chunk[] = []
  for (const s of merged) {
    for (const content of splitText(s.text, target, overlap)) {
      out.push({ ordinal: out.length, content, page: s.page, heading: s.heading, source: s.source })
    }
  }
  return out
}

export function splitText(text: string, target: number, overlap: number): string[] {
  const t = text.trim()
  if (!t) return []
  if (t.length <= target) return [t]
  const units = t
    .split(/\n\s*\n/)
    .flatMap((p) => (p.length <= target ? [p] : p.match(/[^.!?\n]+[.!?]*\s*|\n/g) ?? [p]))
    .flatMap((u) => (u.length <= target ? [u] : u.match(new RegExp(`[\\s\\S]{1,${target}}`, 'g'))!))
  const chunks: string[] = []
  let cur = ''
  for (const u of units) {
    if (cur && cur.length + u.length + 1 > target) {
      chunks.push(cur.trim())
      cur = cur.slice(Math.max(0, cur.length - overlap)).replace(/^\S*\s/, '') // start overlap on a word
    }
    cur += (cur && !cur.endsWith('\n') ? '\n' : '') + u
  }
  if (cur.trim()) chunks.push(cur.trim())
  return chunks
}
