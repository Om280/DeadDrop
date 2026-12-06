import { spawn as spawnChild } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { createSupervisor, type CoreHealth, type SpawnFn } from './supervisor'

/** A fake core: answers {id} with {id, result: method}; exposes crash(). */
function fakeCore() {
  const writes: string[] = []
  let crash: (code: number) => void = () => {}
  let spawns = 0
  const spawn: SpawnFn = async (onLine, onExit) => {
    spawns++
    let alive = true
    crash = (code) => {
      if (!alive) return
      alive = false
      onExit(code)
    }
    queueMicrotask(() => onLine(JSON.stringify({ ready: true })))
    return {
      async write(line) {
        writes.push(line)
        const m = JSON.parse(line)
        if (m.method !== 'slow') queueMicrotask(() => alive && onLine(JSON.stringify({ id: m.id, result: m.method })))
      },
      async kill() {
        crash(1)
      },
    }
  }
  return { spawn, writes, crash: (c: number) => crash(c), spawns: () => spawns }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('sidecar supervisor (M7)', () => {
  it('answers calls once ready', async () => {
    const f = fakeCore()
    const s = createSupervisor(f.spawn)
    expect(await s.send('status')).toBe('status')
    expect(s.health).toBe('ready')
  })

  it('rejects in-flight calls on a crash without replaying them, then restarts', async () => {
    const f = fakeCore()
    const health: CoreHealth[] = []
    const s = createSupervisor(f.spawn, { backoffMs: [10], onHealth: (h) => health.push(h) })
    await s.send('status')
    const inflight = s.send('slow') // e.g. folders.add: must not run twice
    await wait(5)
    f.crash(9)
    await expect(inflight).rejects.toThrow(/stopped while handling "slow".*not retried/)
    expect(await s.send('status')).toBe('status') // waits for the restart
    expect(f.spawns()).toBe(2)
    expect(f.writes.filter((w) => w.includes('"slow"'))).toHaveLength(1)
    expect(health).toEqual(['ready', 'restarting', 'ready'])
  })

  it('gives up after the restart budget and recovers on manual restart()', async () => {
    const f = fakeCore()
    const health: CoreHealth[] = []
    const s = createSupervisor(f.spawn, { maxRestarts: 2, backoffMs: [5], windowMs: 60_000, onHealth: (h) => health.push(h) })
    for (let i = 0; i < 3; i++) {
      await s.send('status').catch(() => {})
      f.crash(1)
      await wait(20)
    }
    expect(s.health).toBe('failed')
    await expect(s.send('status')).rejects.toThrow(/not running/)
    await s.restart()
    expect(await s.send('status')).toBe('status')
  })

  it('a start that never becomes ready times out and is retried', async () => {
    let n = 0
    const spawn: SpawnFn = async (onLine, onExit) => {
      n++
      if (n > 1) queueMicrotask(() => onLine(JSON.stringify({ ready: true })))
      return { write: async (l) => onLine(JSON.stringify({ id: JSON.parse(l).id, result: 'ok' })), kill: async () => onExit(null) }
    }
    const s = createSupervisor(spawn, { readyTimeoutMs: 30, backoffMs: [5] })
    await wait(80)
    expect(await s.send('status')).toBe('ok')
    expect(n).toBe(2)
  })
})

describe('supervisor with the real core process', () => {
  const dir = mkdtempSync(join(tmpdir(), 'deaddrop-sup-'))
  const main = fileURLToPath(new URL('../../core/src/main.ts', import.meta.url))
  let current: ReturnType<typeof spawnChild> | null = null
  afterAll(async () => {
    current?.kill()
    await wait(300)
    // The killed core can still hold its database for a moment; a temp folder left behind is not a failure.
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
    } catch {}
  })

  it('recovers after the core is killed', async () => {
    const spawn: SpawnFn = async (onLine, onExit) => {
      const child = spawnChild(process.execPath, ['--disable-warning=ExperimentalWarning', main, '--data', dir], { stdio: ['pipe', 'pipe', 'ignore'] })
      current = child
      createInterface({ input: child.stdout! }).on('line', onLine)
      child.on('exit', (code) => onExit(code))
      return {
        write: (line) => new Promise<void>((res, rej) => child.stdin!.write(line, (e) => (e ? rej(e) : res()))),
        kill: async () => void child.kill(),
      }
    }
    const health: CoreHealth[] = []
    const s = createSupervisor(spawn, { backoffMs: [100], onHealth: (h) => health.push(h) })
    expect(await s.send('status')).toMatchObject({ version: '0.1.0' })
    const first = current!
    first.kill('SIGKILL') // simulate a crash
    // Calls made before the OS reports the exit fail (never replayed); wait for the supervisor to notice.
    for (let i = 0; i < 100 && !health.includes('restarting'); i++) await wait(50)
    expect(await s.send('status')).toMatchObject({ version: '0.1.0' })
    expect(current).not.toBe(first)
    expect(health).toEqual(['ready', 'restarting', 'ready'])
    await s.stop()
  }, 30_000)
})
