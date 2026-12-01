// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GenerationJob, LlmStatus } from '../../backend/types'

const rpc = vi.hoisted(() => ({ status: null as unknown, job: null as unknown, calls: [] as [string, unknown][] }))
vi.mock('../../backend', () => ({
  call: async (method: string, params?: unknown) => {
    rpc.calls.push([method, params])
    if (method === 'llm.status') return rpc.status
    if (method === 'generate.start') return 'job-1'
    if (method === 'generate.get') return rpc.job
    return true
  },
}))
const { GeneratedAnswer } = await import('./GeneratedAnswer')

afterEach(() => {
  cleanup()
  rpc.calls = []
})

const status = (state: LlmStatus['state'], active: string | null = 'qwen'): LlmStatus => ({
  active,
  state,
  installing: null,
  backend: 'cpu',
  hardware: { os: 'win32', cpu: { model: 'x', threads: 8 }, ramTotalGB: 16, ramFreeGB: 8, diskFreeGB: 100, gpu: null, gpuPending: false },
  models: [{ id: 'qwen', name: 'Qwen2.5 1.5B Instruct', tier: 'light', params: '1.5B', quant: 'Q4_K_M', licence: 'Apache-2.0', licenceUrl: '', description: '', ramGB: 2.2, contextSize: 8192, sizeBytes: 1, revision: 'r', installed: true, measuredTokPerSec: 14, fit: 'recommended', reasons: [] }],
  storageBytes: 1,
})
const cite = (n: number, name: string, page?: number) => ({ n, documentId: String(n), chunkId: n, name, path: name, ext: 'md', family: 'text' as const, source: 'text' as const, ...(page ? { page } : {}) })
const done: GenerationJob = {
  id: 'job-1',
  query: 'compare bias',
  mode: 'compare',
  state: 'done',
  tokens: 300,
  result: {
    mode: 'compare',
    model: 'qwen',
    title: 'Forward and reverse bias',
    overview: { text: 'Bias sets the width of the depletion region.', kind: 'inferred', cites: [1, 2] },
    claims: [
      { text: 'Under reverse bias the depletion region widens.', kind: 'stated', cites: [2], quote: { text: 'only a small leakage current flows', n: 2 } },
      { text: 'The threshold is $V_F \\approx 0.7$ V.', kind: 'inferred', cites: [1] },
    ],
    comparison: { subjects: ['Forward bias', 'Reverse bias'], rows: [{ aspect: 'Depletion region', cells: [{ subject: 'Forward bias', text: 'Narrows', cites: [1] }, { subject: 'Reverse bias', text: 'Widens', cites: [2] }] }] },
    conclusion: null,
    rejected: [{ text: 'Diodes were invented in 1874.', reason: 'number not in the cited passages (1874)' }],
    citations: [cite(1, 'pn.md'), cite(2, 'zener.pdf', 2)],
    stats: { evidence: 2, documents: 2, promptTokens: 300, outputTokens: 300, ms: 4200, tokensPerSecond: 14, verified: true },
  },
}

