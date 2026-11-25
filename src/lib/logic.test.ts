import { describe, expect, it } from 'vitest'
import { addQuery, HISTORY_LIMIT, removeQuery } from '../features/search/history'
import { buildSuggestions, PROMPTS } from '../features/search/suggestions'
import { formatBytes, formatDate, formatRelative, splitPath } from './format'
import { segments } from './highlight'

const H = 3_600_000
const D = 24 * H

describe('formatRelative', () => {
  const now = new Date(2026, 10, 25, 12).getTime()
  it.each([
    [now - 10_000, 'now'],
    [now - 5 * 60_000, '5m'],
    [now - 2 * H, '2h'],
    [now - 1.5 * D, 'yesterday'],
    [now - 3 * D, '3 days'],
    [new Date(2026, 2, 12).getTime(), '12 Mar'],
    [new Date(2024, 2, 12).getTime(), '12 Mar 2024'],
  ])('%s → %s', (t, want) => expect(formatRelative(t, now)).toBe(want))
  it('never goes negative for clock skew', () => expect(formatRelative(now + 5000, now)).toBe('now'))
})

describe('formatBytes / formatDate / splitPath', () => {
  it('formats sizes', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(18_400)).toBe('18.0 KB')
    expect(formatBytes(2_480_000)).toBe('2.4 MB')
    expect(formatBytes(150 * 1024 * 1024)).toBe('150 MB')
  })
  it('adds the year only for other years', () => {
    const now = new Date(2026, 5, 1).getTime()
    expect(formatDate(new Date(2026, 0, 3).getTime(), now)).toBe('3 Jan')
    expect(formatDate(new Date(2025, 0, 3).getTime(), now)).toBe('3 Jan 2025')
  })
  it('splits Windows and POSIX paths', () => {
    expect(splitPath('D:\\Study\\notes.md')).toEqual({ dir: 'D:\\Study', name: 'notes.md' })
    expect(splitPath('/home/a/b.py')).toEqual({ dir: '/home/a', name: 'b.py' })
    expect(splitPath('file.txt')).toEqual({ dir: '', name: 'file.txt' })
  })
})

describe('segments', () => {
  const text = 'BJT versus MOSFET'
  it('splits around ranges', () => {
    expect(segments(text, [[0, 3], [11, 17]])).toEqual([
      { text: 'BJT', match: true },
      { text: ' versus ', match: false },
      { text: 'MOSFET', match: true },
    ])
  })
  it('merges overlaps, sorts, clamps and drops empty ranges', () => {
    expect(segments(text, [[11, 99], [0, 2], [1, 3], [5, 5], [-4, 0]])).toEqual([
      { text: 'BJT', match: true },
      { text: ' versus ', match: false },
      { text: 'MOSFET', match: true },
    ])
  })
  it('returns the whole text when nothing matches', () => {
    expect(segments(text, [])).toEqual([{ text, match: false }])
  })
})

describe('search history', () => {
  it('adds to the front, trims and collapses whitespace', () => {
    expect(addQuery([], '  newton   raphson ', 1)).toEqual([{ query: 'newton raphson', at: 1 }])
  })
  it('moves a case-insensitive repeat to the front instead of duplicating', () => {
    const l = addQuery(addQuery(addQuery([], 'BACSE103', 1), 'zener diode', 2), 'bacse103', 3)
    expect(l.map((e) => e.query)).toEqual(['bacse103', 'zener diode'])
  })
  it('ignores empty queries and caps the list', () => {
    expect(addQuery([], '   ', 1)).toEqual([])
    let l: ReturnType<typeof addQuery> = []
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) l = addQuery(l, `q${i}`, i)
    expect(l).toHaveLength(HISTORY_LIMIT)
    expect(l[0].query).toBe(`q${HISTORY_LIMIT + 4}`)
  })
  it('removes one entry', () => {
    expect(removeQuery([{ query: 'a', at: 1 }, { query: 'b', at: 2 }], 'a')).toEqual([{ query: 'b', at: 2 }])
  })
})

describe('suggestions', () => {
  const history = [
    { query: 'zener diode screenshot', at: 3 },
    { query: 'notes on zener breakdown', at: 2 },
    { query: 'newton-raphson python', at: 1 },
  ]
  it('empty input: recent first, then phrasing prompts, capped', () => {
    const s = buildSuggestions('', history, 6)
    expect(s.slice(0, 3).every((x) => x.kind === 'history')).toBe(true)
    expect(s.slice(3).map((x) => x.query)).toEqual(PROMPTS.slice(0, 3))
  })
  it('typed input: submit row first, prefix matches before substring matches', () => {
    const s = buildSuggestions('zener', history)
    expect(s[0]).toEqual({ kind: 'submit', query: 'zener' })
    expect(s.slice(1).map((x) => x.query)).toEqual(['zener diode screenshot', 'notes on zener breakdown'])
  })
  it('does not show a prompt the user already searched', () => {
    const s = buildSuggestions('', [{ query: PROMPTS[1], at: 1 }], 6)
    expect(s.filter((x) => x.query === PROMPTS[1])).toHaveLength(1)
  })
  it('does not repeat the exact typed query as a history row', () => {
    expect(buildSuggestions('newton-raphson python', history)).toHaveLength(1)
  })
})
