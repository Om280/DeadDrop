import { watch as fsWatch, realpathSync, type FSWatcher } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { SKIP_DIRS } from './files.ts'

export interface WatchOptions {
  /** Reconcile these roots. The watcher never interprets events itself. */
  reconcile: (roots: string[]) => void
  /** The app's own data folder: writing the index must not trigger indexing. */
  ignore?: string
  debounceMs?: number
  maxWaitMs?: number
  healthMs?: number
  periodicMs?: number
  watch?: typeof fsWatch
}

interface Entry {
  w: FSWatcher | null
  /** dev:ino of the root; undefined until the first health check, null when missing. */
  id: string | null | undefined
  checking: boolean
}

export class FolderWatcher {
  private o: Required<Omit<WatchOptions, 'ignore'>> & WatchOptions
  private roots = new Map<string, Entry>()
  private dirty = new Set<string>()
  private debounce: NodeJS.Timeout | null = null
  private maxWait: NodeJS.Timeout | null = null
  private timers: NodeJS.Timeout[]
  private closed = false

  constructor(o: WatchOptions) {
    this.o = { debounceMs: 1000, maxWaitMs: 10000, healthMs: 30000, periodicMs: 30 * 60000, watch: fsWatch, ...o }
    this.timers = [
      setInterval(() => this.health(), this.o.healthMs),
      setInterval(() => { for (const r of this.roots.keys()) this.mark(r) }, this.o.periodicMs),
    ]
    for (const t of this.timers) t.unref()
  }

  setRoots(roots: string[]): void {
    if (this.closed) return
    const want = new Set(roots)
    for (const [r, e] of this.roots) {
      if (want.has(r)) continue
      e.w?.close()
      this.roots.delete(r)
      this.dirty.delete(r)
    }
    for (const r of want) {
      if (this.roots.has(r)) continue
      const e: Entry = { w: null, id: undefined, checking: false }
      this.roots.set(r, e)
      this.start(r, e)
    }
  }

  close(): void {
    this.closed = true
    for (const t of [...this.timers, this.debounce, this.maxWait]) if (t) clearTimeout(t)
    this.debounce = this.maxWait = null
    for (const e of this.roots.values()) e.w?.close()
    this.roots.clear()
    this.dirty.clear()
  }

  private start(root: string, e: Entry): void {
    try {
      // Watch the long form of the path: given a short 8.3 one (RUNNER~1), libuv aborts the whole process on the
      // first change. Only .native expands those.
      const w = this.o.watch(realpathSync.native(root), { recursive: true }, (_ev, file) => {
        if (e.w === w && !this.ignored(root, file)) this.mark(root)
      })
      w.on('error', () => { if (e.w === w) { e.w = null; try { w.close() } catch {} } })
      w.unref?.()
      e.w = w
    } catch {
      e.w = null // retried by the health check
    }
  }

  // Directories the scanner skips, and changes to their own listing; a null filename is never ignored.
  private ignored(root: string, file: string | Buffer | null): boolean {
    if (!file) return false
    const segs = file.toString().split(/[\\/]/)
    if (segs.some((s, i) => SKIP_DIRS.has(s.toLowerCase()) || (s.startsWith('.') && i < segs.length - 1))) return true
    return !!this.o.ignore && (join(root, file.toString()) + sep).toLowerCase().startsWith((this.o.ignore + sep).toLowerCase())
  }

  private mark(root: string): void {
    if (this.closed) return
    this.dirty.add(root)
    if (this.debounce) clearTimeout(this.debounce)
    this.debounce = setTimeout(() => this.flush(), this.o.debounceMs)
    this.debounce.unref()
    if (!this.maxWait) {
      this.maxWait = setTimeout(() => this.flush(), this.o.maxWaitMs)
      this.maxWait.unref()
    }
  }

  private flush(): void {
    if (this.debounce) clearTimeout(this.debounce)
    if (this.maxWait) clearTimeout(this.maxWait)
    this.debounce = this.maxWait = null
    if (this.closed || !this.dirty.size) return
    const roots = [...this.dirty]
    this.dirty.clear()
    try { this.o.reconcile(roots) } catch { /* a failing reconcile must not kill the watcher */ }
  }

  private health(): void {
    for (const [root, e] of this.roots) {
      if (e.checking) continue // a hung drive must not pile up stats
      e.checking = true
      stat(root, { bigint: true }).then(
        (s) => `${s.dev}:${s.ino}`,
        () => null,
      ).then((id) => {
        e.checking = false
        if (this.closed || this.roots.get(root) !== e) return
        if (id === null) {
          e.w?.close()
          e.w = null
        } else if (e.id === undefined && e.w) {
          // first sighting of a root that is already watched
        } else if (e.id !== id || !e.w) {
          e.w?.close()
          e.w = null
          this.start(root, e)
          if (e.w || e.id !== id) this.mark(root) // where watching never works, the periodic pass covers it
        }
        e.id = id
      })
    }
  }
}
