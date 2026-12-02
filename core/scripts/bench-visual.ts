/**
 * Retrieval quality and speed of the visual search model over a folder of pictures plus the drawn ones.
 *   node core/scripts/bench-visual.ts <folder> <models root> [--tokens=140] [--gpu] [--speed]
 * Queries and right answers: core/test/fixtures/visual-queries.json (patterns over file names). --gpu evaluates with the
 * WebGPU provider, which gives the same vectors; --speed times the real child process on the CPU instead.
 */
import { readdirSync, writeFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { execFileSync } from 'node:child_process'
import { modelDir } from '../src/model.ts'
import { decodeImage, IMAGE_EXTS } from '../src/ocr/image.ts'
import { fitSize, IMAGE_TOKENS, shorten, VisualEngine } from '../src/visual/engine.ts'
import { VisualHost } from '../src/visual/host.ts'
import { VISUAL } from '../src/visual/manifest.ts'
import { drawing, DRAWINGS } from '../test/fixtures/visual-render.ts'

const [folder, root] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
if (!root) throw new Error('usage: bench-visual.ts <folder> <models root> [--tokens=140] [--gpu] [--speed]')
const dir = modelDir(root, VISUAL)
const tokens = Number(process.argv.find((a) => a.startsWith('--tokens='))?.slice(9) ?? IMAGE_TOKENS)
const tmp = mkdtempSync(join(tmpdir(), 'deaddrop-visual-'))
const dot = (a: Float32Array, b: Float32Array) => a.reduce((s, x, i) => s + x * b[i], 0)
const q = (v: number[], p: number) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(p * v.length))]
const f3 = (x: number) => x.toFixed(3)
const spread = (v: number[]) => v.length + ': ' + [0, 0.05, 0.25, 0.5, 0.75, 0.95, 1].map((p) => f3(q(v, p))).join(' ')

try {
  await (process.argv.includes('--speed') ? speed() : quality())
} finally {
  rmSync(tmp, { recursive: true, force: true })
}

async function speed() {
  const hold = setInterval(() => {}, 1000) // the host alone does not keep this process alive
  const host = new VisualHost({ modelDir: dir })
  const time = async (run: () => Promise<unknown>) => {
    const t = performance.now()
    await run()
    return Math.round(performance.now() - t)
  }
  const peak = () => execFileSync('powershell', ['-NoProfile', '-Command', '(Get-Process -Id ' + host.pid + ').PeakWorkingSet64 / 1MB']).toString().trim().split(/[.,]/)[0] + ' MB peak'
  console.log(cpus()[0].model, cpus().length, 'threads')
  console.log('first query (child, tokenizer, text model):', await time(() => host.embedText('warm up')), 'ms;', peak())
  const warm: number[] = []
  for (let i = 0; i < 40; i++) warm.push(await time(() => host.embedText('a red house near lake number ' + i)))
  console.log('warm query p50', q(warm, 0.5), 'p95', q(warm, 0.95), 'ms')
  for (const [w, h] of [[640, 480], [1920, 1080], [4000, 3000], [7680, 4320]]) {
    const c = createCanvas(w, h)
    c.getContext('2d').drawImage(drawing('house'), 0, 0, w, h)
    const path = join(tmp, w + '.jpg')
    writeFileSync(path, c.toBuffer('image/jpeg'))
    const ms: number[] = []
    for (let i = 0; i < 6; i++) ms.push(await time(() => host.embedImage({ path, ext: 'jpg' })))
    console.log(w + '×' + h, 'first', ms[0], 'p50', q(ms.slice(1), 0.5), 'p95', q(ms.slice(1), 0.95), 'ms;', peak())
  }
  const path = join(tmp, '1920.jpg')
  const stop = new AbortController()
  const image = host.embedImage({ path, ext: 'jpg' }, stop.signal).catch(() => {})
  await new Promise((r) => setTimeout(r, 300))
  console.log('abort', await time(() => (stop.abort(), image)), 'ms')
  console.log('query waiting behind that image', await time(() => host.embedText('next')), 'ms')
  await host.close()
  clearInterval(hold)
}

