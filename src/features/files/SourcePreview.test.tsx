// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileResult, RegionPage } from '../../backend/types'

const b = vi.hoisted(() => ({ findRegions: vi.fn(), sourcePreview: vi.fn(), ocr: 'ready' }))
vi.mock('../../backend', () => ({ isDesktop: true, checkOpen: () => ({ ok: true }), findRegions: b.findRegions, sourcePreview: b.sourcePreview, readerLayout: async () => ({ pages: [] }) }))
vi.mock('../library/folders', () => ({ useCoreStatus: () => ({ ocr: { state: b.ocr } }) }))
const { SourcePreview } = await import('./SourcePreview')
const { around, hasPreview, reasonLine } = await import('./fileSearch')

const file = (o: Partial<FileResult> = {}): FileResult => ({
  documentId: '1', uid: 'u1', path: 'C:\\a\\shot.png', name: 'shot.png', ext: 'png', family: 'image', sizeBytes: 1, modifiedAt: 1, createdAt: null, content: 'indexed', reasons: ['content'], confidence: 'strong', ...o,
})
const quad = [100, 200, 300, 200, 300, 220, 100, 220]
const page = (n: number, ...lines: [string, number][]): RegionPage => ({ page: n, width: 800, height: 600, regions: lines.map(([text, match]) => ({ text, match, confidence: 0.9, quad })) })
const picture = { data: 'AAAA', width: 400, height: 300, scale: 0.5 }

beforeEach(() => {
  b.ocr = 'ready'
  b.findRegions.mockReset().mockResolvedValue([])
  b.sourcePreview.mockReset().mockResolvedValue(picture)
})
afterEach(cleanup)

describe('the original picture', () => {
  it('marks only the lines that match, shows them close up and as text, and says they are a reading', async () => {
    b.findRegions.mockResolvedValue([page(1, ['Error 5', 0], ['Denied', 1], ['Access is denied', 2])])
    const { container } = render(<SourcePreview file={file()} query="denied" />)
    const whole = await screen.findByRole('img', { name: 'shot.png' })
    expect(whole.getAttribute('viewBox')).toBe('0 0 800 600')
    expect(whole.querySelectorAll('.src-mark')).toHaveLength(2)
    expect(screen.getAllByRole('img')).toHaveLength(1) // the close view repeats the list, so it is not announced
    expect(container.querySelector('.is-close polygon')!.getAttribute('points')).toBe('300 223 100 223') // underlined
    expect(screen.getByText('Access is denied')).toBeTruthy()
    expect(screen.queryByText('Error 5')).toBeNull()
    expect(screen.getByText(/^Outlined text was recognised in the image, so it may contain mistakes/)).toBeTruthy()
    expect(container.querySelector('image')!.getAttribute('href')).toBe('data:image/jpeg;base64,AAAA')
    expect(b.sourcePreview).toHaveBeenCalledWith('u1', 1)
  })

  it('opens a PDF at the page that matched', async () => {
    const pdf = file({ ext: 'pdf', family: 'pdf', name: 'scan.pdf' })
    b.findRegions.mockResolvedValue([page(1, ['a word', 1]), page(4, ['the words', 2])])
    render(<SourcePreview file={pdf} query="words" />)
    await screen.findByRole('img', { name: 'scan.pdf, page 4' })
    expect(b.sourcePreview).toHaveBeenCalledWith('u1', 4)
    cleanup()
    render(<SourcePreview file={{ ...pdf, snippet: { text: '', highlights: [], page: 2 } }} query="words" />)
    await screen.findByRole('img', { name: 'scan.pdf, page 2' })
  })

  it('without recognised text shows the picture alone, sized from the picture itself', async () => {
    render(<SourcePreview file={file()} query="" />)
    expect((await screen.findByRole('img')).getAttribute('viewBox')).toBe('0 0 800 600')
    expect(screen.queryByText(/mistakes/)).toBeNull()
  })

  it('says so when it cannot be shown, and when recognition is not installed', async () => {
    b.sourcePreview.mockRejectedValue(new Error('damaged'))
    b.findRegions.mockResolvedValue([page(1, ['still readable', 1])])
    b.ocr = 'missing'
    render(<SourcePreview file={file({ content: 'skipped' })} query="" />)
    expect(await screen.findByText('This file cannot be shown here.')).toBeTruthy()
    expect(screen.getByText('still readable')).toBeTruthy()
    expect(screen.getByText(/Install text recognition in Settings/)).toBeTruthy()
  })

  it('draws only the file that stays selected, and ignores a late answer for another', async () => {
    let late!: (v: typeof picture) => void
    b.sourcePreview.mockImplementationOnce(() => new Promise((r) => (late = r)))
    const { rerender } = render(<SourcePreview key="1" file={file()} query="" />)
    rerender(<SourcePreview key="2" file={file({ uid: 'u2', name: 'two.png' })} query="" />)
    rerender(<SourcePreview key="3" file={file({ uid: 'u3', name: 'three.png' })} query="" />)
    await waitFor(() => expect(b.sourcePreview).toHaveBeenCalledTimes(1))
    expect(b.sourcePreview).toHaveBeenCalledWith('u3', 1)
    rerender(<SourcePreview key="4" file={file({ uid: 'u4', name: 'four.png' })} query="" />)
    late(picture)
    expect(await screen.findByRole('img', { name: 'four.png' })).toBeTruthy()
  })

  it('keeps the close view around the line and inside the page', () => {
    expect(around({ width: 800, height: 600 }, quad)).toEqual({ x: 80, y: 180, w: 240, h: 60 })
    const corner = around({ width: 800, height: 600 }, [0, 0, 20, 0, 20, 10, 0, 10])
    expect(corner).toMatchObject({ x: 0, y: 0 })
    const wide = around({ width: 800, height: 20 }, [0, 0, 800, 0, 800, 20, 0, 20])
    expect(wide).toEqual({ x: 0, y: 0, w: 800, h: 20 })
  })

  it('offers pictures and PDFs only', () => {
    expect([file(), file({ ext: 'pdf' }), file({ ext: 'svg' }), file({ ext: 'txt' })].map(hasPreview)).toEqual([true, true, false, false])
  })
})

describe('reasons for recognised text', () => {
  const ocr = { text: 'x', highlights: [] as [number, number][], source: 'ocr' as const }
  it('never call it the file’s own text', () => {
    expect(reasonLine(file({ snippet: ocr }))).toBe('Recognised text has your words')
    expect(reasonLine(file({ snippet: ocr, reasons: ['phrase'] }))).toBe('Recognised text has the phrase')
    expect(reasonLine(file({ snippet: ocr, reasons: ['content-some'] }))).toBe('Recognised text has some of your words')
    expect(reasonLine(file({ snippet: ocr, reasons: ['name-exact', 'content'] }))).toBe('Name matches exactly · Recognised text has your words')
    expect(reasonLine(file({ snippet: { text: 'x', highlights: [] } }))).toBe('Text contains your words')
  })
})
