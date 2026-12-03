/**
 * Entry point.
 *   Desktop sidecar:  node main.ts --data <appDataDir>        JSON lines over stdin/stdout
 *   Dev bridge:       node main.ts --data <dir> --http 1421    POST /rpc on 127.0.0.1 only
 */
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { checkBridgeRequest } from './bridge.ts'
import { Core, VERSION } from './service.ts'

// stdout carries the protocol; anything a library logs goes to stderr.
console.log = console.info = console.warn = console.error

const arg = (name: string) => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const dataDir = arg('--data') ?? '.deaddrop-dev'
const httpPort = arg('--http')

const core = new Core(dataDir)
void Promise.all([core.loadModelOffline(), core.loadOcrOffline(), core.loadVisualOffline()]).then(() => core.startIndex()) // catch up with changes made while closed
core.watchFolders()

let closing = false
async function shutdown(code = 0) {
  if (closing) return
  closing = true
  await core.close().catch(() => {})
  process.exit(code)
}
process.on('SIGTERM', () => void shutdown())
process.on('SIGINT', () => void shutdown())

async function call(method: unknown, params: unknown) {
  if (typeof method !== 'string') throw new Error('Missing method')
  return core.handle(method, (params && typeof params === 'object' ? params : {}) as Record<string, unknown>)
}

if (httpPort) {
  const port = Number(httpPort)
  createServer((req, res) => {
    const denied = checkBridgeRequest({ method: req.method, url: req.url, host: req.headers.host, origin: req.headers.origin, contentType: req.headers['content-type'] }, port)
    if (denied) {
      res.writeHead(403, { 'content-type': 'text/plain' }).end(denied)
      return
    }
    let body = ''
    req.on('data', (d) => {
      body += d
      if (body.length > 1e6) req.destroy() // 1 MB is far beyond any RPC call
    })
    req.on('end', async () => {
      // The answer first: headers written before a call that then fails could not be written again, which crashed the core.
      let answer: unknown
      try {
        const { method, params } = JSON.parse(body)
        answer = { result: await call(method, params) }
      } catch (e) {
        answer = { error: String((e as Error).message ?? e) }
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer))
    })
  }).listen(port, '127.0.0.1', () => process.stderr.write(`DeadDrop core (dev bridge) on http://127.0.0.1:${port}  data: ${dataDir}\n`))
} else {
  const out = (msg: unknown) => process.stdout.write(JSON.stringify(msg) + '\n')
  createInterface({ input: process.stdin }).on('line', async (line) => {
    let id: unknown = null
    try {
      const msg = JSON.parse(line)
      id = msg.id
      out({ id, result: await call(msg.method, msg.params) })
    } catch (e) {
      out({ id, error: String((e as Error).message ?? e) })
    }
  })
  // The app owns this process: when it closes our stdin (or dies), shut down cleanly.
  process.stdin.on('close', () => void shutdown())
  out({ ready: true, version: VERSION })
}
