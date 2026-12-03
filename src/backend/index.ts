import { checkOpen } from './openPolicy'
import { createSupervisor, type CoreHealth } from './supervisor'
import type { AnswerResponse, BackendInfo, CoreStatus, DroppedResult, FileResult, FileSearchOk, FileSearchParams, FileSearchResponse, RegionPage, SearchResponse, SimilarFilesResult, SourceImage } from './types'

export { checkOpen } from './openPolicy'

export type * from './types'

/**
 * Three runtimes, never blurred:
 *  - tauri:      desktop app; the core runs as a Node sidecar over stdio.
 *  - dev-bridge: `npm run dev` in a browser with `npm run core:dev` running; same core over local HTTP. Dev builds only.
 *  - browser:    plain browser preview; no file access, no index, no search.
 */
export const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

type Send = (method: string, params?: Record<string, unknown>) => Promise<unknown>
let connection: Promise<{ runtime: BackendInfo['runtime']; send: Send | null }> | null = null

function connect() {
  connection ??= (async () => {
    if (isDesktop) return { runtime: 'tauri' as const, send: await sidecar() }
    if (import.meta.env.DEV) {
      const send = httpBridge()
      try {
        await send('status')
        return { runtime: 'dev-bridge' as const, send }
      } catch {
        /* core:dev not running */
      }
    }
    return { runtime: 'browser' as const, send: null }
  })()
  return connection
}

const healthListeners = new Set<(h: CoreHealth, detail?: string) => void>()
/** Subscribe to sidecar health changes (restarting, failed, ready). */
export function onCoreHealth(l: (h: CoreHealth, detail?: string) => void) {
  healthListeners.add(l)
  return () => {
    healthListeners.delete(l)
  }
}
let supervisor: ReturnType<typeof createSupervisor> | null = null
export const restartCore = () => supervisor?.restart()

async function sidecar(): Promise<Send> {
  const [{ Command }, { resolveResource, appDataDir }] = await Promise.all([import('@tauri-apps/plugin-shell'), import('@tauri-apps/api/path')])
  const args = ['--disable-warning=ExperimentalWarning', await resolveResource('core/src/main.ts'), '--data', await appDataDir()]
  supervisor = createSupervisor(
    async (onLine, onExit) => {
      const cmd = Command.sidecar('binaries/deaddrop-node', args)
      cmd.stdout.on('data', onLine)
      cmd.stderr.on('data', (l: string) => console.warn('[core]', l))
      cmd.on('close', (e) => onExit(e.code))
      cmd.on('error', () => onExit(null))
      const child = await cmd.spawn()
      return { write: (line) => child.write(line), kill: () => child.kill() }
    },
    { onHealth: (h, d) => healthListeners.forEach((l) => l(h, d)) },
  )
  return supervisor.send
}

function httpBridge(): Send {
  return async (method, params = {}) => {
    const r = await fetch('/__core', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method, params }) })
    if (!r.ok) throw new Error(`Dev bridge HTTP ${r.status}`)
    const body = (await r.json()) as { result?: unknown; error?: string }
    if (body.error) throw new Error(body.error)
    return body.result
  }
}

/** Calls the core. Throws when there is no core (browser preview). */
export async function call<T>(method: string, params?: Record<string, unknown>): Promise<T> {
  const c = await connect()
  if (!c.send) throw new Error('No core in browser preview')
  return (await c.send(method, params)) as T
}

export async function getBackendInfo(): Promise<BackendInfo> {
  const c = await connect()
  if (!c.send) return { runtime: 'browser', version: null, indexer: 'unavailable', search: 'unavailable' }
  const s = await call<CoreStatus>('status')
  return { runtime: c.runtime, version: s.version, indexer: 'available', search: 'available' }
}

/** Native folder picker. Returns null when cancelled or outside the desktop app. */
export async function pickFolder(): Promise<string | null> {
  if (!isDesktop) return null
  const { open } = await import('@tauri-apps/plugin-dialog')
  const picked = await open({ directory: true, multiple: false, title: 'Choose a folder to index' })
  return typeof picked === 'string' ? picked : null
}

