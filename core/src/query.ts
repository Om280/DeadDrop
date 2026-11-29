/** Deterministic reading of a file-search query. No model: wording that is not clearly a filter stays text. */
import { fileType, fileKind } from './files.ts'
import type { FileFamily, FileFilter } from './types.ts'

export interface ParsedQuery {
  /** What is left to match against names and contents, quotes removed. */
  text: string
  /** Quoted wording: every result must contain each one. */
  phrases: string[]
  filters: FileFilter[]
}

type TypeValue = { kind: 'type'; value: FileFamily } | { kind: 'ext'; value: string }
const family = (value: FileFamily): TypeValue => ({ kind: 'type', value })
const ext = (value: string): TypeValue => ({ kind: 'ext', value })

/** "X files": X names a kind of file. */
const KINDS: Record<string, TypeValue> = {
  code: family('code'), source: family('code'), text: family('text'), image: family('image'), photo: family('image'), picture: family('image'),
  video: family('video'), audio: family('audio'), music: family('audio'), data: family('data'), archive: family('archive'), presentation: family('presentation'),
  powerpoint: family('presentation'), spreadsheet: family('data'), excel: family('data'), word: ext('docx'), markdown: ext('md'), python: ext('py'),
  javascript: ext('js'), typescript: ext('ts'),
}
/** Plurals that name a kind of file without the word "files". */
const PLURALS: Record<string, TypeValue> = {
  pdfs: family('pdf'), images: family('image'), photos: family('image'), pictures: family('image'), screenshots: family('image'), presentations: family('presentation'),
  slides: family('presentation'), powerpoints: family('presentation'), spreadsheets: family('data'), videos: family('video'), recordings: family('audio'), songs: family('audio'), archives: family('archive'),
}
const FILLER = /^\s*(?:(?:please|find|show|list|get|search|for|me|all|any|my|the)\s+)+/i
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const MONTH = MONTHS.map((m) => (m === 'may' ? m : `${m}|${m.slice(0, 3)}`)).join('|')

const day = (d: Date, n = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
type Span = { after?: number; before?: number }
const span = (a: Date, b?: Date): Span => ({ after: a.getTime(), ...(b ? { before: b.getTime() } : {}) })

function relativeSpan(words: string, now: Date): Span | null {
  const w = words.toLowerCase().replace(/\s+/g, ' ')
  const today = day(now)
  if (w === 'today') return span(today)
  if (w === 'yesterday') return span(day(now, -1), today)
  const n = w.match(/^(?:last|past) (\d{1,3}) (day|week|month|year)s?$/)
  if (n) {
    const k = Number(n[1])
    if (n[2] === 'day' || n[2] === 'week') return span(day(now, -k * (n[2] === 'week' ? 7 : 1)))
    return span(n[2] === 'month' ? new Date(now.getFullYear(), now.getMonth() - k, now.getDate()) : new Date(now.getFullYear() - k, now.getMonth(), now.getDate()))
  }
  const m = w.match(/^(this|last|past|previous) (week|month|year)$/)
  if (!m) return null
  const back = m[1] === 'this' ? 0 : 1
  const start = (k: number) =>
    m[2] === 'week' ? day(now, -((now.getDay() + 6) % 7) - 7 * k) : m[2] === 'month' ? new Date(now.getFullYear(), now.getMonth() - k, 1) : new Date(now.getFullYear() - k, 0, 1)
  return back ? span(start(1), start(0)) : span(start(0))
}

function absoluteSpan(words: string, now: Date): Span | null {
  const iso = words.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (iso) {
    const d = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))
    return d.getMonth() === Number(iso[2]) - 1 ? span(d, day(d, 1)) : null // 2024-02-31 is not a date
  }
  if (/^\d{4}$/.test(words)) return span(new Date(Number(words), 0, 1), new Date(Number(words) + 1, 0, 1))
  const [name, y] = words.toLowerCase().split(/\s+/)
  const month = MONTHS.findIndex((m) => m === name || m.slice(0, 3) === name)
  if (month < 0) return null
  const year = y ? Number(y) : now.getFullYear() - (month > now.getMonth() ? 1 : 0)
  return span(new Date(year, month, 1), new Date(year, month + 1, 1))
}

