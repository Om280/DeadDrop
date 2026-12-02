import { execSync, type ExecSyncOptions } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FolderWatcher, type WatchOptions } from '../src/watcher.ts'

let dir: string
let fw: FolderWatcher | null
let calls: string[][]

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'dd-watch-')))
  fw = null
  calls = []
})
afterEach(() => {
  fw?.close()
  rmSync(dir, { recursive: true, force: true })
  rmSync(dir + '-moved', { recursive: true, force: true })
})

const fast = { debounceMs: 40, maxWaitMs: 400, healthMs: 60, periodicMs: 3_600_000 }
function make(o: Partial<WatchOptions> = {}) {
  fw = new FolderWatcher({ reconcile: (r) => calls.push(r), ...fast, ...o })
  return fw
}
const gotCall = () => vi.waitFor(() => expect(calls.length).toBeGreaterThan(0), { timeout: 5000, interval: 20 })
const quiet = (ms = 250) => new Promise((r) => setTimeout(r, ms))

// Retry writes in the background: recursive watches on Windows can take a moment to arm.
async function expectCallAfter(act: () => void) {
  const n = calls.length
  await vi.waitFor(() => { act(); expect(calls.length).toBeGreaterThan(n) }, { timeout: 5000, interval: 100 })
}

describe('real fs.watch', () => {
  it('reports create, edit, delete, rename and nested changes', async () => {
    make().setRoots([dir])
    mkdirSync(join(dir, 'a/b'), { recursive: true })
    await quiet(100)
    const f = join(dir, 'a/b/x.txt')
    let i = 0
    await expectCallAfter(() => writeFileSync(join(dir, `new${i++}.txt`), 'x'))
    await expectCallAfter(() => writeFileSync(f, String(i++)))
    await expectCallAfter(() => writeFileSync(f, String(i++)))
    await expectCallAfter(() => { renameSync(f, f + '2'); renameSync(f + '2', f) })
    await expectCallAfter(() => { writeFileSync(f, 'd'); unlinkSync(f) })
    expect(calls.every((c) => c.length === 1 && c[0] === dir)).toBe(true)
  })

  it('coalesces a burst of 500 writes into few calls', async () => {
    make({ debounceMs: 150 }).setRoots([dir])
    await quiet(100)
    for (let i = 0; i < 500; i++) writeFileSync(join(dir, `f${i}.txt`), 'x')
    await gotCall()
    await quiet(400)
    expect(calls.length).toBeLessThanOrEqual(5)
  })

  it('reconciles when the root is renamed away and returns', async () => {
    make().setRoots([dir])
    await quiet(200) // let a health check record the root identity
    renameSync(dir, dir + '-moved')
    await quiet(250) // health notices the root is gone
    calls.length = 0
    renameSync(dir + '-moved', dir)
    await gotCall()
    expect(calls[0]).toEqual([dir])
  })
})

class FakeW extends EventEmitter {
  closed = false
  path: string
  cb: (ev: string, f: string | null) => void
  constructor(path: string, cb: (ev: string, f: string | null) => void) {
    super()
    this.path = path
    this.cb = cb
  }
  close() { this.closed = true }
  unref() { return this }
}

function fake(failFirst = 0) {
  const ws: FakeW[] = []
  let fails = failFirst
  const watch = ((p: string, _o: unknown, cb: (ev: string, f: string | null) => void) => {
    if (fails-- > 0) throw new Error('EPERM')
    const w = new FakeW(p, cb)
    ws.push(w)
    return w
  }) as unknown as WatchOptions['watch']
  return { ws, watch, last: () => ws[ws.length - 1] }
}

describe.runIf(process.platform === 'win32')('a short 8.3 path', () => {
  it('is watched without bringing the process down', async () => {
    const long = join(dir, 'a folder with a long name')
    mkdirSync(long)
    const short = execSync(`cmd /s /c "for %I in ("${long}") do @echo %~sI"`, { windowsVerbatimArguments: true } as ExecSyncOptions).toString().trim()
    // Volumes with short names switched off give the long path back; the test then only covers the ordinary case.
    const seen: string[][] = []
    make({ reconcile: (r) => seen.push(r) }).setRoots([short])
    let i = 0
    await vi.waitFor(() => {
      writeFileSync(join(long, `changed file ${i++}.txt`), 'x')
      expect(seen).toContainEqual([short])
    }, { timeout: 8000, interval: 200 })
  })
})

