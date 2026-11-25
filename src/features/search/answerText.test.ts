import { describe, expect, it } from 'vitest'
import { coverageLine, repeatedInClaims, restates } from './answerText'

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

describe('repeated sentences', () => {
  it('treats punctuation, case and plural changes as the same sentence', () => {
    expect(restates('Under forward bias, the depletion region narrows.', 'under forward bias the depletion regions narrow')).toBe(true)
    expect(restates('In short: under reverse bias the depletion region widens.', 'Under reverse bias the depletion region widens.')).toBe(true)
  })

  it('never lets a shorter claim hide a quotation that says more', () => {
    expect(restates('The depletion region widens.', 'Under reverse bias the depletion region widens and only a small leakage current flows.')).toBe(false)
  })

  it('does not merge different statements that share a few words', () => {
    expect(restates('The depletion region widens under reverse bias.', 'The depletion region narrows under forward bias.')).toBe(false)
  })

  it('only matches a claim taken from the same passage', () => {
    const x = [{ text: 'Under reverse bias the depletion region widens.', chunks: [70] }]
    expect(repeatedInClaims(x, [{ text: 'Under reverse bias the depletion region widens.', chunks: [70] }])).toEqual([true])
    expect(repeatedInClaims(x, [{ text: 'Under reverse bias the depletion region widens.', chunks: [71] }])).toEqual([false])
  })
})
