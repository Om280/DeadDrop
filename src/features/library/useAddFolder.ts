import { call, getBackendInfo, pickFolder } from '../../backend'
import { toast } from '../../components/toastStore'
import { splitPath } from '../../lib/format'
import { refreshStatus } from './folders'

/** Native picker on desktop; a typed path on the dev bridge; nothing in the browser preview. */
export async function addFolderFlow(): Promise<void> {
  const { runtime } = await getBackendInfo()
  if (runtime === 'browser') {
    toast({ tone: 'warn', title: 'Folders are chosen in the desktop app', body: 'The browser preview cannot read your file system. Run `npm run core:dev` for the dev bridge.' })
    return
  }
  try {
    const path = runtime === 'tauri' ? await pickFolder() : window.prompt('Dev bridge: folder path to index')
    if (!path) return
    await call('folders.add', { path })
    await refreshStatus()
    toast({ tone: 'ok', title: `Added ${splitPath(path).name || path}`, body: 'Indexing has started. Search works as files are read.' })
  } catch (e) {
    toast({ tone: 'warn', title: 'Folder not added', body: String((e as Error).message ?? e) })
  }
}
