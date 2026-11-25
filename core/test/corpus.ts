/** Builds a small, known corpus on disk: real PDF and DOCX bytes, not mocks. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'

/** Minimal valid PDF, one text line per page (Helvetica). */
export function makePdf(pages: string[]): Buffer {
  const objs: string[] = []
  const kids = pages.map((_, i) => `${3 + i * 2} 0 R`).join(' ')
  const fontId = 3 + pages.length * 2
  objs.push('<</Type/Catalog/Pages 2 0 R>>')
  objs.push(`<</Type/Pages/Kids[${kids}]/Count ${pages.length}>>`)
  pages.forEach((text, i) => {
    const stream = `BT /F1 12 Tf 72 720 Td (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`
    objs.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents ${4 + i * 2} 0 R/Resources<</Font<</F1 ${fontId} 0 R>>>>>>`)
    objs.push(`<</Length ${stream.length}>>\nstream\n${stream}\nendstream`)
  })
  objs.push('<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>')
  let out = '%PDF-1.4\n'
  const offsets = objs.map((o, i) => {
    const at = out.length
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
    return at
  })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

/** Minimal DOCX with headings, paragraphs and one table. */
export async function makeDocx(blocks: ({ h: string } | { p: string } | { table: string[][] })[]): Promise<Buffer> {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const para = (t: string, style?: string) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${esc(t)}</w:t></w:r></w:p>`
  const body = blocks
    .map((b) =>
      'h' in b ? para(b.h, 'Heading1') : 'p' in b ? para(b.p) : `<w:tbl>${b.table.map((r) => `<w:tr>${r.map((c) => `<w:tc>${para(c)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`,
    )
    .join('')
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
  )
  zip.file('_rels/.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`)
  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`)
  zip.file('word/styles.xml', `<?xml version="1.0"?><w:styles ${W}><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`)
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`)
  return zip.generateAsync({ type: 'nodebuffer' })
}

export async function writeCorpus(root: string): Promise<void> {
  const put = (rel: string, data: string | Buffer) => {
    mkdirSync(join(root, rel, '..'), { recursive: true })
    writeFileSync(join(root, rel), data)
  }
  put(
    'Semester 3/Maths/pde-notes.md',
    '# Partial differential equations\n\nThe heat equation u_t = k u_xx is solved by separation of variables.\n\n## Wave equation\n\nD\'Alembert gives the general solution of the one-dimensional wave equation.\n',
  )
  put('Semester 3/BACSE103/lab-manual.txt', 'BACSE103 Lab 4: implement the Newton-Raphson method to find roots of f(x) = x^3 - 2x - 5.\nReport the number of iterations to converge.')
  put(
    'code/sorting.py',
    'import random\n\ndef bubble_sort(xs):\n    """Sort a list in place by repeatedly swapping neighbours."""\n    for i in range(len(xs)):\n        for j in range(len(xs) - i - 1):\n            if xs[j] > xs[j + 1]:\n                xs[j], xs[j + 1] = xs[j + 1], xs[j]\n    return xs\n\ndef merge_sort(xs):\n    if len(xs) <= 1:\n        return xs\n    mid = len(xs) // 2\n    return merge(merge_sort(xs[:mid]), merge_sort(xs[mid:]))\n',
  )
  put('data/grades.csv', 'student,course,grade\n' + Array.from({ length: 60 }, (_, i) => `s${i},BECE102,${['A', 'B', 'C'][i % 3]}`).join('\n'))
  put('Semester 3/OS/Lecture 07 - Memory management.pdf', makePdf(['Virtual memory and paging', 'Page replacement: LRU and FIFO with Belady anomaly']))
  put(
    'Semester 3/EEE/transistors.docx',
    await makeDocx([
      { h: 'BJT versus MOSFET' },
      { p: 'A MOSFET is voltage-controlled with an insulated gate; a BJT is current-controlled through its base.' },
      { table: [['Property', 'BJT', 'MOSFET'], ['Input impedance', 'low', 'very high']] },
    ]),
  )
  put('screenshots/zener.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  put('code/node_modules/ignored.js', 'console.log("never indexed")')
  put('.hidden/secret.txt', 'never indexed')
  put('drafts/scratch.tmp.txt', 'excluded by pattern')
}
