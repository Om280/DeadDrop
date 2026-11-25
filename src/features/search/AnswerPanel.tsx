import type { Answer, Citation, GroundedAnswer, Statement } from '../../backend/types'
import { Progress } from '../../components/ui'
import { coverageLine, repeatedInClaims } from './answerText'
import './AnswerPanel.css'

function Cites({ cites, citations, onCite }: { cites: number[]; citations: Citation[]; onCite: (c: Citation) => void }) {
  return (
    <>
      {cites.map((n) => {
        const c = citations[n - 1]
        if (!c) return null
        const where = c.page != null ? `p. ${c.page}` : c.heading ?? ''
        return (
          <button key={n} className="cite mono" onClick={() => onCite(c)} title={`${c.name}${where ? ` · ${where}` : ''}`} aria-label={`Source ${n}: ${c.name}${where ? `, ${where}` : ''}`}>
            {n}
          </button>
        )
      })}
    </>
  )
}

function Line({ s, citations, onCite }: { s: Statement; citations: Citation[]; onCite: (c: Citation) => void }) {
  return (
    <p className={`ans-line is-${s.kind}`}>
      <span className="ans-text selectable">{s.text}</span>
      <Cites cites={s.cites} citations={citations} onCite={onCite} />
      {s.kind === 'unsupported' && <span className="ans-flag mono">no supporting evidence found</span>}
    </p>
  )
}

/**
 * The grounded answer. Order: synthesis (if a local model is installed), then what the files
 * literally say, then concepts and sources. Every number opens its passage.
 */
/** The quoted extract minus sentences the generated answer already states from the same passage. */
function withoutRepeats(answer: Answer, g: GroundedAnswer): Statement[] {
  const chunks = (cites: number[], list: Citation[]) => cites.flatMap((n) => (list[n - 1] ? [list[n - 1].chunkId] : []))
  const claims = [g.overview, ...g.claims, g.conclusion].flatMap((c) => (c ? [{ text: c.text, chunks: chunks(c.cites, g.citations) }] : []))
  const repeated = repeatedInClaims(answer.extract.map((s) => ({ text: s.text, chunks: chunks(s.cites, answer.citations) })), claims)
  return answer.extract.filter((_, i) => !repeated[i])
}

export function AnswerPanel({
  answer,
  loading,
  onCite,
  onConcept,
  generated,
  generatedResult,
}: {
  answer: Answer | null
  loading: boolean
  onCite: (c: Citation) => void
  onConcept: (label: string) => void
  /** The local model's grounded explanation, shown above the quotes when a model is installed. */
  generated?: React.ReactNode
  /** The finished generated answer, if any: quotations it already states are not repeated below it. */
  generatedResult?: GroundedAnswer | null
}) {
  if (loading && !answer) {
    return (
      <section className="ans" aria-busy="true" aria-label="Answer">
        <div className="ans-head">
          <h2 className="label">Answer</h2>
          <span className="mono ans-meta">Reading the best passages…</span>
        </div>
        <div className="ans-wait">
          <Progress label="Preparing the answer" />
        </div>
      </section>
    )
  }
  if (!answer) return null
  const extract = generatedResult ? withoutRepeats(answer, generatedResult) : answer.extract
  const used = new Set([...answer.extract, ...(answer.synthesis?.statements ?? [])].flatMap((s) => s.cites)).size
  return (
    <section className={`ans is-${answer.coverage}`} aria-label="Answer">
      <div className="ans-head">
        <h2 className="label">Answer</h2>
        <span className="mono ans-meta">
          {coverageLine(answer, used || answer.citations.length)} · {answer.tookMs} ms
        </span>
      </div>

      {answer.coverage !== 'insufficient' && generated}

      {answer.synthesis && (
        <div className="ans-block">
          <h3 className="ans-sub">
            Synthesis <span className="mono">{answer.synthesis.model} · check the numbered sources</span>
          </h3>
          <div className="ans-synth">
            {answer.synthesis.statements.map((s, i) => (
              <Line key={i} s={s} citations={answer.citations} onCite={onCite} />
            ))}
          </div>
        </div>
      )}

      {extract.length > 0 && (
        <div className="ans-block">
          <h3 className="ans-sub">
            What your files say, word for word <span className="mono">quoted, not rewritten</span>
          </h3>
          <div className="ans-quotes">
            {extract.map((s, i) => (
              <Line key={i} s={s} citations={answer.citations} onCite={onCite} />
            ))}
          </div>
        </div>
      )}

      {answer.note && <p className="ans-note">{answer.note}</p>}

      {answer.concepts.length > 0 && (
        <div className="ans-row">
          <h3 className="ans-sub">Concepts</h3>
          <ul className="ans-concepts">
            {answer.concepts.map((c) => (
              <li key={c.label}>
                <button className="concept" onClick={() => onConcept(c.label)} title={`Search for “${c.label}” · in ${c.cites.length} of the sources`}>
                  <i style={{ opacity: 0.35 + 0.65 * c.weight }} aria-hidden="true" />
                  {c.label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {answer.citations.length > 0 && (
        <div className="ans-row">
          <h3 className="ans-sub">Sources</h3>
          <ol className="ans-sources">
            {answer.citations.map((c) => (
              <li key={c.n}>
                <button onClick={() => onCite(c)}>
                  <span className="mono ans-n">{c.n}</span>
                  <span className="ans-src">{c.name}</span>
                  <span className="mono ans-where">
                    {c.page != null ? `p. ${c.page}` : c.heading ?? ''}
                    {c.source === 'ocr' ? ' · OCR' : ''}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  )
}
