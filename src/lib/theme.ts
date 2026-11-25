import { createPersistedStore } from './store'

export type ThemeChoice = 'system' | 'archive' | 'obsidian'

/** The key is read before first paint by public/theme-init.js; keep both in sync. */
export const themeStore = createPersistedStore<ThemeChoice>('deaddrop.theme', 'system', (v): v is ThemeChoice => v === 'system' || v === 'archive' || v === 'obsidian')

/** System removes the attribute so prefers-color-scheme decides (see tokens.css). */
export function applyTheme(t: ThemeChoice, root: HTMLElement = document.documentElement) {
  if (t === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', t)
}

export function setTheme(t: ThemeChoice) {
  themeStore.set(t)
  applyTheme(t)
}
