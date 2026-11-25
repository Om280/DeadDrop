import { Search, X } from 'lucide-react'
import { useState } from 'react'
import { Chip, ClaimLabel, Citation, DataTable, FileTypeLabel, MetaList, MetaRow, Quotation, SegmentedControl, SourceList } from '../components/editorial'
import { EmptyState } from '../components/EmptyState'
import { Button, IconButton, Kbd, Progress } from '../components/ui'

const SWATCHES = ['bg', 'surface', 'sunken', 'paper', 'ink', 'ink-2', 'ash', 'rule', 'rule-strong', 'signal', 'signal-wash', 'mineral', 'mineral-wash', 'success', 'warning', 'error', 'marker']
const MODES = [
  ['auto', 'Auto'],
  ['summary', 'Summary'],
  ['detailed', 'Detailed'],
  ['compare', 'Compare'],
  ['off', 'Unavailable'],
] as const
const ROWS = [
  { model: 'Qwen2.5 1.5B', size: '1.12 GB', speed: '90 tok/s', licence: 'Apache-2.0' },
  { model: 'Phi-3.5 mini', size: '2.39 GB', speed: '—', licence: 'MIT' },
]

/** Every shared component in every state, in the current theme (dev fixtures only, sample data). */
export function ComponentGallery() {
  const [mode, setMode] = useState<(typeof MODES)[number][0]>('auto')
  const [source, setSource] = useState(1)
  return (
    <div className="gallery">
      <section aria-label="Type scale">
        <h2 className="caption">Type</h2>
        <p className="t-display">Information, recovered.</p>
        <p className="t-title">Forward and reverse bias</p>
        <p className="t-heading">Your files don’t cover this yet.</p>
        <p className="t-reading measure">Reading text: under forward bias the depletion region narrows and current flows easily through the junction.</p>
        <p>Body text 14 · <strong>emphasis 500</strong></p>
        <p className="t-small">Small 13: snippets and secondary lines</p>
        <p className="caption">Caption small caps 12</p>
        <p className="t-micro">MICRO MONO 11 · 1,117,320,736 B · 13.7 s</p>
        <p className="t-quote">“Under reverse bias the depletion region widens.”</p>
      </section>

      <section aria-label="Colour">
        <h2 className="caption">Colour</h2>
        <ul className="gallery-swatches">
          {SWATCHES.map((s) => (
            <li key={s}>
              <span style={{ background: `var(--${s})` }} />
              <code className="t-micro">--{s}</code>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Controls">
        <h2 className="caption">Controls · hover, focus (Tab), pressed, disabled</h2>
        <div className="gallery-row">
          <Button variant="primary" icon={<Search />}>
            Primary
          </Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Quiet</Button>
          <Button variant="secondary" disabled>
            Disabled
          </Button>
          <Button variant="secondary" size="sm">
            Small
          </Button>
          <IconButton label="Close">
            <X />
          </IconButton>
          <IconButton label="Close (disabled)" disabled>
            <X />
          </IconButton>
          <Kbd>Ctrl K</Kbd>
        </div>
        <div className="gallery-row">
          <SegmentedControl label="Answer style" value={mode} options={MODES} onChange={setMode} disabled={(v) => v === 'off'} />
        </div>
        <div className="gallery-row gallery-progress">
          <Progress label="Determinate" value={0.4} />
          <Progress label="Indeterminate" />
        </div>
      </section>

      <section aria-label="Evidence">
        <h2 className="caption">Evidence · citations, sources, quotation, trust labels</h2>
        <p className="t-reading measure">
          The depletion region narrows under forward bias
          <Citation n={1} label="pn-junction.md, Forward bias" onOpen={() => setSource(1)} active={source === 1} />
          and widens under reverse bias
          <Citation n={2} label="zener.pdf, p. 2" onOpen={() => setSource(2)} active={source === 2} />.
        </p>
        <SourceList
          sources={[
            { n: 1, name: 'pn-junction.md', where: 'EEE / Semester 3 · Forward bias' },
            { n: 2, name: 'zener.pdf', where: 'p. 2' },
          ]}
          active={source}
          onOpen={(s) => setSource(s.n)}
        />
        <Quotation source="pn-junction.md · Reverse bias">Under reverse bias the depletion region widens and only a small leakage current flows.</Quotation>
        <div className="gallery-row">
          <ClaimLabel kind="quoted" />
          <ClaimLabel kind="stated" />
          <ClaimLabel kind="inferred" />
          <FileTypeLabel ext="pdf" />
          <FileTypeLabel ext=".docx" />
          <Chip onClick={() => {}}>depletion region</Chip>
          <Chip>forward bias</Chip>
        </div>
      </section>

      <section aria-label="Data">
        <h2 className="caption">Table and details</h2>
        <DataTable
          caption="Language models"
          rowKey={(r) => r.model}
          rows={ROWS}
          columns={[
            { key: 'model', label: 'Model', render: (r) => r.model },
            { key: 'size', label: 'Download', numeric: true, render: (r) => r.size },
            { key: 'speed', label: 'Speed here', numeric: true, render: (r) => r.speed },
            { key: 'licence', label: 'Licence', render: (r) => r.licence },
          ]}
        />
        <MetaList>
          <MetaRow label="Type">Markdown</MetaRow>
          <MetaRow label="Size" mono>
            487 B
          </MetaRow>
          <MetaRow label="Location" mono>
            D:\Notes\EEE\pn-junction.md
          </MetaRow>
        </MetaList>
        <ul className="gallery-rows">
          <li>Row, resting</li>
          <li className="is-selected">Row, selected</li>
        </ul>
      </section>

      <section aria-label="Empty state">
        <EmptyState title="No supporting evidence was found" actions={<Button variant="secondary">Search file names only</Button>}>
          <p>Searched 8 files in 1 folder. Try other words, or add the folder that holds this topic.</p>
        </EmptyState>
      </section>
    </div>
  )
}