describe('fake watch', () => {
  it('treats a null filename as a dirty root', async () => {
    const f = fake()
    make({ watch: f.watch }).setRoots([dir])
    f.last().cb('rename', null)
    await gotCall()
    expect(calls[0]).toEqual([dir])
  })

  it('ignores events under node_modules and hidden directories', async () => {
    const f = fake()
    make({ watch: f.watch }).setRoots([dir])
    f.last().cb('change', 'node_modules/x/y.js')
    f.last().cb('change', 'pkg\\.git\\HEAD')
    await quiet()
    expect(calls).toHaveLength(0)
    f.last().cb('change', 'a.txt')
    await gotCall()
  })

  it('drops a watcher on error and restarts it in the health check', async () => {
    const f = fake()
    make({ watch: f.watch }).setRoots([dir])
    f.last().emit('error', new Error('drive gone'))
    expect(f.ws[0].closed).toBe(true)
    await vi.waitFor(() => expect(f.ws).toHaveLength(2), { timeout: 5000, interval: 20 })
    await gotCall()
    f.last().cb('change', 'a.txt')
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(1), { timeout: 5000 })
  })

  it('retries a failed start in the health check and reconciles', async () => {
    const f = fake(1)
    make({ watch: f.watch }).setRoots([dir])
    expect(f.ws).toHaveLength(0)
    await vi.waitFor(() => expect(f.ws).toHaveLength(1), { timeout: 5000, interval: 20 })
    await gotCall()
  })

  it('reconciles under maxWait during a continuous stream of events', async () => {
    const f = fake()
    make({ watch: f.watch, debounceMs: 200, maxWaitMs: 300 }).setRoots([dir])
    const t = setInterval(() => f.last().cb('change', 'a.txt'), 20)
    try { await gotCall() } finally { clearInterval(t) }
  })

  it('runs no callback after close, even from an in-flight stat or pending debounce', async () => {
    const f = fake(1) // the health check would restart and mark dirty
    const w = make({ watch: f.watch })
    w.setRoots([dir])
    await quiet(50) // health stat is in flight or about to be
    w.close()
    await quiet(250)
    expect(calls).toHaveLength(0)

    const g = fake()
    const w2 = make({ watch: g.watch })
    w2.setRoots([dir])
    g.last().cb('change', 'a.txt')
    w2.close()
    expect(g.ws[0].closed).toBe(true)
    await quiet(150)
    expect(calls).toHaveLength(0)
  })

  it('setRoots is idempotent, adds and removes', async () => {
    const f = fake()
    const w = make({ watch: f.watch })
    const other = join(dir, 'other')
    mkdirSync(other)
    w.setRoots([dir])
    w.setRoots([dir])
    expect(f.ws).toHaveLength(1)
    w.setRoots([dir, other])
    expect(f.ws).toHaveLength(2)
    w.setRoots([other])
    expect(f.ws[0].closed).toBe(true)
    expect(f.ws[1].closed).toBe(false)
    w.setRoots([])
    expect(f.ws[1].closed).toBe(true)
  })

  it('coalesces several dirty roots into one call', async () => {
    const f = fake()
    const other = join(dir, 'other')
    mkdirSync(other)
    make({ watch: f.watch }).setRoots([dir, other])
    f.ws[0].cb('change', 'a.txt')
    f.ws[1].cb('change', 'b.txt')
    await gotCall()
    await quiet(150)
    expect(calls).toHaveLength(1)
    expect(calls[0].sort()).toEqual([dir, other].sort())
  })

  it('periodically reconciles all roots', async () => {
    const f = fake()
    make({ watch: f.watch, periodicMs: 100 }).setRoots([dir])
    await gotCall()
    expect(calls[0]).toEqual([dir])
  })
})
