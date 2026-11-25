import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { answer, assessCoverage, buildPrompt, extractConcepts, groundStatements, sentenceSpans, type Generator } from '../src/answer.ts'
import { Core } from '../src/service.ts'
import { makePdf } from './corpus.ts'

const dir = mkdtempSync(join(tmpdir(), 'deaddrop-answer-'))
let core: Core
beforeAll(async () => {
  const root = join(dir, 'files')
  mkdirSync(join(root, 'semis'), { recursive: true })
  mkdirSync(join(root, 'other'), { recursive: true })
  writeFileSync(
    join(root, 'semis', 'pn-junction.md'),
    '# PN junction\n\nA PN junction forms where p-type and n-type silicon meet. Electrons diffuse across the junction and leave behind a depletion region with no free carriers.\n\n' +
      '## Forward bias\n\nUnder forward bias the depletion region narrows and current flows easily through the PN junction.\n\n' +
      '## Reverse bias\n\nUnder reverse bias the depletion region widens and only a small leakage current flows.\n',
  )
  writeFileSync(
    join(root, 'semis', 'zener-diodes.pdf'),
    makePdf(['Zener diodes are operated in reverse bias at their breakdown voltage.', 'The depletion region of a Zener diode is very thin because of heavy doping.']),
  )
  writeFileSync(join(root, 'other', 'banana-bread.txt'), 'Mash three ripe bananas, add flour, sugar and butter, and bake for fifty minutes.')
  core = new Core(join(dir, 'data'), undefined, { pool: null })
  await core.handle('folders.add', { path: root })
  while (core.indexState().kind !== 'ready') await new Promise((r) => setTimeout(r, 20))
})
afterAll(async () => {
  await core.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const spy = (reply: string | Error): Generator & { calls: string[] } => {
  const calls: string[] = []
  return {
    id: 'test-generator',
    calls,
    async generate(prompt) {
      calls.push(prompt)
      if (reply instanceof Error) throw reply
      return reply
    },
  }
}

describe('sentence spans', () => {
  it('returns verbatim spans, skipping fragments', () => {
    const t = 'Short. The depletion region widens under reverse bias.\n- list item that is long enough to keep\nok'
    const spans = sentenceSpans(t).map((s) => t.slice(s.start, s.end))
    expect(spans).toEqual(['The depletion region widens under reverse bias.', '- list item that is long enough to keep'])
  })
})

describe('answer (extractive, no model)', () => {
  it('answers with verbatim, cited sentences that resolve to the right chunk and page', async () => {
    const a = await answer(core.db, 'what happens to the depletion region in reverse bias')
    expect(a.coverage).toBe('sufficient')
    expect(a.extract.length).toBeGreaterThan(0)
    expect(a.synthesis).toBeUndefined()
    for (const s of a.extract) {
      expect(s.kind).toBe('stated')
      const cite = a.citations[s.cites[0] - 1]
      const chunk = core.db.prepare('select content from chunks where id = ?').get(cite.chunkId) as { content: string }
      expect(chunk.content.slice(s.span!.start, s.span!.end).replace(/\s+/g, ' ')).toBe(s.text) // verbatim
    }
    const texts = a.extract.map((s) => s.text).join(' ')
    expect(texts).toMatch(/reverse bias/i)
    const pdfCite = a.citations.find((c) => c.name === 'zener-diodes.pdf')
    expect(pdfCite?.page).toBeDefined()
    expect(a.citations.every((c) => c.name !== 'banana-bread.txt')).toBe(true)
  })

  it('lists concepts from the evidence, each with supporting citations', async () => {
    const a = await answer(core.db, 'PN junction bias')
    const labels = a.concepts.map((c) => c.label.toLowerCase())
    expect(labels).toContain('depletion region')
    for (const c of a.concepts) for (const n of c.cites) expect(a.citations[n - 1]).toBeDefined()
  })

  it('says so when the files do not cover the question, and never calls the model', async () => {
    const g = spy('anything [1]')
    const a = await answer(core.db, 'quantum chromodynamics lagrangian', { generator: g })
    expect(a.coverage).toBe('insufficient')
    expect(a.extract).toEqual([])
    expect(a.coverageDetail).toEqual({ reason: 'no-evidence', unmatched: [] })
    expect(g.calls).toEqual([])
  })

  it('judges coverage by the question, not by document count: several documents can still leave a gap', async () => {
    const a = await answer(core.db, 'reverse bias breakdown voltage of a germanium diode')
    expect(new Set(a.citations.map((c) => c.documentId)).size).toBeGreaterThanOrEqual(1)
    expect(a.coverage).toBe('partial')
    expect(a.coverageDetail).toEqual({ reason: 'unmatched-terms', unmatched: ['germanium'] })
  })

  it('does not add answer queries to search history', async () => {
    const before = (core.db.prepare('select count(*) n from search_history').get() as { n: number }).n
    await answer(core.db, 'depletion region')
    expect((core.db.prepare('select count(*) n from search_history').get() as { n: number }).n).toBe(before)
  })

  it('is reachable over RPC', async () => {
    const r = (await core.handle('answer', { query: 'Zener breakdown voltage' })) as { status: string; answer: { citations: { name: string }[] } }
    expect(r.status).toBe('ok')
    expect(r.answer.citations[0].name).toBe('zener-diodes.pdf')
  })
})

describe('grounding check for generated text', () => {
  const ev = new Map([
    [1, 'Under reverse bias the depletion region widens and only a small leakage current flows.'],
    [2, 'Zener diodes are operated in reverse bias at their breakdown voltage.'],
  ])
  it.each([
    ['single cite, wording from the passage', 'Under reverse bias the depletion region widens [1].', 'stated'],
    ['verbatim quote of the cited passage', 'The notes say "only a small leakage current flows" [1].', 'stated'],
    ['combines two passages', 'Zener diodes rely on a widened depletion region in reverse bias [1][2].', 'inferred'],
    ['loose paraphrase of one passage', 'Leakage stays tiny when you flip the voltage around [1].', 'inferred'],
    ['no citation', 'Silicon is the most common semiconductor.', 'unsupported'],
    ['citation to a passage that does not exist', 'The depletion region widens [7].', 'unsupported'],
    ['fabricated quotation', 'The notes say "leakage becomes enormous at high temperature" [1].', 'unsupported'],
  ])('%s → %s', (_, text, kind) => {
    expect(groundStatements(text, ev)[0].kind).toBe(kind)
  })
  it('splits sentences and keeps their citations', () => {
    const s = groundStatements('First claim widens [1]. Second claim about Zener breakdown voltage [2]. Third.', ev)
    expect(s.map((x) => x.cites)).toEqual([[1], [2], []])
  })
})

describe('answer with a generator', () => {
  it('adds a grounded synthesis alongside the quoted extract', async () => {
    const g = spy('Under reverse bias the depletion region widens [1]. Zener diodes depend on that region being thin [1][2]. Silicon melts at 1414 degrees.')
    const a = await answer(core.db, 'depletion region reverse bias zener', { generator: g })
    expect(g.calls).toHaveLength(1)
    expect(g.calls[0]).toContain('Question: depletion region reverse bias zener')
    expect(g.calls[0]).toMatch(/\[1\] \(/) // numbered evidence only
    expect(a.synthesis?.model).toBe('test-generator')
    const kinds = a.synthesis!.statements.map((s) => s.kind)
    expect(kinds).toContain('unsupported') // the melting point is not in the files
    expect(a.extract.length).toBeGreaterThan(0)
  })
  it('falls back to quotes when the model output cannot be grounded', async () => {
    const a = await answer(core.db, 'depletion region', { generator: spy('I think it is about semiconductors.') })
    expect(a.synthesis).toBeUndefined()
    expect(a.note).toMatch(/could not be matched/)
  })
  it('falls back to quotes when the model fails', async () => {
    const a = await answer(core.db, 'depletion region', { generator: spy(new Error('out of memory')) })
    expect(a.synthesis).toBeUndefined()
    expect(a.note).toMatch(/out of memory/)
    expect(a.extract.length).toBeGreaterThan(0)
  })
  it('the prompt carries the citation rules and the refusal instruction', () => {
    const p = buildPrompt('q?', [{ n: 1, label: 'a.pdf, p. 2', text: 'x' }])
    expect(p).toMatch(/cite the passages/)
    expect(p).toMatch(/files do not cover this/)
    expect(p).toContain('[1] (a.pdf, p. 2)\nx')
  })
})

describe('concept extraction', () => {
  it('finds acronyms and repeated phrases, not stop words', () => {
    const c = extractConcepts(core.db, ['The BJT and the MOSFET differ in gate current. A MOSFET has an insulated gate.', 'MOSFET switching is fast; the insulated gate draws no current.'])
    const labels = c.map((x) => x.label)
    expect(labels).toContain('MOSFET')
    expect(labels).toContain('insulated gate')
    expect(labels.some((l) => /^(the|and|has)$/i.test(l))).toBe(false)
  })
})

describe('query-level coverage', () => {
  it('one passage can cover the question completely', () => {
    const r = assessCoverage('what happens to the depletion region in reverse bias', ['Under reverse bias the depletion region widens.'], false)
    expect(r).toEqual({ coverage: 'sufficient', coverageDetail: { reason: 'covered', unmatched: [] } })
  })

  it('many passages can still leave part of the question without evidence', () => {
    const passages = ['Forward bias narrows the depletion region.', 'Reverse bias widens the depletion region.', 'Bias sets the operating point.']
    const r = assessCoverage('forward bias reverse bias leakage current', passages, true)
    expect(r.coverage).toBe('partial')
    expect(r.coverageDetail).toEqual({ reason: 'unmatched-terms', unmatched: ['leakage', 'current'] })
  })

  it('scattered matches with no passage addressing the question are partial; a clear match is not', () => {
    const passages = ['alpha one', 'beta two', 'gamma three', 'delta four']
    expect(assessCoverage('alpha beta gamma delta', passages, false).coverageDetail.reason).toBe('loose-matches')
    expect(assessCoverage('alpha beta gamma delta', passages, true).coverage).toBe('sufficient')
  })

  it('never reports task words as gaps', () => {
    const r = assessCoverage('Compare and explain briefly: what happens in forward bias? Summarise the differences', ['Forward bias narrows the depletion region.'], false)
    expect(r.coverageDetail.unmatched).toEqual([])
  })

  it('no evidence is insufficient, whatever the question', () => {
    expect(assessCoverage('anything', [], true)).toEqual({ coverage: 'insufficient', coverageDetail: { reason: 'no-evidence', unmatched: [] } })
  })
})
