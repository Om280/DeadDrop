/**
 * Render audit of the running dev app (npm run dev + npm run core:dev), in headless Chrome:
 *   - every visible text node's computed font size (fails below 11 px, the type-scale minimum),
 *   - console errors and uncaught exceptions,
 *   - buttons/links without an accessible name, duplicate ids, images without alt.
 *   node design-audit/tools/audit-render.mjs [theme=light|dark] [size=1440x900]
 * Prints a JSON report; exit code 1 when anything fails. Uses the dev corpus only.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const theme = process.argv[2] ?? 'dark'
const [W, H] = (process.argv[3] ?? '1440x900').split('x').map(Number)
const BASE = 'http://localhost:1420'
const profile = mkdtempSync(join(tmpdir(), 'dd-audit-render-'))
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9336', `--user-data-dir=${profile}`, '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let page
for (let i = 0; i < 50 && !page; i++) {
  try {
    page = (await (await fetch('http://127.0.0.1:9336/json')).json()).find((t) => t.type === 'page')
  } catch {
    /* Chrome not up yet */
  }
  await sleep(200)
}
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r))
let id = 0
const pending = new Map()
const consoleErrors = []
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m)
    pending.delete(m.id)
  } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    consoleErrors.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300))
  } else if (m.method === 'Runtime.exceptionThrown') {
    consoleErrors.push(`exception: ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`.slice(0, 300))
  } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
    consoleErrors.push(`log: ${m.params.entry.text} ${m.params.entry.url ?? ''}`.slice(0, 300))
  }
})
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const i = ++id
  pending.set(i, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)))
  ws.send(JSON.stringify({ id: i, method, params }))
})
const js = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value
const waitFor = async (expr, ms = 20000) => {
  for (const t = Date.now(); Date.now() - t < ms; await sleep(250)) if (await js(expr)) return true
  return false
}

// Collects issues on the current page state. Text nodes only count when visible (non-zero box, not hidden).
const inspect = `(() => {
  const small = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let n; (n = walker.nextNode()); ) {
    const text = n.textContent.trim()
    if (!text) continue
    const el = n.parentElement
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden' || cs.display === 'none' || el.closest('.sr-only,[aria-hidden="true"]')) continue
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) continue
    const px = parseFloat(cs.fontSize)
    if (px < 11) small.push({ px, text: text.slice(0, 40), cls: el.className?.toString().slice(0, 40) })
  }
  const unnamed = [...document.querySelectorAll('button, a[href], [role=button], [role=radio], [role=separator][tabindex]')]
    .filter((b) => b.getBoundingClientRect().width && !(b.getAttribute('aria-label') || b.getAttribute('aria-labelledby') || b.textContent.trim() || b.getAttribute('title')))
    .map((b) => b.outerHTML.slice(0, 80))
  const ids = [...document.querySelectorAll('[id]')].map((e) => e.id)
  const dupIds = [...new Set(ids.filter((x, i) => ids.indexOf(x) !== i))]
  const noAlt = [...document.querySelectorAll('img:not([alt])')].length
  return { small, unnamed, dupIds, noAlt }
})()`

await send('Runtime.enable')
await send('Log.enable')
await send('Page.enable')
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false })
await send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('deaddrop.theme', ${JSON.stringify(JSON.stringify(theme))})` })
const go = async (hash) => {
  await send('Page.navigate', { url: `${BASE}/${hash}` })
  await waitFor(`document.querySelector('.app') !== null`)
  await sleep(900)
}
const report = {}
const check = async (name) => (report[name] = await js(inspect))

await go('#/search')
await check('search-landing')
await js(`(() => { const i = document.querySelector('.sf-input'); i.focus(); return true })()`)
await send('Input.insertText', { text: 'Compare forward bias and reverse bias' })
for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
await waitFor(`!!document.querySelector('.ans-head')`, 15000)
await waitFor(`!!document.querySelector('.gen-answer, .gen-note')`, 120000)
await sleep(600)
await check('search-results-generated-answer')
await js(`(() => { const c = document.querySelector('.gen-answer .cite') || document.querySelector('.ans .cite'); c && c.click(); return true })()`)
await sleep(600)
await check('citation-and-preview')
await go('#/library/all')
await check('library')
await go('#/settings')
await sleep(1200)
await check('settings-and-model-manager')
await js(`dispatchEvent(new KeyboardEvent('keydown', { key: '?' })), true`)
await sleep(300)
await check('shortcuts-overlay')
await go('#/fixtures')
await check('component-fixtures')

const failures = Object.entries(report).flatMap(([state, r]) => [
  ...r.small.map((s) => `${state}: ${s.px}px text "${s.text}" (${s.cls})`),
  ...r.unnamed.map((u) => `${state}: unnamed control ${u}`),
  ...r.dupIds.map((d) => `${state}: duplicate id ${d}`),
  ...(r.noAlt ? [`${state}: ${r.noAlt} img without alt`] : []),
])
console.log(JSON.stringify({ theme, size: `${W}x${H}`, states: Object.keys(report), failures, consoleErrors }, null, 2))
ws.close()
chrome.kill()
process.exit(failures.length || consoleErrors.length ? 1 : 0)
