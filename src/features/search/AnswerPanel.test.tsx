// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Answer } from '../../backend/types'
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
})
