// Child process: one job at a time over IPC. Native decoders and ONNX Runtime may crash on hostile files; only this
// process dies. stdout is closed by the host.
import { SkipFile } from '../extract.ts'
import { createEngine, type OcrEngine } from './engine.ts'
import { decodeImage, decodePage, IMAGE_EXTS, openPdf, pagesWithoutText, pdfLayout, renderPreview } from './image.ts'
import type { HostMessage, WorkerMessage } from './host.ts'
import type { OcrModels, OcrPage, OcrResult, OcrTask, Quad } from './types.ts'

const send = (m: WorkerMessage) => process.send?.(m)
let engine: OcrEngine | undefined

async function ocr(task: OcrTask, models: OcrModels, progress: () => void): Promise<OcrResult> {
  if (task.ext !== 'pdf') {
    if (!IMAGE_EXTS.includes(task.ext)) throw new SkipFile('Unsupported file type')
    const image = await decodeImage(task.path)
    engine ??= await createEngine(models)
    return { pages: [{ page: 1, width: image.width, height: image.height, regions: await engine.recognize(image, progress) }], pageCount: 1 }
  }
  const pdf = await openPdf(task.path)
  try {
    const pageCount = pdf.doc.numPages
    const wanted = task.pages ?? (await pagesWithoutText(pdf.doc))
    const pages: OcrPage[] = []
    for (const p of wanted) {
      if (!Number.isInteger(p) || p < 1 || p > pageCount) continue
      let d
      try {
        d = await decodePage(pdf.doc, p)
      } catch {
        // One broken page must not cost the rest of the document.
        pages.push({ page: p, width: 0, height: 0, regions: [] })
        continue
      }
      engine ??= await createEngine(models)
      const regions = await engine.recognize(d.image, progress)
      pages.push({ page: p, width: d.width, height: d.height, regions: regions.map((r) => ({ ...r, quad: r.quad.map((v) => Math.round((v / d.scale) * 100) / 100) as Quad })) })
    }
    return { pages, pageCount, ...(task.pages ? {} : { textPages: pageCount - wanted.length }) }
  } finally {
    await pdf.close()
  }
}

process.on('message', async (m: HostMessage) => {
  let last = 0
  const progress = () => {
    if (Date.now() - last < 1000) return
    last = Date.now()
    send({ id: m.id, progress: true })
  }
  try {
    const result = m.kind === 'ocr' ? await ocr(m.task, m.models, progress) : m.kind === 'layout' ? await pdfLayout(m.task.path) : await renderPreview(m.task)
    send({ id: m.id, ok: true, result })
  } catch (e) {
    send({ id: m.id, ok: false, skip: e instanceof SkipFile, message: String((e as Error)?.message ?? e) })
  }
})
process.on('disconnect', () => process.exit(0))
