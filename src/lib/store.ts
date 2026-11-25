import { useSyncExternalStore } from 'react'

/**
 * A tiny persisted store. localStorage is a stopgap for UI-owned lists until
 * phase 2 moves them into SQLite; reads and writes never throw.
 */
export function createPersistedStore<T>(key: string, initial: T, validate: (v: unknown) => v is T) {
  let state: T = initial
  try {
    const raw = globalThis.localStorage?.getItem(key)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (validate(parsed)) state = parsed
    }
  } catch {
    /* corrupt or blocked storage: start empty */
  }
  const listeners = new Set<() => void>()
  return {
    get: () => state,
    set(next: T) {
      state = next
      try {
        globalThis.localStorage?.setItem(key, JSON.stringify(next))
      } catch {
        /* storage full or blocked: keep in memory */
      }
      listeners.forEach((l) => l())
    },
    subscribe(l: () => void) {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
  }
}

export function useStore<T>(store: { get: () => T; subscribe: (l: () => void) => () => void }): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get)
}
