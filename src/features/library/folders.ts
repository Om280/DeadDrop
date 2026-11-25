import { useEffect } from 'react'
import { call } from '../../backend'
import type { CoreStatus, IndexState } from '../../backend/types'
import { useStore } from '../../lib/store'

/** Live core status, polled; null in the browser preview (no core). */
let status: CoreStatus | null = null
const listeners = new Set<() => void>()
const statusStore = {
  get: () => status,
  subscribe(l: () => void) {
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  },
}

export async function refreshStatus(): Promise<void> {
  try {
    status = await call<CoreStatus>('status')
  } catch {
    status = null
  }
  listeners.forEach((l) => l())
}

/** Polls quickly while indexing or downloading, slowly otherwise. Mount once (App). */
export function useStatusPolling(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    let stop = false
    const loop = async () => {
      await refreshStatus()
      if (stop) return
      const busy = status?.index.kind === 'running' || status?.model.state === 'downloading'
      setTimeout(loop, busy ? 600 : 3000)
    }
    void loop()
    return () => {
      stop = true
    }
  }, [enabled])
}

export const useCoreStatus = () => useStore(statusStore)
export const useFolders = () => useCoreStatus()?.folders ?? []
export const useIndexState = (): IndexState => useCoreStatus()?.index ?? { kind: 'empty' }

export async function removeFolder(path: string): Promise<void> {
  await call('folders.remove', { path })
  await refreshStatus()
}
