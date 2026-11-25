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

const SMALL = new Set('the and for are was were with from that this into its has have had not but under over than then also only'.split(' '))
const stemWord = (w: string) => w.replace(/(ings?|ed|es|s|ly)$/, '').replace(/e$/, '')
const wordsOf = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 2 && !SMALL.has(w)).map(stemWord)

/**
 * A claim restates a quotation when it says everything the quotation says in (nearly) the same words: it contains
 * the quotation, or their content words mostly coincide. A shorter claim never hides a longer quotation.
 */
export function restates(a: string, b: string): boolean {
  const A = wordsOf(a)
  const B = wordsOf(b)
  if (!A.length || !B.length) return false
  const sa = A.join(' ')
  const sb = B.join(' ')
  if (sa.includes(sb)) return true
  const setA = new Set(A)
  const setB = new Set(B)
  const inter = [...setA].filter((w) => setB.has(w)).length
  return inter / (setA.size + setB.size - inter) >= 0.7
}

/**
 * Which quoted-extract sentences a generated statement already says, from the same passage. Those are shown
 * once (in the generated answer, with their citation) instead of twice. Passages are compared by chunk id,
 * because the two answers number their citations independently.
 */
export function repeatedInClaims(extract: { text: string; chunks: number[] }[], claims: { text: string; chunks: number[] }[]): boolean[] {
  return extract.map((x) => claims.some((c) => c.chunks.some((id) => x.chunks.includes(id)) && restates(c.text, x.text)))
}
