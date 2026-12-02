import { describe, expect, it } from 'vitest'
import type { FileReason, FileResult } from '../../backend/types'
import { combine } from './fileSearch'

const f = (id: string, confidence: 'strong' | 'weak' = 'weak', reason: FileReason = 'semantic') => ({ documentId: id, confidence, reasons: [reason] }) as FileResult
const p = (id: string, confidence: 'strong' | 'weak' = 'weak') => f(id, confidence, 'visual')
const ids = (l: FileResult[]) => l.map((x) => x.documentId)

describe('combine', () => {
  it('puts each model’s confident matches first, then alternates by position', () => {
    expect(ids(combine([f('a', 'strong'), f('b'), f('c')], [p('x'), p('y')], 'both'))).toEqual(['a', 'x', 'b', 'y', 'c'])
    expect(ids(combine([f('a')], [p('x', 'strong')], 'both'))).toEqual(['x', 'a'])
  })

  it('merges a file found both ways into one row, at its better position', () => {
    const [first, second] = combine([f('a'), f('z')], [p('z'), p('b')], 'both')
    expect([first.documentId, second.documentId]).toEqual(['a', 'z'])
    expect(second.reasons).toEqual(['semantic', 'visual'])
  })

  it('never moves what was already listed when the other search answers', () => {
    const shown = [p('x'), p('y')]
    const later = [f('a', 'strong'), f('y', 'strong')]
    expect(ids(combine([], shown, 'pictures'))).toEqual(['x', 'y'])
    expect(ids(combine(later, shown, 'pictures'))).toEqual(['x', 'y', 'a'])
    expect(ids(combine([f('a'), f('b')], [p('x', 'strong'), p('b', 'strong')], 'related'))).toEqual(['a', 'b', 'x'])
  })
})
