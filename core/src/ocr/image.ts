// Decoding images and PDF pages to RGBA, with limits checked from headers before anything is allocated.
import { readFile, stat } from 'node:fs/promises'
import { createCanvas, loadImage, type Canvas, type Image } from '@napi-rs/canvas'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { SkipFile } from '../extract.ts'
import type { LayoutResult, RenderResult, RenderTask, Rgba } from './types.ts'

export const MAX_PIXELS = 60_000_000
const MAX_SIDE = 32_000 // Skia surfaces stop at 32767
const MAX_BYTES = 200 * 1024 * 1024
const PDF_DPI = 200
const PDF_MAX_PIXELS = 12_000_000

export const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'avif']

/** Pixel size from the file header, by content rather than extension; null when it is not a supported image. */
export function imageSize(b: Buffer): { width: number; height: number } | null {
  try {
    return headerSize(b)
  } catch (e) {
    if (e instanceof RangeError) return null // header cut short
    throw e
  }
}

function headerSize(b: Buffer): { width: number; height: number } | null {
  if (b.length < 16) return null
  const tag = (at: number, n = 4) => b.toString('latin1', at, at + n)
  if (b.readUInt32BE(0) === 0x89504e47) return tag(12) === 'IHDR' ? { width: b.readUInt32BE(16), height: b.readUInt32BE(20) } : null
  if (tag(0, 3) === 'GIF') {
    // The first frame may be larger than the declared screen.
    let width = b.readUInt16LE(6), height = b.readUInt16LE(8)
    let at = 13 + (b[10] & 0x80 ? 3 << ((b[10] & 7) + 1) : 0)
    while (b[at] === 0x21) {
      at += 2
      while (b[at]) at += b[at] + 1
      at++
    }
    if (b[at] === 0x2c) {
      width = Math.max(width, b.readUInt16LE(at + 1) + b.readUInt16LE(at + 5))
      height = Math.max(height, b.readUInt16LE(at + 3) + b.readUInt16LE(at + 7))
    }
    return { width, height }
  }
  if (tag(0, 2) === 'BM') return b.readUInt32LE(14) === 12 ? { width: b.readUInt16LE(18), height: b.readUInt16LE(20) } : { width: Math.abs(b.readInt32LE(18)), height: Math.abs(b.readInt32LE(22)) }
  if (tag(0) === 'RIFF' && tag(8) === 'WEBP') {
    const kind = tag(12)
    if (kind === 'VP8X') return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 }
    if (kind === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff }
    if (kind !== 'VP8L') return null
    const v = b.readUInt32LE(21)
    return { width: (v & 0x3fff) + 1, height: ((v >>> 14) & 0x3fff) + 1 }
  }
  if (tag(4) === 'ftyp' && /avif|avis|mif1/.test(tag(8, 24))) {
    let size: { width: number; height: number } | null = null
    for (let at = b.indexOf('ispe'); at >= 0 && at < 1 << 20; at = b.indexOf('ispe', at + 4)) {
      const width = b.readUInt32BE(at + 8), height = b.readUInt32BE(at + 12)
      if (!size || width * height > size.width * size.height) size = { width, height }
    }
    return size
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let at = 2; at < b.length; ) {
      if (b[at] !== 0xff) return null
      const m = b[at + 1]
      if (m === 0xff) at++
      else if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) at += 2
      else if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: b.readUInt16BE(at + 7), height: b.readUInt16BE(at + 5) }
      else if (m === 0xd9 || m === 0xda) return null
      else at += 2 + b.readUInt16BE(at + 2)
    }
  }
  return null
}

async function readLimited(path: string): Promise<Buffer> {
  const s = await stat(path).catch((e: Error) => {
    throw new SkipFile('Unreadable file: ' + e.message)
  })
  if (!s.isFile()) throw new SkipFile('Not a file')
  if (s.size > MAX_BYTES) throw new SkipFile('File too large')
  return readFile(path).catch((e: Error) => {
    throw new SkipFile('Unreadable file: ' + e.message)
  })
}

async function openImage(buf: Buffer): Promise<Image> {
  const size = imageSize(buf)
  if (!size) throw new SkipFile('Unsupported or damaged image')
  const { width, height } = size
  if (!width || !height) throw new SkipFile('Damaged image')
  if (width * height > MAX_PIXELS || Math.max(width, height) > MAX_SIDE) throw new SkipFile('Image too large (' + width + ' × ' + height + ')')
  let image: Image
  try {
    image = await loadImage(buf) // applies EXIF orientation; animations decode to their first frame
  } catch (e) {
    throw new SkipFile('Unreadable image: ' + (e as Error).message)
  }
  if (!image.width || !image.height || image.width * image.height > MAX_PIXELS) throw new SkipFile('Damaged image')
  return image
}

function paint(image: Image, width: number, height: number): Canvas {
  const canvas = createCanvas(width, height)
  const g = canvas.getContext('2d')
  g.fillStyle = '#fff'
  g.fillRect(0, 0, width, height)
  g.imageSmoothingQuality = 'high'
  g.drawImage(image, 0, 0, width, height)
  return canvas
}

function pixels(canvas: Canvas): Rgba {
  const { width, height } = canvas
  return { data: canvas.getContext('2d').getImageData(0, 0, width, height).data, width, height }
}

