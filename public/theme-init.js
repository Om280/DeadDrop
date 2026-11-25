// Runs before the app's CSS and scripts, so the first paint is already in the chosen theme.
// A separate file (not inline) because the app's CSP allows scripts from 'self' only.
// Keep the storage key in sync with src/lib/theme.ts.
try {
  var t = JSON.parse(localStorage.getItem('deaddrop.theme'))
  if (t === 'archive' || t === 'obsidian') document.documentElement.setAttribute('data-theme', t)
} catch (e) {
  /* no storage: System theme */
}
