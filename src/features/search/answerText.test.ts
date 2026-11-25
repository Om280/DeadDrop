import { describe, expect, it } from 'vitest'
import { coverageLine } from './answerText'

describe('coverage line', () => {
  it('speaks about the question only and never claims the files lack something', () => {
    const lines = [
      coverageLine({ coverage: 'sufficient', coverageDetail: { reason: 'covered', unmatched: [] } }, 1),
      coverageLine({ coverage: 'partial', coverageDetail: { reason: 'unmatched-terms', unmatched: ['germanium'] } }, 3),
      coverageLine({ coverage: 'partial', coverageDetail: { reason: 'loose-matches', unmatched: [] } }, 3),
      coverageLine({ coverage: 'insufficient', coverageDetail: { reason: 'no-evidence', unmatched: [] } }, 0),
    ]
    expect(lines).toEqual([
      'Grounded in 1 passage',
      'Partly covered: no supporting evidence was found for “germanium” in the indexed documents',
      'Partly covered: the closest passages match the question only loosely',
      'No supporting evidence was found in the indexed documents',
    ])
    for (const l of lines) expect(l).not.toMatch(/do not cover|don.t contain|not in your files|relying|stated|inferred/i)
  })

  it('lists several unmatched terms', () => {
    expect(coverageLine({ coverage: 'partial', coverageDetail: { reason: 'unmatched-terms', unmatched: ['leakage', 'current'] } }, 2)).toMatch(/“leakage” or “current”/)
  })
})
