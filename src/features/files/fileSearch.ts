import { checkOpen, isDesktop, openFile, revealInFolder } from '../../backend'
import type { FileFamily, FileFilter, FileReason, FileResult } from '../../backend/types'
import { toast } from '../../components/toastStore'
import { formatDate, splitPath } from '../../lib/format'

export const FAMILY_NAME: Record<FileFamily, string> = {
  pdf: 'PDF',
  document: 'Document',
  presentation: 'Presentation',
  text: 'Text',
  code: 'Source code',
  data: 'Data',
  image: 'Image',
  audio: 'Audio',
  video: 'Video',
  archive: 'Archive',
  other: 'Other',
}

const DAY = 86_400_000
export const DATE_PRESETS = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
  { key: 'year', label: 'This year' },
] as const
export type DatePreset = (typeof DATE_PRESETS)[number]['key']

export function dateFilter(preset: DatePreset, now = Date.now()): FileFilter {
  const d = new Date(now)
  const after = {
    today: d.setHours(0, 0, 0, 0),
    '7d': now - 7 * DAY,
    '30d': now - 30 * DAY,
    year: new Date(d.getFullYear(), 0, 1).getTime(),
  }[preset]
  return { kind: 'date', after }
}

/** One manual filter per kind: a new one replaces the old; null clears the kind. */
export function withManual(filters: FileFilter[], kind: FileFilter['kind'], next: FileFilter | null): FileFilter[] {
  const rest = filters.filter((f) => f.kind !== kind)
  return next ? [...rest, next] : rest
}

/** The human wording of a filter token. Parsed date filters keep the words the user typed. */
export function filterLabel(f: FileFilter): { text: string; title?: string } {
  if (f.kind === 'type') return { text: `Type: ${FAMILY_NAME[f.value] ?? f.value}` }
  if (f.kind === 'ext') return { text: `.${f.value.replace(/^\./, '')}` }
  if (f.kind === 'folder') {
    const name = splitPath(f.value.replace(/[\\/]+$/, '')).name || f.value
    return { text: `Folder: ${name}`, title: f.value }
  }
  const field = f.field === 'created' ? 'Created' : 'Modified'
  const day = (t: number) => formatDate(t)
  const range =
    f.after !== undefined && f.before !== undefined
      ? `${day(f.after)} to ${day(f.before - 1)}`
      : f.after !== undefined
        ? `since ${day(f.after)}`
        : f.before !== undefined
          ? `before ${day(f.before)}`
          : 'any time'
  return { text: `${field}: ${f.source?.replace(/^(?:from|in)\s+/i, '') ?? range}`, title: f.source ? range : undefined }
}

/** The file's folder, starting at the indexed folder it is in. Full when no root matches or two roots share a name. */
export function relativeDir(path: string, roots: string[]): string {
  const { dir } = splitPath(path)
  const base = roots.map((r) => r.replace(/[\\/]+$/, ''))
  const inside = (r: string) => r && dir.toLowerCase().startsWith(r.toLowerCase()) && /^([\\/]|$)/.test(dir.slice(r.length))
  const root = base.filter(inside).sort((a, b) => b.length - a.length)[0]
  if (!root) return dir
  const nameOf = (r: string) => splitPath(r).name.toLowerCase()
  if (base.filter((r) => nameOf(r) === nameOf(root)).length > 1) return dir
  return splitPath(root).name + dir.slice(root.length)
}

const REASON_TEXT: Record<Exclude<FileReason, 'name-fuzzy'>, string> = {
  'name-exact': 'Name matches exactly',
  'name-prefix': 'Name starts with your words',
  name: 'Name contains your words',
  phrase: 'Contains the phrase',
  content: 'Text contains your words',
  'content-some': 'Some of your words match',
  path: 'Folder name matches',
  semantic: 'Similar in meaning',
  visual: 'Matched by what it shows',
}
const NAME_ORDER: FileReason[] = ['name-exact', 'name-prefix', 'name', 'name-fuzzy']
const TEXT_ORDER: FileReason[] = ['phrase', 'content', 'content-some']

/** A short plain line: the strongest name reason, the strongest text reason, then folder or meaning. */
export function reasonLine(f: FileResult): string {
  const first = (order: FileReason[]) => order.find((r) => f.reasons.includes(r))
  const parts = [first(NAME_ORDER), first(TEXT_ORDER), f.reasons.includes('path') && 'path', f.reasons.includes('semantic') && 'semantic', f.reasons.includes('visual') && 'visual'].filter(
    (r): r is FileReason => !!r,
  )
  // Recognised text is a reading of a picture, which can be wrong; never present it as the file's own words.
  const text = f.snippet?.source === 'ocr' ? { ...REASON_TEXT, phrase: 'Recognised text has the phrase', content: 'Recognised text has your words', 'content-some': 'Recognised text has some of your words' } : REASON_TEXT
  const lines = parts.map((r) => (r === 'name-fuzzy' ? (f.resembles ? `Name has a similar word: “${f.resembles}”` : 'Name resembles your words') : text[r]))
  if (!first(TEXT_ORDER)) {
    if (f.content === 'listed') lines.push('Found by name and details only')
    else if (f.content === 'pending') lines.push('Contents not read yet')
  }
  return lines.join(' · ')
}

