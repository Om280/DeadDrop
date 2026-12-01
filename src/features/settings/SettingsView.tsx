import { useNow } from '../../lib/useNow'
import { FolderPlus, X } from 'lucide-react'
import type { ReactNode } from 'react'
import type { BackendInfo } from '../../backend/types'
import { Button, IconButton, Kbd } from '../../components/ui'
import { formatDate } from '../../lib/format'
import { call } from '../../backend'
import { Progress } from '../../components/ui'
import { formatCount } from '../../lib/format'
import { refreshStatus, removeFolder, useCoreStatus, useFolders } from '../library/folders'
import { addFolderFlow } from '../library/useAddFolder'
import { clearHistory, useHistory } from '../search/history'
import { Page, SegmentedControl } from '../../components/editorial'
import { setTheme, themeStore, type ThemeChoice } from '../../lib/theme'
import { useStore } from '../../lib/store'
import { SHORTCUTS } from '../../lib/shortcuts'
import { ModelManager } from './ModelManager'
import './SettingsView.css'

function Group({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="set-group">
      <div className="set-aside">
        <h2>{title}</h2>
        {note && <p>{note}</p>}
      </div>
      <div className="set-main">{children}</div>
    </section>
  )
}

const THEMES = [
  ['system', 'System'],
  ['light', 'Light'],
  ['dark', 'Dark'],
] as const satisfies readonly (readonly [ThemeChoice, string])[]