/** The native file picker, for searching with files. Empty when cancelled or outside the desktop app. */
export async function pickFiles(): Promise<string[]> {
  if (!isDesktop) return []
  const { open } = await import('@tauri-apps/plugin-dialog')
  const picked = await open({ multiple: true, title: 'Find files similar to these', filters: [{ name: 'Documents and pictures', extensions: ['pdf', 'docx', 'txt', 'md', 'csv', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }, { name: 'All files', extensions: ['*'] }] })
  return Array.isArray(picked) ? picked : typeof picked === 'string' ? [picked] : []
}

export type FileDrop = { type: 'over' } | { type: 'leave' } | { type: 'drop'; paths: string[] }

/** Files dragged over the window. Only the desktop app learns their paths. Returns the unsubscribe. */
export function watchFileDrops(on: (e: FileDrop) => void): () => void {
  if (!isDesktop) {
    if (!import.meta.env.DEV) return () => {}
    // The browser cannot know a dropped file's path; tests and captures send one by this event.
    const handle = (e: Event) => on((e as CustomEvent<FileDrop>).detail)
    addEventListener('deaddrop:drop', handle)
    return () => removeEventListener('deaddrop:drop', handle)
  }
  let gone = false
  let stop: (() => void) | undefined
  void import('@tauri-apps/api/webview').then(async ({ getCurrentWebview }) => {
    const unlisten = await getCurrentWebview().onDragDropEvent(({ payload: p }) => {
      if (gone) return
      on(p.type === 'drop' ? { type: 'drop', paths: p.paths } : { type: p.type === 'leave' ? 'leave' : 'over' })
    })
    if (gone) unlisten() // cleanup ran while subscribing
    else stop = unlisten
  })
  return () => {
    gone = true
    stop?.()
  }
}

/** What is indexed that resembles these files. Nothing about them is stored. */
export const findDropped = (paths: string[]) => call<DroppedResult>('files.dropped', { paths })
export const cancelDropped = () => call('files.dropped.cancel').catch(() => {})

export async function openFile(path: string): Promise<void> {
  const check = checkOpen(path)
  if (!check.ok) throw new Error(check.reason)
  const { openPath } = await import('@tauri-apps/plugin-opener')
  await openPath(path)
}

export async function revealInFolder(path: string): Promise<void> {
  const { revealItemInDir } = await import('@tauri-apps/plugin-opener')
  await revealItemInDir(path)
}

export async function search(query: string): Promise<SearchResponse> {
  if (!query.trim()) return { status: 'ok', results: [], tookMs: 0 }
  const c = await connect()
  if (!c.send) return { status: 'unavailable', reason: 'browser' }
  try {
    return await call<SearchResponse>('search', { query })
  } catch (e) {
    return { status: 'error', message: String((e as Error).message ?? e) }
  }
}

/** Grounded answer for a question. Slower than search; callers show results first. */
export async function answer(query: string): Promise<AnswerResponse> {
  const c = await connect()
  if (!c.send) return { status: 'unavailable', reason: 'browser' }
  try {
    return await call<AnswerResponse>('answer', { query })
  } catch (e) {
    return { status: 'error', message: String((e as Error).message ?? e) }
  }
}

/** File Discovery: names, metadata and text. Never waits for a model. */
export async function searchFiles(params: FileSearchParams): Promise<FileSearchResponse> {
  const c = await connect()
  if (!c.send) return { status: 'unavailable' }
  try {
    return { status: 'ok', ...(await call<FileSearchOk>('files.search', { ...params })) }
  } catch (e) {
    return { status: 'error', message: String((e as Error).message ?? e) }
  }
}

/** Indexed files whose passages are closest in meaning to these files'. Throws when the search fails. */
export function findSimilarFiles(uids: string[]): Promise<SimilarFilesResult> {
  return call<SimilarFilesResult>('files.similar', { uids })
}

/** Where recognised text sits in an image or scan; lines holding the query's words are marked. */
export function findRegions(uid: string, query: string): Promise<RegionPage[]> {
  return call<RegionPage[]>('files.regions', { uid, query })
}

/** The picture or page itself, drawn small enough for the pane. */
export function sourcePreview(uid: string, page: number): Promise<SourceImage> {
  return call<SourceImage>('files.preview', { uid, page, maxSide: 1600 })
}

/** Reading a file in the app: page sizes, one drawn page, or its text. */
export const readerLayout = (uid: string) => call<{ pages: [number, number][] }>('files.pages', { uid })
export const readerPage = (uid: string, page: number, maxSide: number) => call<SourceImage>('files.page', { uid, page, maxSide })
export const readerText = (uid: string) => call<{ text: string; truncated: boolean }>('files.text', { uid })

/** Files related by meaning, found after the fast results. Empty when no embedding model is loaded. */
export async function searchFilesByMeaning(params: FileSearchParams): Promise<FileResult[]> {
  try {
    return await call<FileResult[]>('files.semantic', { ...params })
  } catch {
    return []
  }
}

/** Pictures that look like the words, already cut and ranked. Empty when visual search is not installed or fails. */
export async function findPictures(params: FileSearchParams): Promise<FileResult[]> {
  try {
    return await call<FileResult[]>('files.pictures', { ...params })
  } catch {
    return []
  }
}

/** Pictures that look like this one. Throws when the search fails. */
export function findLookalikes(uid: string): Promise<SimilarFilesResult> {
  return call<SimilarFilesResult>('files.lookalikes', { uid })
}

/** A small JPEG of an image file, for lists. Throws for other kinds of file. */
export function thumbnail(uid: string): Promise<SourceImage> {
  return call<SourceImage>('files.thumb', { uid })
}
