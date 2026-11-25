import { call, getBackendInfo } from '../../backend'
import { toast } from '../../components/toastStore'
import { createPersistedStore, useStore } from '../../lib/store'

export interface HistoryEntry {
  query: string
  at: number
}

export const HISTORY_LIMIT = 30

const normalize = (q: string) => q.trim().replace(/\s+/g, ' ')

/** Adds a query to the front; a repeat (case-insensitive) moves up instead of duplicating. */
export function addQuery(list: readonly HistoryEntry[], raw: string, at: number): HistoryEntry[] {
  const query = normalize(raw)
  if (!query) return [...list]
  const key = query.toLowerCase()
  return [{ query, at }, ...list.filter((e) => e.query.toLowerCase() !== key)].slice(0, HISTORY_LIMIT)
}

export function removeQuery(list: readonly HistoryEntry[], query: string): HistoryEntry[] {
  return list.filter((e) => e.query !== query)
}

const isHistory = (v: unknown): v is HistoryEntry[] =>
  Array.isArray(v) && v.every((e) => typeof e?.query === 'string' && typeof e?.at === 'number')

// History lives in two places: localStorage (suggestions, works without a core) and the core's
// SQLite search_history. Clearing or forgetting always removes it from both.
export const HISTORY_KEY = 'deaddrop.history.v1'
export const historyStore = createPersistedStore<HistoryEntry[]>(HISTORY_KEY, [], isHistory)
export const useHistory = () => useStore(historyStore)
export const recordSearch = (q: string) => historyStore.set(addQuery(historyStore.get(), q, Date.now()))

async function coreCall(method: string, params?: Record<string, unknown>) {
  if ((await getBackendInfo()).runtime === 'browser') return // no core, nothing stored there
  try {
    await call(method, params)
  } catch (e) {
    toast({ tone: 'error', title: 'Search history was not fully cleared', body: String((e as Error).message ?? e) })
    throw e
  }
}

export async function forgetSearch(q: string): Promise<void> {
  historyStore.set(removeQuery(historyStore.get(), q))
  await coreCall('history.remove', { query: q })
}

export async function clearHistory(): Promise<void> {
  historyStore.set([])
  await coreCall('history.clear')
}
