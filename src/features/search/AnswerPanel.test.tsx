// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Answer, GroundedAnswer } from '../../backend/types'
import { AnswerPanel } from './AnswerPanel'

afterEach(cleanup)

const base: Answer = {
  query: 'reverse bias',
  coverage: 'sufficient',
  extract: [{ text: 'Under reverse bias the depletion region widens.', kind: 'stated', cites: [1] }],
  concepts: [{ label: 'depletion region', weight: 1, cites: [1, 2] }],
  citations: [
    { n: 1, documentId: '7', chunkId: 70, name: 'pn-junction.md', path: 'D:\\s\\pn-junction.md', ext: 'md', family: 'text', heading: 'Reverse bias', source: 'text' },
    { n: 2, documentId: '9', chunkId: 91, name: 'zener.pdf', path: 'D:\\s\\zener.pdf', ext: 'pdf', family: 'pdf', page: 2, source: 'text' },
  ],
  tookMs: 41,
}

describe('AnswerPanel', () => {
  it('shows quoted statements whose citation numbers open the cited source and page', () => {
    const onCite = vi.fn()
    render(<AnswerPanel answer={base} loading={false} onCite={onCite} onConcept={() => {}} />)
    expect(screen.getByText(/What your files say, word for word/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Source 1: pn-junction.md, Reverse bias' }))
    expect(onCite).toHaveBeenLastCalledWith(base.citations[0])
    fireEvent.click(screen.getByRole('button', { name: /zener\.pdf/ }))
    expect(onCite).toHaveBeenLastCalledWith(base.citations[1])
    expect(screen.getByText('p. 2')).toBeTruthy()
  })

  it('separates synthesis from quotes and marks unsupported sentences', () => {
    const a: Answer = {
      ...base,
      synthesis: {
        model: 'qwen2.5-3b',
        statements: [
          { text: 'The depletion region widens [1].', kind: 'stated', cites: [1] },
          { text: 'Zener diodes rely on this.', kind: 'inferred', cites: [1, 2] },
          { text: 'Silicon melts at 1414 C.', kind: 'unsupported', cites: [] },
        ],
      },
    }
    const { container } = render(<AnswerPanel answer={a} loading={false} onCite={() => {}} onConcept={() => {}} />)
    expect(screen.getByText(/Synthesis/)).toBeTruthy()
    expect(container.querySelector('.ans-line.is-unsupported')?.textContent).toMatch(/no supporting evidence found/)
    expect(container.querySelectorAll('.ans-line.is-inferred')).toHaveLength(1)
  })

  it('concepts run a new search', () => {
    const onConcept = vi.fn()
    render(<AnswerPanel answer={base} loading={false} onCite={() => {}} onConcept={onConcept} />)
    fireEvent.click(screen.getByRole('button', { name: /depletion region/ }))
    expect(onConcept).toHaveBeenCalledWith('depletion region')
  })

  it('says honestly when the files do not cover the question', () => {
    render(<AnswerPanel answer={{ ...base, coverage: 'insufficient', extract: [], concepts: [], citations: [], coverageDetail: { reason: 'no-evidence', unmatched: [] } }} loading={false} onCite={() => {}} onConcept={() => {}} />)
    expect(screen.getByText(/No supporting evidence was found in the indexed documents/)).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/do not cover|don.t contain|not in your files/i)
  })

  it('shows progress while the answer is prepared', () => {
    render(<AnswerPanel answer={null} loading onCite={() => {}} onConcept={() => {}} />)
    expect(screen.getByRole('progressbar')).toBeTruthy()
  })

  it('does not repeat quotations the generated answer already states (the forward/reverse bias case)', () => {
    const sentences = [
      'Under forward bias the depletion region narrows and current flows easily through the PN junction.',
      'Under reverse bias the depletion region widens and only a small leakage current flows.',
      'A Zener diode is designed to conduct in reverse bias once the breakdown voltage is reached.',
    ]
    const answer: Answer = { ...base, extract: sentences.map((text) => ({ text, kind: 'stated', cites: [1] })) }
    const g: GroundedAnswer = {
      mode: 'compare', model: 'qwen', title: 'Comparison', overview: null, conclusion: null, rejected: [],
      claims: [
        { text: 'Under forward bias, the depletion region narrows and current flows easily through the PN junction.', kind: 'stated', cites: [1] },
        { text: 'Under reverse bias, the depletion region widens and only a small leakage current flows.', kind: 'stated', cites: [1] },
        { text: 'A Zener diode is designed to conduct in reverse bias once the breakdown voltage is reached.', kind: 'stated', cites: [1] },
      ],
      // The generated answer numbers its own citations; [1] here is the same chunk (70) as [1] in the quoted answer.
      citations: [{ ...base.citations[0] }],
      stats: { evidence: 1, documents: 1, promptTokens: 0, outputTokens: 0, ms: 1, tokensPerSecond: 1, verified: true },
    }
    const generated = <ol>{g.claims.map((c) => <li key={c.text}>{c.text}</li>)}</ol>
    const { container } = render(<AnswerPanel answer={answer} loading={false} onCite={() => {}} onConcept={() => {}} generated={generated} generatedResult={g} />)
    expect(screen.queryByText(/word for word/)).toBeNull()
    const norm = (t: string) => t.toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim()
    const shown = [...container.querySelectorAll('li, p')].map((e) => norm(e.textContent ?? '')).filter(Boolean)
    expect(new Set(shown).size).toBe(shown.length)
  })

  it('keeps quotations that the generated answer only paraphrases or takes from another passage', () => {
    const answer: Answer = { ...base, extract: [{ text: 'Under reverse bias the depletion region widens.', kind: 'stated', cites: [1] }] }
    const g = (text: string, chunkId: number): GroundedAnswer => ({
      mode: 'summary', model: 'qwen', title: 'T', overview: null, conclusion: null, rejected: [],
      claims: [{ text, kind: 'stated', cites: [1] }],
      citations: [{ ...base.citations[0], chunkId }],
      stats: { evidence: 1, documents: 1, promptTokens: 0, outputTokens: 0, ms: 1, tokensPerSecond: 1, verified: true },
    })
    const { rerender } = render(<AnswerPanel answer={answer} loading={false} onCite={() => {}} onConcept={() => {}} generatedResult={g('Reverse voltage makes the junction block current.', 70)} />)
    expect(screen.getByText(/word for word/)).toBeTruthy()
    rerender(<AnswerPanel answer={answer} loading={false} onCite={() => {}} onConcept={() => {}} generatedResult={g('Under reverse bias the depletion region widens.', 999)} />)
    expect(screen.getByText(/word for word/)).toBeTruthy()
  })
})
