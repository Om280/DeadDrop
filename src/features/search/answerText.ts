import type { Answer } from '../../backend/types'

const NO_EVIDENCE = 'No supporting evidence was found in the indexed documents'
const quoteList = (ts: string[]) => ts.map((t) => `“${t}”`).join(ts.length === 2 ? ' or ' : ', ')

/**
 * The query-level coverage line. It speaks about the question only, never about the claims (those carry their
 * own Stated / Inferred labels), and never claims the files lack something: retrieval is not an exhaustive check.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function coverageLine(a: Pick<Answer, 'coverage' | 'coverageDetail'>, passages: number): string {
  if (a.coverage === 'insufficient') return NO_EVIDENCE
  if (a.coverage === 'sufficient') return `Grounded in ${passages} ${passages === 1 ? 'passage' : 'passages'}`
  const unmatched = a.coverageDetail?.unmatched ?? []
  if (unmatched.length) return `Partly covered: no supporting evidence was found for ${quoteList(unmatched)} in the indexed documents`
  return 'Partly covered: the closest passages match the question only loosely'
}
