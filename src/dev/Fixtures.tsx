/**
 * DEV ONLY (#/fixtures). Sample data for reviewing the results list, preview and
 * index states. Never imported by production code paths; App loads it lazily
 * behind import.meta.env.DEV, so it is excluded from release builds.
 */
import { useState } from 'react'
import type { IndexState, SearchResult } from '../backend/types'
import { IndexStatus } from '../features/library/IndexStatus'
import { PreviewPanel } from '../features/preview/PreviewPanel'
import { ResultsSection } from '../features/search/SearchWorkspace'
import { toast } from '../components/toastStore'
import { Button } from '../components/ui'
import { ComponentGallery } from './ComponentGallery'
import './Fixtures.css'

const day = 86_400_000
const t = Date.now()
const mk = (s: string, ...terms: string[]) => {
  const highlights: [number, number][] = []
  for (const term of terms) {
    let i = s.toLowerCase().indexOf(term.toLowerCase())
    while (i >= 0) {
      highlights.push([i, i + term.length])
      i = s.toLowerCase().indexOf(term.toLowerCase(), i + 1)
    }
  }
  return { text: s, highlights }
}

const SAMPLE: SearchResult[] = [
  {
    documentId: 'f1',
    path: 'D:\\Study\\Semester 3\\BECE102\\Lectures\\Lecture 09 — Field-effect transistors.pdf',
    name: 'Lecture 09 — Field-effect transistors.pdf',
    ext: 'pdf',
    family: 'pdf',
    sizeBytes: 2_480_000,
    modifiedAt: t - 40 * day,
    indexedAt: t - 2 * day,
    pageCount: 38,
    chunkCount: 112,
    retrievers: { semantic: true, keyword: true, filename: false },
    confidence: 'strong',
    passages: [
      { ...mk('…the key difference between a BJT and a MOSFET is that the MOSFET is voltage-controlled, drawing almost no gate current, while the BJT is current-controlled through its base…', 'BJT', 'MOSFET'), page: 14, source: 'text' },
      { ...mk('Table 9.2 compares BJT and MOSFET switching speed, input impedance and thermal stability for the circuits in Lab 6.', 'BJT', 'MOSFET'), page: 17, source: 'text' },
      { ...mk('Summary: choose a MOSFET for high input impedance; a BJT where linear gain matters more.', 'BJT', 'MOSFET'), page: 31, source: 'text' },
    ],
  },
  {
    documentId: 'f2',
    path: 'D:\\Study\\Notes\\electronics-revision.md',
    name: 'electronics-revision.md',
    ext: 'md',
    family: 'text',
    sizeBytes: 18_400,
    modifiedAt: t - 9 * day,
    indexedAt: t - 2 * day,
    chunkCount: 14,
    retrievers: { semantic: true, keyword: true, filename: false },
    confidence: 'strong',
    passages: [{ ...mk('## Transistors — BJT vs MOSFET. MOSFET: gate is insulated, so input current ≈ 0. BJT: needs base current.', 'BJT', 'MOSFET'), heading: 'Transistors', source: 'text' }],
  },
  {
    documentId: 'f3',
    path: 'C:\\Users\\me\\Pictures\\Screenshots\\Screenshot 2026-03-02 221814.png',
    name: 'Screenshot 2026-03-02 221814.png',
    ext: 'png',
    family: 'image',
    sizeBytes: 412_000,
    modifiedAt: t - 3 * day,
    indexedAt: t - 2 * day,
    chunkCount: 1,
    retrievers: { semantic: true, keyword: false, filename: false },
    confidence: 'strong',
    passages: [{ ...mk('N-channel MOSFET  Vgs  Vds  Id  — enhancement mode characteristic curve', 'MOSFET'), source: 'ocr' }],
  },
  {
    documentId: 'f4',
    path: 'D:\\Projects\\circuit-sim\\src\\models\\transistor.py',
    name: 'transistor.py',
    ext: 'py',
    family: 'code',
    sizeBytes: 6_900,
    modifiedAt: t - 120 * day,
    indexedAt: t - 2 * day,
    chunkCount: 6,
    retrievers: { semantic: false, keyword: true, filename: true },
    confidence: 'weak',
    passages: [{ ...mk('class Mosfet(Transistor):  # threshold-voltage model, see BJT for comparison', 'Mosfet', 'BJT'), heading: 'class Mosfet', source: 'text' }],
  },
]

const STATES: IndexState[] = [
  { kind: 'empty' },
  { kind: 'pending', folders: 2 },
  { kind: 'running', folders: 2, done: 1204, total: 3980, current: 'D:\\Study\\Semester 3\\BECE102\\Lectures\\Lecture 09.pdf' },
  { kind: 'paused', folders: 2, done: 1204, total: 3980 },
  { kind: 'ready', folders: 2, files: 3980 },
  { kind: 'error', folders: 2, message: 'D:\\Archive is not readable (access denied).' },
]

export default function Fixtures() {
  const [sel, setSel] = useState<string | null>('f1')
  const selected = SAMPLE.find((r) => r.documentId === sel) ?? null
  return (
    <div className="fx">
      <div className="fx-banner mono">Design fixtures · sample data for layout review · not your files · dev builds only</div>
      <div className="fx-grid">
        <div className="fx-list">
          <ComponentGallery />
          <ResultsSection query="difference between a BJT and MOSFET" results={SAMPLE} tookMs={38} selectedId={sel} onSelect={setSel} />
          <h2 className="label fx-h">Index states</h2>
          <div className="fx-states">
            {STATES.map((s) => (
              <div key={s.kind} className="fx-state">
                <IndexStatus state={s} />
              </div>
            ))}
          </div>
          <h2 className="label fx-h">Toasts and buttons</h2>
          <div className="fx-row">
            <Button variant="primary" onClick={() => toast({ tone: 'ok', title: 'Folder added', body: 'Lectures — 3,980 supported files found.' })}>
              Show toast
            </Button>
            <Button variant="secondary" onClick={() => toast({ tone: 'warn', title: 'Skipped 3 files', body: 'Larger than the 200 MB extraction limit.' })}>
              Warning
            </Button>
            <Button variant="ghost" onClick={() => toast({ tone: 'error', title: 'Extraction failed', body: 'thesis-final.pdf: file is encrypted.' })}>
              Error
            </Button>
          </div>
        </div>
        {selected && <PreviewPanel key={selected.documentId} result={selected} onClose={() => setSel(null)} />}
      </div>
    </div>
  )
}