export function SettingsView({ info }: { info: BackendInfo | null }) {
  const folders = useFolders()
  const history = useHistory()
  const core = useCoreStatus()
  const desktop = info?.runtime === 'tauri' || info?.runtime === 'dev-bridge'
  const model = core?.model
  const ocr = core?.ocr
  const now = useNow()
  const theme = useStore(themeStore)
  return (
    <Page title="Settings" className="settings">
      <Group title="Appearance" note="Graphite, light or dark. System follows Windows.">
        <SegmentedControl label="Theme" value={theme} options={THEMES} onChange={setTheme} />
      </Group>

      <Group title="Library folders" note="DeadDrop only reads folders listed here. It never scans the whole disk.">
        {folders.length > 0 && (
          <ul className="set-list">
            {folders.map((f) => (
              <li key={f.path} className="set-row">
                <span className="mono set-path selectable" title={f.path}>
                  <bdi dir="ltr">{f.path}</bdi>
                </span>
                <span className="mono set-dim">
                  {formatCount(f.files)} files · added {formatDate(f.addedAt, now)}
                </span>
                <IconButton label={`Remove ${f.path}`} onClick={() => removeFolder(f.path)}>
                  <X />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
        <div className="set-actions">
          <Button variant="secondary" icon={<FolderPlus />} onClick={addFolderFlow} disabled={!desktop} title={desktop ? undefined : 'Available in the desktop app'}>
            Add folder
          </Button>
          {!desktop && <span className="set-dim">Folder access needs the desktop app.</span>}
        </div>
      </Group>

      <Group title="Embedding model" note="Turns text into vectors so search can match meaning, not just words.">
        <dl className="set-facts">
          <dt>Model</dt>
          <dd className="mono">bge-small-en-v1.5 · 384 dimensions · 8-bit · ~{model?.approxMB ?? 34} MB</dd>
          <dt>Status</dt>
          <dd>
            {!model && <span className="set-dim">Needs the desktop app (or the dev bridge).</span>}
            {model?.state === 'ready' && (
              <span className="set-dim">
                Installed · {formatCount(core!.counts.embedded)} of {formatCount(core!.counts.chunks)} passages embedded
              </span>
            )}
            {(model?.state === 'missing' || model?.state === 'error') && (
              <>
                <span className="set-pill">{model.state === 'error' ? 'Download failed' : 'Not installed'}</span>
                <span className="set-dim">{model.error ?? 'Search uses exact words and file names until it is installed.'}</span>
              </>
            )}
            {(model?.state === 'downloading' || model?.state === 'loading') && <span className="set-dim">{model.state === 'loading' ? 'Loading…' : `Downloading ${Math.round(model.progress ?? 0)}%`}</span>}
          </dd>
        </dl>
        {model?.state === 'downloading' && <Progress value={(model.progress ?? 0) / 100} label="Model download" />}
        {(model?.state === 'missing' || model?.state === 'error') && (
          <div className="set-actions">
            <Button
              variant="secondary"
              onClick={async () => {
                await call('model.install')
                await refreshStatus()
              }}
            >
              Download model ({model.approxMB} MB)
            </Button>
            <span className="set-dim">One-time download from huggingface.co. Everything after runs offline.</span>
          </div>
        )}
      </Group>

      <Group title="Text recognition" note="Reads text in images and scanned pages, so you can find them by what they say. Optional.">
        <dl className="set-facts">
          <dt>Model</dt>
          <dd className="mono">PP-OCRv6 small · ~{ocr?.approxMB ?? 31} MB</dd>
          <dt>Status</dt>
          <dd>
            {!ocr && <span className="set-dim">Needs the desktop app (or the dev bridge).</span>}
            {ocr?.state === 'ready' && (
              <span className="set-dim">
                {ocr.pending ? `Installed · ${formatCount(ocr.pending)} ${ocr.pending === 1 ? 'file' : 'files'} left to read` : 'Installed · nothing left to read'}
              </span>
            )}
            {(ocr?.state === 'missing' || ocr?.state === 'error') && (
              <>
                <span className="set-pill">{ocr.state === 'error' ? 'Stopped' : 'Not installed'}</span>
                <span className="set-dim">{ocr.error ?? 'Images are found by name only until it is installed.'}</span>
              </>
            )}
            {(ocr?.state === 'downloading' || ocr?.state === 'loading') && <span className="set-dim">{`Downloading ${Math.round(ocr.progress ?? 0)}%`}</span>}
          </dd>
        </dl>
        <p className="sr-only" role="status">
          {ocr?.state === 'downloading' && 'Downloading text recognition'}
          {ocr?.state === 'ready' && 'Text recognition is installed'}
          {ocr?.state === 'error' && `Text recognition stopped. ${ocr.error ?? ''}`}
        </p>
        {ocr?.state === 'downloading' && <Progress value={(ocr.progress ?? 0) / 100} label="Text recognition download" />}
        {(ocr?.state === 'missing' || ocr?.state === 'error' || ocr?.state === 'downloading') && (
          <div className="set-actions">
            <Button
              variant="secondary"
              aria-disabled={ocr.state === 'downloading'} // kept in place, so pressing it does not lose focus
              onClick={async () => {
                if (ocr.state === 'downloading') return
                await call(ocr.state === 'error' ? 'index.start' : 'ocr.install')
                await refreshStatus()
              }}
            >
              {ocr.state === 'error' ? 'Try again' : `Download text recognition (${ocr.approxMB} MB)`}
            </Button>
            {ocr.state !== 'error' && <span className="set-dim">One-time download from huggingface.co. Images are read on this computer, in the background.</span>}
          </div>
        )}
      </Group>

      <Group title="Language model" note="Writes explanations from your files, locally. Optional: search and quoted answers work without it.">
        <ModelManager />
      </Group>

      <Group title="Privacy">
        <ul className="set-bullets">
          <li>Files, extracted text, embeddings and search history stay on this computer.</li>
          <li>No accounts, no telemetry, no cloud inference.</li>
          <li>The network is used only for model downloads you start. No AI service, API key or account is involved.</li>
        </ul>
      </Group>

      <Group title="Search history" note="Stored locally to power Recent searches and suggestions.">
        <div className="set-actions">
          <span className="set-dim">
            {history.length} {history.length === 1 ? 'search' : 'searches'} saved
          </span>
          <Button variant="secondary" size="sm" onClick={() => void clearHistory().catch(() => {})} disabled={history.length === 0}>
            Clear history
          </Button>
        </div>
      </Group>

      <Group title="Keyboard">
        <dl className="set-keys">
          {SHORTCUTS.map(([k, what]) => (
            <div key={k}>
              <dt>
                <Kbd>{k}</Kbd>
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </Group>

      <Group title="About">
        <dl className="set-facts">
          <dt>Version</dt>
          <dd className="mono">{info?.version ?? '0.1.0 (browser preview)'}</dd>
          <dt>Runtime</dt>
          <dd className="mono">{{ tauri: 'Desktop (Tauri + Node core sidecar)', 'dev-bridge': 'Browser UI + dev bridge (development only)', browser: 'Browser preview (no core)' }[info?.runtime ?? 'browser']}</dd>
        </dl>
      </Group>
    </Page>
  )
}
