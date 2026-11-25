/**
 * Keeps the core sidecar alive. On an unexpected exit it rejects calls that were in flight (they
 * are NOT replayed: a folder add or a model install must not run twice), then restarts with
 * backoff, at most `maxRestarts` times per `windowMs`. After that it stays failed until restart().
 * Indexing needs no replay: the core re-scans on start and the diff resumes where it stopped.
 */
export interface Proc {
  write(line: string): Promise<void>
  kill(): Promise<void>
}
/** Starts the process; must call onLine for each stdout line and onExit once when it ends. */
export type SpawnFn = (onLine: (line: string) => void, onExit: (code: number | null) => void) => Promise<Proc>
export type CoreHealth = 'starting' | 'ready' | 'restarting' | 'failed'

export interface SupervisorOptions {
  maxRestarts?: number
  backoffMs?: number[]
  windowMs?: number
  readyTimeoutMs?: number
  onHealth?: (h: CoreHealth, detail?: string) => void
}

export function createSupervisor(spawn: SpawnFn, o: SupervisorOptions = {}) {
  const maxRestarts = o.maxRestarts ?? 3
  const backoff = o.backoffMs ?? [500, 2000, 5000]
  const windowMs = o.windowMs ?? 60_000
  const readyTimeoutMs = o.readyTimeoutMs ?? 15_000
  let health: CoreHealth = 'starting'
  let proc: Proc | null = null
  let started: Promise<void> | null = null
  let restarts: number[] = []
  let next = 1
  let generation = 0
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; method: string }>()

  const setHealth = (h: CoreHealth, detail?: string) => {
    health = h
    o.onHealth?.(h, detail)
  }

  function start(): Promise<void> {
    const gen = ++generation
    started = new Promise<void>((resolve, reject) => {
      let ready = false
      const timer = setTimeout(() => {
        if (ready) return
        reject(new Error('Core did not start in time'))
        void proc?.kill()
      }, readyTimeoutMs)
      spawn(
        (line) => {
          if (gen !== generation) return
          let msg: { id?: number; result?: unknown; error?: string; ready?: boolean }
          try {
            msg = JSON.parse(line)
          } catch {
            return
          }
          if (msg.ready && !ready) {
            ready = true
            clearTimeout(timer)
            setHealth('ready')
            resolve()
            return
          }
          const p = msg.id !== undefined ? pending.get(msg.id) : undefined
          if (!p) return
          pending.delete(msg.id!)
          if (msg.error) p.reject(new Error(msg.error))
          else p.resolve(msg.result)
        },
        (code) => {
          if (gen !== generation) return
          clearTimeout(timer)
          if (!ready) reject(new Error(`Core exited during start (code ${code})`))
          onExit(code)
        },
      ).then(
        (p) => {
          if (gen === generation) proc = p
          else void p.kill()
        },
        (e) => {
          clearTimeout(timer)
          reject(e)
          onExit(null)
        },
      )
    })
    started.catch(() => {}) // failures are reported through health and pending calls
    return started
  }

  function onExit(code: number | null) {
    proc = null
    for (const [id, p] of pending) {
      pending.delete(id)
      p.reject(new Error(`The search core stopped while handling "${p.method}" (code ${code}). It was not retried.`))
    }
    if (health === 'failed') return
    const now = Date.now()
    restarts = restarts.filter((t) => now - t < windowMs)
    if (restarts.length >= maxRestarts) {
      setHealth('failed', `The search core stopped ${maxRestarts + 1} times and was not restarted again.`)
      return
    }
    const delay = backoff[Math.min(restarts.length, backoff.length - 1)]
    restarts.push(now)
    setHealth('restarting', `The search core stopped unexpectedly (code ${code}); restarting in ${delay} ms.`)
    started = new Promise((resolve) => setTimeout(resolve, delay)).then(() => start())
    started.catch(() => {})
  }

  async function send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (health === 'failed') throw new Error('The search core is not running. Restart it from Settings or restart DeadDrop.')
    await started
    if (!proc) throw new Error('The search core is not running.')
    const id = next++
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, method })
      proc!.write(JSON.stringify({ id, method, params }) + '\n').catch((e: Error) => {
        pending.delete(id)
        reject(e)
      })
    })
  }

  /** Manual recovery after 'failed': resets the restart budget. */
  function restart(): Promise<void> {
    restarts = []
    void proc?.kill()
    setHealth('starting')
    return start()
  }

  start()
  return {
    send,
    restart,
    get health() {
      return health
    },
    async stop() {
      generation++
      setHealth('failed', 'stopped')
      await proc?.kill()
    },
  }
}
