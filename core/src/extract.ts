import { readFile } from 'node:fs/promises'
import type { ExtractResult, FileFamily, Section } from './types.ts'

/** Raised for files we deliberately do not index (reason is shown to the user). */
export class SkipFile extends Error {}

export async function extract(path: string, ext: string, family: FileFamily): Promise<ExtractResult> {
  if (ext === 'pdf') return extractPdf(path)
  if (ext === 'docx') return extractDocx(path)
  // shortcut: images need OCR (tesseract.js, phase 3b); until then they are recorded, not searched by content.
  if (family === 'image') throw new SkipFile('OCR is not implemented yet')
  const text = await readText(path)
  if (ext === 'csv') return { sections: csvSections(text) }
  if (family === 'code') return { sections: codeSections(text) }
  if (ext === 'md' || ext === 'markdown') return { sections: markdownSections(text) }
  return { sections: [{ text, source: 'text' }] }
}

async function readText(path: string): Promise<string> {
  const buf = await readFile(path)
  if (buf.subarray(0, 8000).includes(0)) throw new SkipFile('Binary content')
  return buf.toString('utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n')
}

export function markdownSections(text: string): Section[] {
  const out: Section[] = []
  let heading: string | undefined
  let buf: string[] = []
  let inFence = false
  const flush = () => {
    const t = buf.join('\n').trim()
    if (t) out.push({ text: t, heading, source: 'text' })
    buf = []
  }
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence
    const m = !inFence && /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (m) {
      flush()
      heading = m[2]
    }
    buf.push(line)
  }
  flush()
  return out
}

/** Top-level declarations start a new section, so functions and classes stay whole where possible. */
const DECL = /^(export\s+)?(default\s+)?(async\s+)?(def|class|function|interface|type|enum|struct|public|private|protected|static|template|(?:(?:unsigned|const|static)\s+)?(?:void|int|char|float|double|bool|auto|long|short)\b)/
export function codeSections(text: string): Section[] {
  const out: Section[] = []
  let heading: string | undefined
  let buf: string[] = []
  const flush = () => {
    const t = buf.join('\n').trim()
    if (t) out.push({ text: t, heading, source: 'text' })
    buf = []
  }
  for (const line of text.split('\n')) {
    if (DECL.test(line)) {
      flush()
      heading = line.trim().replace(/[{:]\s*$/, '').slice(0, 80)
    }
    buf.push(line)
  }
  flush()
  return out
}

/** Groups rows and repeats the header in each group so every chunk stays readable on its own. */
export function csvSections(text: string, rowsPerSection = 25): Section[] {
  // shortcut: line-based; quoted fields containing newlines split across rows. Use a real CSV parser if that shows up.
  const lines = text.split('\n').filter((l) => l.trim())
  if (!lines.length) return []
  const [header, ...rows] = lines
  const out: Section[] = []
  for (let i = 0; i < rows.length; i += rowsPerSection) {
    out.push({ text: [header, ...rows.slice(i, i + rowsPerSection)].join('\n'), heading: `Rows ${i + 1}–${Math.min(rows.length, i + rowsPerSection)}`, source: 'text' })
  }
  return out.length ? out : [{ text: header, source: 'text' }]
}

async function extractPdf(path: string): Promise<ExtractResult> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const data = new Uint8Array(await readFile(path))
  const task = pdfjs.getDocument({ data, useSystemFonts: false, verbosity: 0 })
  let doc
  try {
    doc = await task.promise
  } catch (e) {
    const msg = String((e as Error).message ?? e)
    throw new SkipFile(/password/i.test(msg) ? 'Password-protected PDF' : `Unreadable PDF: ${msg}`)
  }
  const sections: Section[] = []
  let textPages = 0
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p)
    const tc = await page.getTextContent()
    let text = ''
    for (const item of tc.items) {
      if (!('str' in item)) continue
      text += item.str + (item.hasEOL ? '\n' : item.str.endsWith(' ') ? '' : ' ')
    }
    text = text.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim()
    if (text) {
      textPages++
      sections.push({ text, page: p, source: 'text' })
    }
    page.cleanup()
  }
  const info = (await doc.getMetadata().catch(() => null))?.info as Record<string, unknown> | undefined
  const pageCount = doc.numPages
  await task.destroy()
  // shortcut: scanned pages (no text layer) need OCR (phase 3b); they are counted so the UI can say so.
  const meta: Record<string, string | number> = { textPages }
  if (typeof info?.Title === 'string' && info.Title.trim()) meta.title = info.Title.trim()
  if (typeof info?.Author === 'string' && info.Author.trim()) meta.author = info.Author.trim()
  if (textPages === 0) throw new SkipFile('Scanned PDF with no text layer (needs OCR)')
  return { sections, pageCount, meta }
}

const decode = (s: string) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim()

async function extractDocx(path: string): Promise<ExtractResult> {
  const mammoth = (await import('mammoth')).default
  let html: string
  try {
    html = (await mammoth.convertToHtml({ path })).value
  } catch (e) {
    throw new SkipFile(`Unreadable DOCX: ${(e as Error).message}`)
  }
  const sections: Section[] = []
  let heading: string | undefined
  let buf: string[] = []
  const flush = () => {
    const t = buf.join('\n').trim()
    if (t) sections.push({ text: t, heading, source: 'text' })
    buf = []
  }
  // Blocks in document order: headings start sections; tables become one "a | b | c" line per row.
  for (const m of html.matchAll(/<(h[1-6]|p|li|table)[^>]*>([\s\S]*?)<\/\1>/g)) {
    const [, tag, inner] = m
    if (tag.startsWith('h')) {
      flush()
      heading = decode(inner)
      buf.push(heading)
    } else if (tag === 'table') {
      for (const row of inner.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
        buf.push([...row[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => decode(c[1])).join(' | '))
      }
    } else {
      const t = decode(inner)
      if (t) buf.push(t)
    }
  }
  flush()
  return { sections }
}
