import type { IndexState } from '../../backend/types'
import { Progress } from '../../components/ui'
import { formatCount } from '../../lib/format'
import './IndexStatus.css'

const plural = (n: number, w: string) => `${formatCount(n)} ${w}${n === 1 ? '' : 's'}`

/** Sidebar indexing block. Renders every IndexState; fed only by real state. */
export function IndexStatus({ state, compact }: { state: IndexState; compact?: boolean }) {
  const head: Record<IndexState['kind'], [string, string]> = {
    empty: ['Empty', 'var(--color-text-3)'],
    pending: ['Waiting', 'var(--color-amber)'],
    running: ['Indexing', 'var(--color-signal)'],
    paused: ['Paused', 'var(--color-amber)'],
    ready: ['Up to date', 'var(--color-green)'],
    error: ['Error', 'var(--color-red)'],
  }
  let [status, color] = head[state.kind]
  if (state.kind === 'running') status = { scan: 'Scanning', extract: 'Reading', embed: 'Embedding' }[state.phase ?? 'extract']

  if (compact) {
    return <span className={`index-dot ${state.kind === 'running' ? 'is-live' : ''}`} style={{ background: color }} title={`Index: ${status}`} />
  }

  return (
    <section className="index-status" aria-label="Index status">
      <div className="index-head">
        <span className="label">Index</span>
        <span className="index-state">
          <i className={`index-state-dot ${state.kind === 'running' ? 'is-live' : ''}`} style={{ background: color }} aria-hidden="true" />
          {status}
        </span>
      </div>
      {state.kind === 'empty' && <p className="index-line">No folders added yet</p>}
      {state.kind === 'pending' && (
        <p className="index-line">
          {plural(state.folders, 'folder')} · not scanned yet
        </p>
      )}
      {state.kind === 'running' && (
        <>
          <p className="index-line index-current mono" title={state.current}>
            {state.current}
          </p>
          <Progress value={state.total ? state.done / state.total : undefined} label="Indexing progress" />
          {state.total > 0 && (
            <p className="index-meta mono">
              {formatCount(state.done)} / {formatCount(state.total)} {state.phase === 'embed' ? 'passages' : 'files'}
            </p>
          )}
        </>
      )}
      {state.kind === 'paused' && (
        <>
          <Progress value={state.total ? state.done / state.total : 0} tone="amber" label="Indexing paused" />
          <p className="index-meta mono">
            {formatCount(state.done)} / {formatCount(state.total)} files
          </p>
        </>
      )}
      {state.kind === 'ready' && (
        <>
          <p className="index-figure">{plural(state.files, 'file')}</p>
          <p className="index-line">in {plural(state.folders, 'folder')}</p>
        </>
      )}
      {state.kind === 'error' && <p className="index-line index-error">{state.message}</p>}
    </section>
  )
}