/** fit: the size to scale to while painting, so that a large picture is not copied in full. */
export async function decodeImage(path: string, fit: (width: number, height: number) => [number, number] = (w, h) => [w, h]): Promise<Rgba> {
  const image = await openImage(await readLimited(path))
  return pixels(paint(image, ...fit(image.width, image.height)))
}

export interface Pdf {
  doc: PDFDocumentProxy
  close(): Promise<void>
}

export async function openPdf(path: string): Promise<Pdf> {
  const data = new Uint8Array(await readLimited(path))
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const asset = (dir: string) => import.meta.resolve('pdfjs-dist/' + dir + '/')
  // Scans are mostly JBIG2 and JPEG 2000, which pdf.js decodes with its bundled WebAssembly.
  // shortcut: an embedded image above maxImageSize renders blank; raise the limit if large-format scans matter.
  const task = pdfjs.getDocument({ data, useSystemFonts: false, verbosity: 0, maxImageSize: MAX_PIXELS, wasmUrl: asset('wasm'), standardFontDataUrl: asset('standard_fonts'), cMapUrl: asset('cmaps'), cMapPacked: true })
  try {
    return { doc: await task.promise, close: () => task.destroy() }
  } catch (e) {
    await task.destroy().catch(() => {})
    const msg = String((e as Error).message ?? e)
    throw new SkipFile(/password/i.test(msg) ? 'Password-protected PDF' : 'Unreadable PDF: ' + msg)
  }
}

/** Same test as extract.ts: a page has text when anything but whitespace comes out of its text layer. */
export async function pagesWithoutText(doc: PDFDocumentProxy): Promise<number[]> {
  const out: number[] = []
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p)
    const { items } = await page.getTextContent()
    if (!items.some((i) => 'str' in i && i.str.trim())) out.push(p)
    page.cleanup()
  }
  return out
}

async function paintPage(doc: PDFDocumentProxy, p: number, fit: (w: number, h: number) => number): Promise<{ canvas: Canvas; scale: number; width: number; height: number }> {
  const page = await doc.getPage(p)
  const { width, height } = page.getViewport({ scale: 1 })
  const scale = fit(width, height)
  const viewport = page.getViewport({ scale })
  const canvas = createCanvas(Math.max(1, Math.round(viewport.width)), Math.max(1, Math.round(viewport.height)))
  // pdf.js types only know the DOM canvas; the Node build draws on this one.
  await page.render({ canvas: canvas as never, viewport }).promise
  page.cleanup()
  return { canvas, scale, width, height }
}

/** One page at about 200 dpi (less for posters). Coordinates divided by scale are PDF page units. */
export async function decodePage(doc: PDFDocumentProxy, p: number): Promise<{ image: Rgba; scale: number; width: number; height: number }> {
  const { canvas, ...rest } = await paintPage(doc, p, (w, h) => Math.min(PDF_DPI / 72, Math.sqrt(PDF_MAX_PIXELS / (w * h)), MAX_SIDE / Math.max(w, h)))
  return { image: pixels(canvas), ...rest }
}

// The document last drawn from stays open: turning pages must not read and parse a large PDF each time. It is keyed by
// size and time as well as path, so a changed file is read again; the child is stopped when idle, which frees it.
let kept: { key: string; pdf: Pdf } | null = null

async function keptPdf(path: string): Promise<Pdf> {
  const s = await stat(path).catch((e: Error) => {
    throw new SkipFile('Unreadable file: ' + e.message)
  })
  const key = `${path}|${s.size}|${s.mtimeMs}`
  if (kept?.key !== key) {
    await kept?.pdf.close().catch(() => {})
    kept = null
    kept = { key, pdf: await openPdf(path) }
  }
  return kept.pdf
}

/** shortcut: pages beyond MAX_PAGES are not listed; raise it if anyone reads longer books. */
const MAX_PAGES = 3000

export async function pdfLayout(path: string): Promise<LayoutResult> {
  const { doc } = await keptPdf(path)
  const pages: LayoutResult['pages'] = []
  for (let p = 1; p <= Math.min(doc.numPages, MAX_PAGES); p++) {
    const page = await doc.getPage(p)
    const { width, height } = page.getViewport({ scale: 1 })
    pages.push([width, height])
    page.cleanup()
  }
  return { pages }
}

export async function renderPreview(task: RenderTask): Promise<RenderResult> {
  const side = Math.min(2600, Math.max(64, Math.round(task.maxSide) || 64))
  let canvas: Canvas, scale: number
  if (task.ext === 'pdf') {
    const pdf = await keptPdf(task.path)
    const p = task.page ?? 1
    if (!Number.isInteger(p) || p < 1 || p > pdf.doc.numPages) throw new SkipFile('No such page')
    ;({ canvas, scale } = await paintPage(pdf.doc, p, (w, h) => side / Math.max(w, h)))
  } else if (IMAGE_EXTS.includes(task.ext)) {
    const image = await openImage(await readLimited(task.path))
    scale = Math.min(1, side / Math.max(image.width, image.height))
    canvas = paint(image, Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)))
  } else throw new SkipFile('Unsupported file type')
  return { data: (await canvas.encode('jpeg', 85)).toString('base64'), width: canvas.width, height: canvas.height, scale }
}
