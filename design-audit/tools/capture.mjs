/**
 * Design audit capture: drives headless Chrome over the DevTools protocol (no Playwright needed)
 * against the running dev UI (npm run dev + npm run core:dev) and saves real screenshots.
 *   node design-audit/tools/capture.mjs [states=all|nocore] [widths=1920x1080,1440x900,1280x800] [theme=light|dark] [subfolder]
 * DD_FORCED_COLORS=1 emulates Windows High Contrast. Uses the test corpus in .deaddrop-dev only; never touches the user's own documents.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = 'http://localhost:1420'
const mode = process.argv[2] ?? 'all'
const sizes = (process.argv[3] ?? '1920x1080,1440x900,1280x800').split(',').map((s) => s.split('x').map(Number))
const theme = process.argv[4] // light | dark; omitted for the 0.1 baseline captures
const OUT = new URL(`../screens/${process.argv[5] ? `${process.argv[5]}/` : ''}`, import.meta.url)
mkdirSync(OUT, { recursive: true })

const port = 9333
const profile = mkdtempSync(join(tmpdir(), 'dd-audit-chrome-'))
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--hide-scrollbars', '--force-color-profile=srgb', '--no-first-run', 'about:blank'], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let targets
for (let i = 0; i < 50; i++) {
  try {
    targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
    if (targets.length) break
  } catch {}
  await sleep(200)
}
const page = targets.find((t) => t.type === 'page')
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r))
let id = 0
const pending = new Map()
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m)
    pending.delete(m.id)
  }
})
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const i = ++id
    pending.set(i, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)))
    ws.send(JSON.stringify({ id: i, method, params }))
  })
const js = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value
const waitFor = async (expr, ms = 20000) => {
  const t = Date.now()
  while (Date.now() - t < ms) {
    try {
      if (await js(expr)) return true
    } catch {
      /* page navigating: try again */
    }
    await sleep(250)
  }
  return false
}
const go = async (hash) => {
  await send('Page.navigate', { url: `${BASE}/${hash}` })
  await sleep(400)
  await send('Page.reload', { ignoreCache: false })
  await waitFor(`document.querySelector('.app') !== null`)
  await sleep(900)
}
const type = async (text) => {
  await js(`(() => { const i = document.querySelector('.sf-input'); i.focus(); i.select(); return true })()`)
  await send('Input.insertText', { text })
  await sleep(200)
}
const enter = async () => {
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
}
const index = []
const shot = async (name, w, h, note) => {
  await sleep(450) // let entrance animations settle
  const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  const file = `${name}${theme ? `--${theme}` : ''}--${w}x${h}.png`
  writeFileSync(new URL(file, OUT), Buffer.from(data, 'base64'))
  index.push({ file, state: name, viewport: `${w}x${h}`, ...(theme ? { theme } : {}), note })
  console.log('saved', file)
}

await send('Page.enable')
await send('Runtime.enable')
// DD_FORCED_COLORS=1 renders as Windows High Contrast does (forced-colors: active).
if (process.env.DD_FORCED_COLORS) await send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] })
// The app reads the theme before first paint (public/theme-init.js); set it before any page script runs.
if (theme) await send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('deaddrop.theme', ${JSON.stringify(JSON.stringify(theme))})` })
for (const [w, h] of sizes) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false })
  if (mode === 'nocore') {
    await go('#/search')
    await shot('90-browser-preview-landing', w, h, 'No core running: browser preview landing')
    await type('Compare forward bias and reverse bias')
    await enter()
    await sleep(1500)
    await shot('91-browser-preview-search-unavailable', w, h, 'No core: search explains it runs in the desktop app')
    await go('#/settings')
    await shot('92-browser-preview-settings', w, h, 'No core: settings without model manager')
    continue
  }
  await go('#/search')
  await js(`document.activeElement && document.activeElement.blur(), true`)
  await shot('01-search-landing', w, h, 'Search home with recent searches and indexed folder')
  await js(`document.querySelector('.sf-input').focus(), true`)
  await sleep(300)
  await shot('02-search-suggestions', w, h, 'Search field focused: suggestions dropdown (recent + prompts)')
  await type('Compare forward bias and reverse bias')
  await enter()
  await waitFor(`!!document.querySelector('.ans-head')`, 15000)
  await sleep(600)
  await shot('03-results-answer-loading', w, h, 'Results with quoted answer; generated answer loading/writing')
  const ok = await waitFor(`!!document.querySelector('.gen-answer, .gen-note')`, 90000)
  await shot('04-generated-answer', w, h, ok ? 'Generated (local LLM) answer: comparison table, stated claims, citations; preview open' : 'Generated answer did not finish within 90 s')
  await js(`(() => { const s = document.querySelector('.ws-list-scroll'); s && (s.scrollTop = 900); return true })()`)
  await shot('05-quoted-extract-and-results', w, h, 'Scrolled: quoted extract, concepts, sources, result rows')
  await js(`(() => { const s = document.querySelector('.ws-list-scroll'); s && (s.scrollTop = 0); const c = document.querySelector('.gen-answer .cite') || document.querySelector('.ans .cite'); c && c.click(); return true })()`)
  await sleep(500)
  await shot('06-citation-preview', w, h, 'After clicking a citation: source selected, preview panel at cited location')
  await js(`(() => { const s = document.querySelector('.preview-scroll'); s && (s.scrollTop = 600); return true })()`)
  await shot('07-preview-details', w, h, 'Preview panel scrolled: original-unavailable block and details table')
  await type('recipe for banana bread')
  await enter()
  await waitFor(`!!document.querySelector('.ans.is-insufficient, .ws-state')`, 15000)
  await shot('08-search-insufficient', w, h, 'Question the files do not cover: honest abstention')
  await go('#/library/all')
  await shot('09-library-all', w, h, 'Library: All files (list view not built yet)')
  await go('#/settings')
  await shot('10-settings-top', w, h, 'Settings: folders, embedding model')
  await js(`(() => { const m = document.querySelector('.mm'); m && m.scrollIntoView({ block: 'start' }); return true })()`)
  await sleep(1500)
  await shot('11-settings-model-manager', w, h, 'Settings: language model manager with hardware fit')
  await go('#/fixtures')
  await shot('12-dev-fixtures', w, h, 'Dev-only fixtures: result rows, preview, index states, toasts (sample data)')
  await go('#/search')
  await js(`dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true })), true`)
  await sleep(500)
  await shot('13-sidebar-collapsed', w, h, 'Sidebar collapsed (Ctrl B)')
  await js(`dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true })), true`)
  await sleep(400)
  await js(`document.activeElement && document.activeElement.blur(), dispatchEvent(new KeyboardEvent('keydown', { key: '?' })), true`)
  await shot('14-shortcuts', w, h, 'Keyboard shortcuts overlay (?)')
  await js(`document.querySelector('dialog[open]')?.close(), true`)
  await go('#/settings')
  for (let i = 0; i < 4; i++) for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
  await shot('15-keyboard-focus', w, h, 'Keyboard focus after Tab x4 on Settings: the focus ring')
}
writeFileSync(new URL(`index-${mode}${theme ? `-${theme}` : ''}.json`, OUT), JSON.stringify(index, null, 2))
ws.close()
chrome.kill()
