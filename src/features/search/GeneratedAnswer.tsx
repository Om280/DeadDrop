import { ChevronRight, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { call } from '../../backend'
import type { AnswerMode, Citation, Claim, GenerationJob, GroundedAnswer, LlmStatus } from '../../backend/types'
import { RichText } from '../../components/RichText'
import { Button, Progress } from '../../components/ui'
import { useIndicator } from '../../styles/motion'
import './GeneratedAnswer.css'

const MODES: [AnswerMode | 'auto', string][] = [
  ['auto', 'Auto'],
  ['summary', 'Summary'],
  ['detailed', 'Detailed'],
  ['simple', 'Explain simply'],
  ['compare', 'Compare'],
  ['synthesis', 'Across documents'],
  ['overview', 'Topic overview'],
]

/** The first ones keep their place on the line; in a narrow column the rest wait in the menu at its end (6.1). */
const ALWAYS = 4

const PHASE: Record<GenerationJob['state'], string> = {
  retrieving: 'Selecting evidence',
  loading: 'Loading the model',
  generating: 'Writing',
  verifying: 'Checking every claim against its sources',
  done: '',
  abstained: '',
  error: '',
  cancelled: 'Cancelled',
}

/** A quote that merely repeats its claim adds nothing. */
const sameText = (a: string, b: string) => {
  const n = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  return n(b).includes(n(a)) || n(a).includes(n(b))
}

function Cite({ n, citations, onCite }: { n: number; citations: Citation[]; onCite: (c: Citation) => void }) {
  const c = citations[n - 1]
  if (!c) return null
  const where = c.page != null ? `p. ${c.page}` : (c.heading ?? '')
  return (
    <button className="citation" onClick={() => onCite(c)} aria-label={`Source ${n}: ${c.name}${where ? `, ${where}` : ''}`} title={`${c.name}${where ? ` · ${where}` : ''}`}>
      {n}
    </button>
  )
}

function ClaimText({ c, citations, onCite }: { c: Claim; citations: Citation[]; onCite: (c: Citation) => void }) {
  return (
    <>
      <RichText text={c.text} />
      {c.cites.map((n) => (
        <Cite key={n} n={n} citations={citations} onCite={onCite} />
      ))}
    </>
  )
}

/**
 * The model-written answer. Nothing is shown until the whole answer has been validated against
 * its evidence; while it is being written only progress is visible.
 */
export function GeneratedAnswer({ query, onCite, onDone }: { query: string; onCite: (c: Citation) => void; onDone?: (r: GroundedAnswer | null) => void }) {
  const [llm, setLlm] = useState<LlmStatus | null>(null)
  const [mode, setMode] = useState<AnswerMode | 'auto'>('auto')
  const [job, setJob] = useState<GenerationJob | null>(null)
  const [showRejected, setShowRejected] = useState(false)
  const current = useRef<string | null>(null)
  const thumb = useIndicator('[aria-checked="true"]', mode)

  useEffect(() => {
    void call<LlmStatus>('llm.status').then(setLlm, () => setLlm(null))
  }, [])
  const usable = !!llm?.active && ['installed', 'ready', 'generating', 'loading'].includes(llm.state)

  useEffect(() => {
    if (!usable || !query) return
    let stop = false
    void (async () => {
      const id = await call<string>('generate.start', { query, ...(mode === 'auto' ? {} : { mode }) })
      current.current = id
      while (!stop) {
        const j = await call<GenerationJob | null>('generate.get', { id })
        if (stop || !j) return
        setJob(j)
        if (['done', 'abstained', 'error', 'cancelled'].includes(j.state)) return
        await new Promise((r) => setTimeout(r, 350))
      }
    })().catch((e) => setJob({ id: '', query, mode: 'detailed', state: 'error', tokens: 0, error: String(e?.message ?? e) }))
    return () => {
      stop = true
    }
  }, [query, mode, usable])

  // Tell the answer panel what was written, so it can avoid repeating the same sentences as quotations.
  const liveDone = job && job.query === query && (mode === 'auto' || job.mode === mode) && job.state === 'done' ? (job.result ?? null) : null
  useEffect(() => {
    onDone?.(liveDone)
  }, [liveDone, onDone])

  if (!llm) return null
  if (!usable) {
    return (
      <div className="gen gen-off">
        <p>
          A local language model can write a full explanation from these sources.{' '}
          <a href="#/settings" className="gen-link">
            Install one in Settings
          </a>
          . It runs on this computer; nothing is uploaded.
        </p>
      </div>
    )
  }

  // A job from a previous question or style is never shown for the current one.
  const live = job && job.query === query && (mode === 'auto' || job.mode === mode) ? job : null
  const busy = !live || !['done', 'abstained', 'error', 'cancelled'].includes(live.state)
  const r = live?.result
  const model = llm.models.find((m) => m.id === llm.active)

  return (
    <div className="gen">
      <div className="gen-bar">
        <div className="gen-style">
          <div className="segmented" role="radiogroup" aria-label="Answer style">
            <span ref={thumb} className="segmented-thumb" aria-hidden="true" />
            {MODES.map(([m, label], i) => (
              <button key={m} role="radio" aria-checked={mode === m} className={`segmented-item ${i >= ALWAYS && mode !== m ? 'is-extra' : ''}`} onClick={() => setMode(m)} disabled={!!busy && mode !== m}>
                {label}
              </button>
            ))}
          </div>
          <label className="fs-select gen-more">
            <span className="sr-only">More answer styles</span>
            <select value="" onChange={(e) => setMode(e.target.value as AnswerMode)} disabled={busy}>
              <option value="">More</option>
              {MODES.slice(ALWAYS)
                .filter(([m]) => m !== mode)
                .map(([m, label]) => (
                  <option key={m} value={m}>
                    {label}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <span className="gen-model">{model?.name}</span>
      </div>

      {busy && (
        <div className="gen-progress" role="status">
          <Progress label="Writing the answer" />
          <span>
            {live ? PHASE[live.state] : 'Selecting evidence'}
            {live?.state === 'generating' && live.tokens ? ` · ${live.tokens} tokens` : ''}
          </span>
          <Button variant="ghost" size="sm" icon={<Square />} onClick={() => current.current && void call('generate.cancel', { id: current.current })}>
            Stop
          </Button>
        </div>
      )}

      {live?.state === 'abstained' && <p className="gen-note">{live?.note} Nothing was generated.</p>}
      {live?.state === 'error' && <p className="gen-note is-error">The local model could not answer ({live?.error}). The quoted passages below are unaffected.</p>}
      {live?.state === 'cancelled' && <p className="gen-note">Stopped. The quoted passages below are unaffected.</p>}

      {r && live?.state === 'done' && (
        <article className="gen-answer">
          <h3 className="gen-title">
            <RichText text={r.title} />
          </h3>
          {r.overview && (
            <p className="gen-overview">
              <ClaimText c={r.overview} citations={r.citations} onCite={onCite} />
            </p>
          )}
          {r.comparison && (
            <div className="gen-table-wrap">
              <table className="gen-table">
                <thead>
                  <tr>
                    <th scope="col">Aspect</th>
                    {r.comparison.subjects.map((s) => (
                      <th key={s} scope="col">
                        {s}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {r.comparison.rows.map((row) => (
                    <tr key={row.aspect}>
                      <th scope="row">{row.aspect}</th>
                      {r.comparison!.subjects.map((s, i) => {
                        const cell = row.cells.find((c) => c.subject.toLowerCase() === s.toLowerCase()) ?? row.cells[i]
                        return (
                          <td key={s}>
                            {cell ? (
                              <>
                                <RichText text={cell.text} />
                                {cell.cites.map((n) => (
                                  <Cite key={n} n={n} citations={r.citations} onCite={onCite} />
                                ))}
                              </>
                            ) : (
                              <span className="gen-missing">no evidence found</span>
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {r.claims.length > 0 && (
            <ol className="gen-claims">
              {r.claims.map((c, i) => (
                <li key={i} className={`gen-claim is-${c.kind}`}>
                  <span className="gen-kind" title={c.kind === 'stated' ? 'Stated directly in the cited source' : 'Drawn from several passages; read the sources'}>
                    {c.kind === 'stated' ? 'Stated' : 'Inferred'}
                  </span>
                  <p>
                    <ClaimText c={c} citations={r.citations} onCite={onCite} />
                    {c.quote && !sameText(c.quote.text, c.text) && <q className="gen-quote">{c.quote.text}</q>}
                  </p>
                </li>
              ))}
            </ol>
          )}
          {r.conclusion && (
            <p className="gen-conclusion">
              <ClaimText c={r.conclusion} citations={r.citations} onCite={onCite} />
            </p>
          )}
          <footer className="gen-foot">
            <span>
              {r.stats.evidence} passages · {r.stats.documents} {r.stats.documents === 1 ? 'document' : 'documents'} · {(r.stats.ms / 1000).toFixed(1)} s
              {r.stats.verified ? ' · claims re-checked' : ' · re-check unavailable'}
            </span>
            {r.rejected.length > 0 && (
              <button className="gen-rejected-toggle" aria-expanded={showRejected} onClick={() => setShowRejected((s) => !s)}>
                <ChevronRight size={12} className={showRejected ? 'is-open' : ''} />
                {r.rejected.length} {r.rejected.length === 1 ? 'statement' : 'statements'} removed
              </button>
            )}
          </footer>
          {showRejected && (
            <ul className="gen-rejected">
              {r.rejected.map((x, i) => (
                <li key={i}>
                  <s>{x.text}</s> <span className="mono">{x.reason}</span>
                </li>
              ))}
            </ul>
          )}
        </article>
      )}
    </div>
  )
}