describe('GeneratedAnswer', () => {
  it('points to Settings when no model is installed, and generates nothing', async () => {
    rpc.status = status('not_installed', null)
    render(<GeneratedAnswer query="q" onCite={() => {}} />)
    await screen.findByText(/Install one in Settings/)
    expect(rpc.calls.some(([m]) => m === 'generate.start')).toBe(false)
  })

  it('renders the validated answer: stated vs inferred, table, math, citations, removed statements', async () => {
    rpc.status = status('installed')
    rpc.job = done
    const onCite = vi.fn()
    const { container } = render(<GeneratedAnswer query="compare bias" onCite={onCite} />)
    await screen.findByText('Forward and reverse bias')
    expect(container.querySelector('.gen-claim.is-stated .gen-kind')?.textContent).toBe('Stated')
    expect(container.querySelector('.gen-claim.is-inferred .gen-kind')?.textContent).toBe('Inferred')
    expect(container.querySelector('.katex')).toBeTruthy() // math rendered
    expect(screen.getByRole('columnheader', { name: 'Reverse bias' })).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: 'Aspect' })).toBeTruthy()
    for (const th of document.querySelectorAll('.gen-table th')) expect(th.getAttribute('scope')).toMatch(/^(col|row)$/)
    fireEvent.click(screen.getAllByRole('button', { name: /Source 2: zener\.pdf, p\. 2/ })[0])
    expect(onCite).toHaveBeenCalledWith(expect.objectContaining({ name: 'zener.pdf', page: 2 }))
    fireEvent.click(screen.getByRole('button', { name: /1 statement removed/ }))
    expect(screen.getByText(/number not in the cited passages/)).toBeTruthy()
  })

  it('shows progress and can stop a running generation; nothing unvalidated is displayed', async () => {
    rpc.status = status('ready')
    rpc.job = { id: 'job-1', query: 'q', mode: 'detailed', state: 'generating', tokens: 42 } satisfies GenerationJob
    render(<GeneratedAnswer query="q" onCite={() => {}} />)
    await screen.findByText(/Writing · 42 tokens/)
    expect(screen.queryByRole('article')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Stop/ }))
    await waitFor(() => expect(rpc.calls).toContainEqual(['generate.cancel', { id: 'job-1' }]))
  })

  it('abstains honestly and reports errors without hiding the quotes', async () => {
    rpc.status = status('installed')
    rpc.job = { id: 'job-1', query: 'q', mode: 'detailed', state: 'abstained', tokens: 0, note: 'Your indexed files do not contain enough relevant material to answer this.' } satisfies GenerationJob
    const { unmount } = render(<GeneratedAnswer query="q" onCite={() => {}} />)
    await screen.findByText(/Nothing was generated/)
    unmount()
    rpc.job = { id: 'job-1', query: 'q2', mode: 'detailed', state: 'error', tokens: 0, error: 'Not enough memory' } satisfies GenerationJob
    render(<GeneratedAnswer query="q2" onCite={() => {}} />)
    await screen.findByText(/could not answer \(Not enough memory\). The quoted passages below are unaffected/)
  })

  it('changing the style starts a generation in that mode', async () => {
    rpc.status = status('installed')
    rpc.job = done
    render(<GeneratedAnswer query="compare bias" onCite={() => {}} />)
    await screen.findByText('Forward and reverse bias')
    fireEvent.click(screen.getByRole('radio', { name: 'Explain simply' }))
    await waitFor(() => expect(rpc.calls).toContainEqual(['generate.start', { query: 'compare bias', mode: 'simple' }]))
  })

  it('has no native menu: every style is a radio, and arrow keys start nothing', async () => {
    rpc.status = status('installed')
    rpc.job = done
    render(<GeneratedAnswer query="compare bias" onCite={() => {}} />)
    await screen.findByText('Forward and reverse bias')
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.getByRole('radio', { name: 'Topic overview' })).toBeTruthy()
    const before = rpc.calls.length
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Explain simply' }), { key: 'ArrowDown' })
    expect(rpc.calls.length).toBe(before)
  })

  it('announces phase and outcome only, in one persistent status', async () => {
    rpc.status = status('ready')
    rpc.job = { id: 'job-1', query: 'q', mode: 'detailed', state: 'generating', tokens: 42 } satisfies GenerationJob
    const { unmount } = render(<GeneratedAnswer query="q" onCite={() => {}} />)
    await screen.findByText(/Writing · 42 tokens/)
    const live = screen.getByRole('status')
    expect(live.textContent).toBe('Writing')
    unmount()
    rpc.job = done
    render(<GeneratedAnswer query="compare bias" onCite={() => {}} />)
    await screen.findByText('Forward and reverse bias')
    expect(screen.getByRole('status').textContent).toBe('Answer ready')
  })
})