export function parseQuery(query: string, o: { literal?: string[]; now?: Date; folderExists?: (name: string) => boolean } = {}): ParsedQuery {
  const now = o.now ?? new Date()
  const literal = (o.literal ?? []).map((l) => l.toLowerCase()).filter(Boolean)
  const filters: FileFilter[] = []
  let rest = ` ${query} `

  /** Whether any of these characters belong to wording the user asked to be read as text. */
  const dismissed = (from: number, to: number) => {
    const s = rest.toLowerCase()
    return literal.some((l) => {
      for (let i = s.indexOf(l); i >= 0; i = s.indexOf(l, i + 1)) if (i < to && i + l.length > from) return true
      return false
    })
  }

  /** Turns the first match that `read` accepts into a filter and removes its words. One filter per kind. */
  const take = (re: RegExp, kinds: FileFilter['kind'][], read: (m: RegExpExecArray) => { filter: FileFilter; keep?: string } | null) => {
    if (filters.some((f) => kinds.includes(f.kind))) return
    const g = new RegExp(re.source, 'gi')
    for (let m = g.exec(rest); m; m = g.exec(rest)) {
      g.lastIndex = m.index + 1
      const source = m[0].trim()
      if (dismissed(m.index, m.index + m[0].length) || inQuotes(rest, m.index)) continue
      const r = read(m)
      if (!r) continue
      filters.push({ ...r.filter, source })
      rest = `${rest.slice(0, m.index)} ${r.keep ?? ''} ${rest.slice(m.index + m[0].length)}`
      return
    }
  }
  const folder = (m: RegExpExecArray) => (o.folderExists?.(m[1]) ? { filter: { kind: 'folder' as const, value: m[1] } } : null)
  const IN = String.raw`(?<=\s)(?:in|inside|under|from)\s+(?:the\s+|my\s+)?`
  take(new RegExp(`${IN}"([^"]+)"(?:\\s+(?:folder|directory))?(?=\\s)`), ['folder'], folder)
  take(new RegExp(`${IN}([^\\s"]+(?:\\s+[^\\s"]+){0,2}?)\\s+(?:folder|directory)(?=\\s)`), ['folder'], folder)
  take(new RegExp(`${IN}(?:folder|directory)\\s+([^\\s"]+)(?=\\s)`), ['folder'], folder)

  const VERB = String.raw`(?<=\s)(?:(modified|edited|changed|updated|saved|created|taken)\s+)?`
  const date = (verb: string | undefined, prep: string | undefined, s: Span | null) => {
    if (!s) return null
    const p = prep?.trim().toLowerCase()
    const { after, before } = p === 'since' ? { after: s.after } : p === 'after' ? { after: s.before } : p === 'before' || p === 'until' ? { before: s.after } : s
    const field = /created|taken/i.test(verb ?? '') ? { field: 'created' as const } : {}
    return { filter: { kind: 'date' as const, ...(after !== undefined ? { after } : {}), ...(before !== undefined ? { before } : {}), ...field } }
  }
  take(
    new RegExp(`${VERB}((?:from|in|during|since|within|over|before|after)\\s+)?(?:the\\s+)?((?:last|past)\\s+\\d{1,3}\\s+(?:day|week|month|year)s?|(?:this|last|past|previous)\\s+(?:week|month|year)|today|yesterday)(?=\\s)`),
    ['date'],
    (m) => {
      // A bare "today" mid-query may be part of a name; with a lead-in or at the end it is a date.
      if (/^(today|yesterday)$/i.test(m[3]) && !m[1] && !m[2] && rest.slice(m.index + m[0].length).trim()) return null
      return date(m[1], m[2], relativeSpan(m[3], now))
    },
  )
  take(
    new RegExp(`${VERB}((?:from|in|during|since|before|after|until|on)\\s+)(\\d{4}-\\d{2}-\\d{2}|(?:${MONTH})(?:\\s+(?:19|20)\\d{2})?|(?:19|20)\\d{2})(?=\\s)`),
    ['date'],
    (m) => date(m[1], m[2], absoluteSpan(m[3], now)),
  )
  take(/(?<=\s)(?:in|inside|under)\s+(?:the\s+|my\s+)?([^\s"]+(?:\s+[^\s"]+)?)\s*$/, ['folder'], folder)

  take(/(?<=\s)\.?([a-z0-9]{1,12})\s+(?:files?|documents?|docs?)(?=\s)/, ['type', 'ext'], (m) => {
    const w = m[1].toLowerCase()
    const known = Object.hasOwn(KINDS, w) ? KINDS[w] : w === 'pdf' ? family('pdf') : fileType(`x.${w}`) || fileKind(`x.${w}`).family !== 'other' ? ext(w) : null
    return known && { filter: known }
  })
  take(new RegExp(`(?<=\\s)(${Object.keys(PLURALS).join('|')})(?=\\s)`), ['type', 'ext'], (m) => {
    // Only as the thing being asked for: first word, or last and not the object of a preposition ("notes on images").
    const first = !rest.slice(0, m.index).replace(FILLER, '').trim()
    const last = !rest.slice(m.index + m[0].length).trim() && !/\b(?:on|of|about|with|in|for|from|and|or|to)\s*$/i.test(rest.slice(0, m.index))
    if (!first && !last) return null
    const w = m[1].toLowerCase()
    return { filter: PLURALS[w], ...(w === 'screenshots' ? { keep: 'screenshot' } : {}) }
  })

  const phrases: string[] = []
  rest = rest.replace(/"([^"]*)"/g, (_, p: string) => {
    if (p.trim()) phrases.push(p.trim().replace(/\s+/g, ' '))
    return ' '
  })
  rest = rest.replace(/"/g, ' ')
  // Words that only joined the filters to the rest mean nothing on their own.
  if (filters.length) rest = rest.replace(FILLER, ' ').replace(/^\s*(?:files?\s+)?(?:(?:that\s+)?(?:contain(?:s|ing)?|mention(?:s|ing)?)|about|with|on|of|for|called|named|from|in)?\s*(?:an?|the)?\s+(?=\S)/i, ' ').replace(/^\s*(?:files?|documents?)?\s*$/i, '')
  return { text: rest.replace(/\s+/g, ' ').trim(), phrases, filters }
}

const inQuotes = (s: string, at: number) => (s.slice(0, at).match(/"/g)?.length ?? 0) % 2 === 1