/** Why Open is unavailable, or null when it works. */
export function openBlocker(path: string): string | null {
  if (!isDesktop) return 'Opening files needs the desktop app.'
  const check = checkOpen(path)
  return check.ok ? null : check.reason
}

async function attempt(what: string, fn: () => Promise<void>): Promise<boolean> {
  try {
    await fn()
    return true
  } catch (e) {
    toast({ tone: 'error', title: `Could not ${what}`, body: e instanceof Error ? e.message : String(e) })
    return false
  }
}
export const openPath = (path: string) => attempt('open the file', () => openFile(path))
export const revealPath = (path: string) => attempt('show the folder', () => revealInFolder(path))
export const copyPath = (path: string) =>
  attempt('copy the path', async () => {
    await navigator.clipboard.writeText(path)
    toast({ tone: 'ok', title: 'Path copied' })
  })

/** What the core can draw a thumbnail of (IMAGE_EXTS in core/src/ocr/image.ts). */
export const hasThumbnail = (f: FileResult) => ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'avif'].includes(f.ext)
/** What the reader can show: PDF pages, pictures, and anything that is text. */
export const canRead = (f: FileResult) => f.ext === 'pdf' || f.ext === 'docx' || hasThumbnail(f) || ['text', 'code', 'data'].includes(f.family)

/** Formats the core can draw. Others simply have no picture here. */
export const hasPreview = (f: FileResult) => ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'pdf'].includes(f.ext)

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** The marked line with room around it, kept inside the page. */
export function around(page: { width: number; height: number }, quad: number[]): Box {
  const xs = quad.filter((_, i) => i % 2 === 0)
  const ys = quad.filter((_, i) => i % 2 === 1)
  const left = Math.min(...xs)
  const top = Math.min(...ys)
  const lineH = Math.max(...ys) - top
  const lineW = Math.max(...xs) - left
  const w = Math.min(page.width, Math.max(lineW + lineH * 2, lineH * 12))
  const h = Math.min(page.height, Math.max(lineH * 3, w / 5)) // a long line still gets a strip tall enough to read
  const inside = (v: number, max: number) => Math.max(0, Math.min(v, max))
  return { x: inside(left + lineW / 2 - w / 2, page.width - w), y: inside(top + lineH / 2 - h / 2, page.height - h), w, h }
}

/** Which list was on screen first: what it showed keeps its place, and the other's results go after it. */
export type Lead = 'both' | 'related' | 'pictures'

/**
 * One list from two searches whose scores cannot be compared (different models). Each model's own confidence comes
 * first, then they alternate by position: best of each, then the next of each. A file found both ways is one row.
 */
export function combine(related: FileResult[], pictures: FileResult[], lead: Lead): FileResult[] {
  const both = new Map<string, FileResult>()
  for (const f of [...related, ...pictures]) {
    const had = both.get(f.documentId)
    both.set(f.documentId, had ? { ...had, reasons: [...new Set([...had.reasons, ...f.reasons])], confidence: had.confidence === 'strong' || f.confidence === 'strong' ? 'strong' : 'weak' } : f)
  }
  const order = (lists: FileResult[][]) => {
    const at = new Map<string, number>() // best position in either list
    for (const list of lists) list.forEach((f, i) => at.set(f.documentId, Math.min(at.get(f.documentId) ?? i, i)))
    const rank = (id: string) => (both.get(id)!.confidence === 'strong' ? 0 : 1e6) + at.get(id)!
    return [...at.keys()].sort((a, b) => rank(a) - rank(b)) // stable: at the same place, the first list goes first
  }
  if (lead === 'both') return order([related, pictures]).map((id) => both.get(id)!)
  const [first, then] = lead === 'related' ? [related, pictures] : [pictures, related]
  // What was shown first keeps the order it had on screen, whatever it is found to be as well.
  const shown = [...first].sort((a, b) => Number(b.confidence === 'strong') - Number(a.confidence === 'strong')).map((f) => f.documentId)
  const rest = order([then]).filter((id) => !shown.includes(id))
  return [...shown, ...rest].map((id) => both.get(id)!)
}
