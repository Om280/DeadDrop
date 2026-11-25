/**
 * Which indexed files "Open" may hand to the operating system.
 *
 * Opening passes the path to the default handler, which for scripts means running them
 * (.js → Windows Script Host, .py → Python). DeadDrop never executes indexed files, so only
 * document and image types whose default handlers are viewers are allowed. Code files and
 * anything else get "Show in folder" only. The same list is enforced natively by the Tauri
 * opener scope in src-tauri/capabilities/default.json (see openerScope below), so a compromised
 * page still cannot open a script.
 */
export const OPENABLE_EXTENSIONS = ['pdf', 'docx', 'txt', 'md', 'markdown', 'csv', 'png', 'jpg', 'jpeg'] as const

export type OpenCheck = { ok: true } | { ok: false; reason: string }

export function checkOpen(path: unknown): OpenCheck {
  if (typeof path !== 'string' || !path.trim()) return { ok: false, reason: 'No file path' }
  if (path.includes('\0')) return { ok: false, reason: 'Invalid path' }
  // An NTFS alternate data stream ("notes.txt:payload.js") names different content than it appears to.
  const afterDrive = path.replace(/^[a-zA-Z]:/, '').replace(/^\\\\\?\\[a-zA-Z]:/, '')
  if (afterDrive.includes(':')) return { ok: false, reason: 'Alternate data streams are not opened' }
  // Windows ignores trailing dots and spaces in file names ("evil.js. " is evil.js).
  const name = path.split(/[\\/]/).pop()!.replace(/[. ]+$/, '')
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
  if (!(OPENABLE_EXTENSIONS as readonly string[]).includes(ext)) {
    return { ok: false, reason: ext ? `.${ext} files are not opened, to avoid running code. Use Show in folder.` : 'Files without an extension are not opened.' }
  }
  return { ok: true }
}

/** Case-insensitive globs for the Tauri opener scope, e.g. "**\/*.[pP][dD][fF]". */
export function openerScope(): string[] {
  return OPENABLE_EXTENSIONS.map((e) => `**/*.${[...e].map((c) => `[${c}${c.toUpperCase()}]`).join('')}`)
}
