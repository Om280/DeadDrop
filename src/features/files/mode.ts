import { createPersistedStore, useStore } from '../../lib/store'

export type SearchMode = 'files' | 'research'
export const MODE_OPTIONS = [
  ['files', 'Files'],
  ['research', 'Research'],
] as const

export const modeStore = createPersistedStore<SearchMode>('deaddrop.searchMode', 'files', (v): v is SearchMode => v === 'files' || v === 'research')
export const useSearchMode = () => useStore(modeStore)
