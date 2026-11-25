/**
 * Before/after sheets: the original 0.1 audit capture next to the final foundation captures (Graphite Dark and Light).
 *   node design-audit/tools/compare.mjs [size=1440x900] [states=01-search-landing,04-generated-answer,...]
 * Writes design-audit/screens/foundation-final/before-after/<state>--<size>.png. Real captures only; no app needed.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const size = process.argv[2] ?? '1440x900'
const states = (process.argv[3] ?? '01-search-landing,04-generated-answer,06-citation-preview,10-settings-top,11-settings-model-manager').split(',')
const [W, H] = size.split('x').map(Number)
const screens = new URL('../screens/', import.meta.url)
const out = new URL('foundation-final/before-after/', screens)
mkdirSync(out, { recursive: true })
const cw = Math.round(W / 2)
const cell = (path, label) => {
  const url = new URL(path, screens)
  if (!existsSync(url)) throw new Error(`missing capture: ${path}`)
  return `<figure><img src="${url.href}"><figcaption>${label}</figcaption></figure>`
}
const html = (s) => `<!doctype html><html><head><style>
body{margin:0;background:#777;font:600 15px/1.2 system-ui;color:#111}
.row{display:grid;grid-template-columns:repeat(3,${cw}px);gap:8px;padding:8px}
figure{margin:0;background:#fff} img{width:${cw}px;display:block} figcaption{padding:6px 8px}
h1{margin:8px;font-size:16px;color:#fff}
</style></head><body><h1>${s} · ${size}</h1><div class="row">
${cell(`${s}--${size}.png`, 'Before: 0.1 (original audit)')}
${cell(`foundation-final/${s}--dark--${size}.png`, 'After: Graphite Dark')}
${cell(`foundation-final/${s}--light--${size}.png`, 'After: Graphite Light')}
</div></body></html>`

const tmp = mkdtempSync(join(tmpdir(), 'dd-compare-'))
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9335', `--user-data-dir=${tmp}`, '--hide-scrollbars', '--force-color-profile=srgb', '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let targets = []
for (let i = 0; i < 50 && !targets.length; i++) {
  try {
    targets = (await (await fetch('http://127.0.0.1:9335/json')).json()).filter((t) => t.type === 'page')
  } catch {
    /* Chrome not up yet */
  }
  await sleep(200)
}
const ws = new WebSocket(targets[0].webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r))
let id = 0
const pending = new Map()
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (pending.has(m.id)) {
    pending.get(m.id)(m.result)
    pending.delete(m.id)
  }
})
const send = (method, params = {}) => new Promise((r) => (pending.set(++id, r), ws.send(JSON.stringify({ id, method, params }))))
await send('Emulation.setDeviceMetricsOverride', { width: cw * 3 + 32, height: Math.round((cw * H) / W) + 80, deviceScaleFactor: 1, mobile: false })
for (const s of states) {
  const file = join(tmp, `${s}.html`)
  writeFileSync(file, html(s))
  await send('Page.navigate', { url: pathToFileURL(file).href })
  await sleep(1200)
  const { data } = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(new URL(`${s}--${size}.png`, out), Buffer.from(data, 'base64'))
  console.log('sheet', s, size)
}
ws.close()
chrome.kill()