async function quality() {
  const engine = new VisualEngine(dir, process.argv.includes('--gpu') ? ['webgpu', 'cpu'] : undefined)
  const fit = (w: number, h: number) => fitSize(w, h, tokens)
  const embed = async (path: string) => engine.embedImage(await decodeImage(path, fit))
  const paths = new Map(readdirSync(folder).filter((f) => IMAGE_EXTS.includes(extname(f).slice(1).toLowerCase())).map((f) => [f, join(folder, f)]))
  for (const d of DRAWINGS) {
    const path = join(tmp, 'gen-' + d + '.png')
    writeFileSync(path, drawing(d).toBuffer('image/png'))
    paths.set('gen-' + d + '.png', path)
  }
  const { queries, groups } = JSON.parse(readFileSync(new URL('../test/fixtures/visual-queries.json', import.meta.url), 'utf8')) as { queries: [string, string | null][]; groups: Record<string, string> }
  const images = new Map<string, Float32Array>()
  const t = performance.now()
  for (const [name, path] of paths) images.set(name, await embed(path))
  console.log(images.size + ' images, ' + tokens + ' tokens, ' + Math.round((performance.now() - t) / images.size) + ' ms each')
  const texts: Float32Array[] = []
  for (const [text] of queries) texts.push(await engine.embedText(text))
  const copies = [] as { of: string; kind: string; v: Float32Array }[]
  for (const [name, path] of [...paths].filter((_, i) => i % 6 === 0)) {
    const im = await loadImage(path)
    const make = async (kind: string, w: number, h: number, zoom: number, quality: number) => {
      const c = createCanvas(Math.round(w), Math.round(h))
      c.getContext('2d').drawImage(im, (im.width * (1 - zoom)) / 2, (im.height * (1 - zoom)) / 2, im.width * zoom, im.height * zoom, 0, 0, c.width, c.height)
      const p = join(tmp, 'copy.jpg')
      writeFileSync(p, c.toBuffer('image/jpeg', quality))
      copies.push({ of: name, kind, v: await embed(p) })
    }
    await make('quarter size', im.width / 4, im.height / 4, 1, 90)
    await make('jpeg q25', im.width, im.height, 1, 25)
    await make('crop 80%', im.width * 0.8, im.height * 0.8, 0.8, 90)
    await make('crop 50%', im.width * 0.5, im.height * 0.5, 0.5, 90)
  }

  for (const dims of [768, 512, 256, 128]) {
    const cut = (v: Float32Array) => shorten(v, dims)
    const small = [...images].map(([name, v]) => ({ name, v: cut(v) }))
    const rank = (v: Float32Array) => small.map(({ name, v: w }) => ({ name, s: dot(v, w) })).sort((a, b) => b.s - a.s)
    let at1 = 0, at5 = 0, rr = 0
    const misses: string[] = [], rightTop: number[] = [], right: number[] = [], wrong: number[] = [], none: number[] = [], gap: number[] = []
    const rows: { top: { name: string; s: number; ok: boolean }[]; answer: boolean; total: number }[] = []
    queries.forEach(([text, pattern], i) => {
      const hits = rank(cut(texts[i])).map((h) => ({ ...h, ok: !!pattern && new RegExp(pattern).test(h.name) }))
      rows.push({ top: hits, answer: !!pattern, total: hits.filter((h) => h.ok).length })
      if (!pattern) return void none.push(hits[0].s)
      const first = hits.findIndex((h) => h.ok)
      if (first < 0) throw new Error('no picture for: ' + text)
      if (first === 0) at1++
      if (first < 5) at5++
      rr += 1 / (first + 1)
      if (first) misses.push(text + ' -> ' + (first + 1) + ' (' + f3(hits[first].s) + ' vs ' + hits[0].name + ' ' + f3(hits[0].s) + ')')
      rightTop.push(hits[first].s)
      for (const h of hits) {
        if (h.ok) {
          right.push(h.s)
          gap.push(hits[0].s - h.s)
        } else wrong.push(h.s)
      }
    })
    const n = rightTop.length
    console.log('\n' + dims + ' dims: recall@1 ' + f3(at1 / n) + ' @5 ' + f3(at5 / n) + ' MRR ' + f3(rr / n) + ' (' + n + ' queries, ' + none.length + ' without an answer)')
    if (dims !== 768 && !process.argv.includes('--all')) continue
    console.log('min p5 p25 p50 p75 p95 max')
    console.log('best right ', spread(rightTop))
    console.log('every right', spread(right))
    console.log('wrong      ', spread(wrong))
    console.log('no-answer top', spread(none))
    console.log('right behind the best', spread(gap))
    console.log('misses:\n  ' + misses.join('\n  '))
    console.log('no-answer: ' + queries.flatMap(([text, p], i) => (p ? [] : [text + ' ' + rows[i].top[0].name + ' ' + f3(rows[i].top[0].s)])).join(' | '))
    const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length
    const deviation = (r: (typeof rows)[0]) => {
      const s = r.top.map((h) => h.s)
      const m = mean(s)
      return (s[0] - m) / Math.sqrt(mean(s.map((x) => (x - m) ** 2)))
    }
    console.log('best over the mean of all, in deviations: answered', spread(rows.filter((r) => r.answer).map(deviation)), '| not', spread(rows.filter((r) => !r.answer).map(deviation)))
    console.log('floor/margin: answered queries keeping a right hit, right hits kept, precision, no-answer queries left empty, results per answered query')
    const top = [...rightTop].sort((a, b) => a - b)
    for (const floor of [0, q(top, 0.02), q(top, 0.05), q(top, 0.1), q(top, 0.2)]) {
      for (const margin of [0.03, 0.05, 0.08, 0.12, 1]) {
        let found = 0, kept = 0, shown = 0, silent = 0
        for (const r of rows) {
          const hits = r.top.filter((h) => h.s >= floor && h.s >= r.top[0].s - margin)
          if (!r.answer) silent += hits.length ? 0 : 1
          else {
            found += hits.some((h) => h.ok) ? 1 : 0
            kept += hits.filter((h) => h.ok).length / r.total
            shown += hits.length
          }
        }
        console.log('  ' + f3(floor) + ' / ' + margin + ': ' + [found / n, kept / n].map(f3).join(' '), f3(rows.filter((r) => r.answer).reduce((s, r) => s + r.top.filter((h) => h.ok && h.s >= floor && h.s >= r.top[0].s - margin).length, 0) / shown), silent + '/' + none.length, (shown / n).toFixed(1))
      }
    }
    console.log('image to image')
    for (const kind of [...new Set(copies.map((c) => c.kind))]) {
      const set = copies.filter((c) => c.kind === kind)
      console.log('  ' + kind, spread(set.map((c) => dot(cut(c.v), cut(images.get(c.of)!)))), 'first', set.filter((c) => rank(cut(c.v))[0].name === c.of).length + '/' + set.length)
    }
    const names = [...images.keys()]
    const inGroup = Object.entries(groups).map(([g, p]) => [g, new RegExp(p)] as const)
    const photo: number[] = [], app: number[] = [], sameApp: number[] = [], other: number[] = [], mixed: number[] = []
    const closest: [number, string][] = []
    for (let i = 0; i < names.length; i++) {
      for (let j = 0; j < i; j++) {
        const s = dot(small[i].v, small[j].v)
        const shared = inGroup.filter(([, p]) => p.test(names[i]) && p.test(names[j])).map(([g]) => g)
        if (shared.some((g) => g !== 'app')) (shared.includes('app') ? app : photo).push(s)
        else if (shared.length) sameApp.push(s)
        else {
          ;(names[i].slice(0, 3) === names[j].slice(0, 3) ? other : mixed).push(s)
          closest.push([s, names[i] + ' ' + names[j]])
        }
      }
    }
    console.log('  same subject', spread(photo))
    console.log('  same screen, dark or light or older', spread(app))
    console.log('  other screens of one app', spread(sameApp))
    console.log('  unrelated, same kind', spread(other))
    console.log('  unrelated, different kind', spread(mixed))
    const groupsOf = (name: string) => inGroup.filter(([, p]) => p.test(name)).map(([g]) => g)
    const grouped = names.filter((x) => groupsOf(x).length)
    for (const floor of [0.75, 0.8, 0.85, 0.88, 0.9]) {
      for (const margin of [0.05, 0.1, 1]) {
        let kept = 0, ok = 0, shown = 0
        for (const x of grouped) {
          const mine = groupsOf(x)
          const others = rank(cut(images.get(x)!)).filter((h) => h.name !== x)
          const same = (h: { name: string }) => groupsOf(h.name).some((g) => mine.includes(g))
          const hits = others.filter((h) => h.s >= floor && h.s >= others[0].s - margin).slice(0, 10)
          ok += hits.filter(same).length
          shown += hits.length
          kept += hits.filter(same).length / Math.min(10, others.filter(same).length)
        }
        console.log('  floor ' + floor + ' margin ' + margin + ': same subject kept ' + f3(kept / grouped.length) + ', precision ' + f3(ok / shown) + ', shown ' + (shown / grouped.length).toFixed(1))
      }
    }
    console.log('  closest unrelated:\n    ' + closest.sort((a, b) => b[0] - a[0]).slice(0, 12).map(([s, p]) => f3(s) + ' ' + p).join('\n    '))
  }
}
