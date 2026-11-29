import type { Answer, Citation, GroundedAnswer, Statement } from '../../backend/types'
import { Chip, SourceList } from '../../components/editorial'
import { Progress } from '../../components/ui'
import { coverageLine, repeatedInClaims } from './answerText'
import './AnswerPanel.css'

/** How far the passages cover the question, as three steps. Beside the sentence that says it, never instead of it. */
const COVERAGE_MARK: Record<Answer['coverage'], string> = { sufficient: '●●●', partial: '●●○', insufficient: '●○○' }

function Cites({ cites, citations, onCite }: { cites: number[]; citations: Citation[]; onCite: (c: Citation) => void }) {
  return (
    <>
      {cites.map((n) => {
        const c = citations[n - 1]
        if (!c) return null
        const where = c.page != null ? `p. ${c.page}` : c.heading ?? ''
        return (
          <button key={n} className="citation" onClick={() => onCite(c)} title={`${c.name}${where ? ` · ${where}` : ''}`} aria-label={`Source ${n}: ${c.name}${where ? `, ${where}` : ''}`}>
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
      {s.kind === 'unsupported' && <span className="ans-flag">no supporting evidence found</span>}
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
          <h2>Answer</h2>
          <span className="ans-meta">Reading the best passages…</span>
        </div>
        <Progress label="Preparing the answer" />
      </section>
    )
  }
  if (!answer) return null
  const extract = generatedResult ? withoutRepeats(answer, generatedResult) : answer.extract
  const used = new Set([...answer.extract, ...(answer.synthesis?.statements ?? [])].flatMap((s) => s.cites)).size
  return (
    <section className={`ans is-${answer.coverage}`} aria-label="Answer">
      <div className="ans-head">
        <span className="ans-coverage" aria-hidden="true">
          {COVERAGE_MARK[answer.coverage]}
        </span>
        <h2>Answer</h2>
        <span className="ans-meta">
          {coverageLine(answer, used || answer.citations.length)} · {answer.tookMs} ms
        </span>
      </div>

      <div className="ans-body">
        {answer.coverage !== 'insufficient' && generated}

        {answer.synthesis && (
          <div className="ans-block">
            <h3 className="ans-sub">
              Synthesis <span>{answer.synthesis.model} · check the numbered sources</span>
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
              What your files say, word for word <span>quoted, not rewritten</span>
            </h3>
            <div className="ans-quotes">
              {extract.map((s, i) => (
                <Line key={i} s={s} citations={answer.citations} onCite={onCite} />
              ))}
            </div>
          </div>
        )}

        {answer.note && <p className="ans-note">{answer.note}</p>}
      </div>

      {/* Marginalia: beside the answer when there is room, under it when there is not. */}
      <div className="ans-margin">
        {answer.concepts.length > 0 && (
          <div>
            <h3>Concepts</h3>
            <ul className="ans-concepts">
              {answer.concepts.map((c) => (
                <li key={c.label}>
                  <Chip onClick={() => onConcept(c.label)} title={`Search for “${c.label}” · in ${c.cites.length} of the sources`}>
                    {c.label}
                  </Chip>
                </li>
              ))}
            </ul>
          </div>
        )}

        {answer.citations.length > 0 && (
          <div>
            <h3>Sources</h3>
            <SourceList
              sources={answer.citations.map((c) => ({ n: c.n, name: c.name, where: [c.page != null ? `p. ${c.page}` : c.heading, c.source === 'ocr' && 'OCR'].filter(Boolean).join(' · ') }))}
              onOpen={(s) => onCite(answer.citations.find((c) => c.n === s.n)!)}
            />
          </div>
        )}
      </div>
    </section>
  )
}
